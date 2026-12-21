import { GeminiLiveSession, type LiveEvent } from './gemini-live.js';
import { FrameSlicer, Resampler, pcmFromBuffer, pcmToBuffer, pcmToUlaw, ulawToPcm } from './voice-audio.js';
import type { StartInfo } from './voice-phone.js';
import type { WsClientFactory, WsLike } from './voice-ws.js';

/**
 * One phone call in realtime: Twilio's Media Stream (µ-law 8 kHz, both ways) ↔ one Gemini Live session (PCM 16 kHz in, 24 kHz out).
 * The model hears the caller and speaks itself – no speech recognition per sentence, no separate text to speech – and acts through
 * function calls (book, message, transfer, hang up), which the module runs with the KI-Telefonagent's own tool code.
 * Pure session logic: the socket is a `WsLike`, the upstream a `WsClientFactory`, so tests drive both with fakes.
 *
 *   Twilio → us:  connected · start · media · mark · stop        us → Twilio:  media · clear
 *
 * Interruptions: Gemini's own voice activity detection stops the answer (`interrupted`) and we empty Twilio's buffer (`clear`).
 * When Gemini fails to start or drops, the call carries on with Twilio's voices (`LiveCall.degrade`) – it never goes silent.
 */

export const liveTiming = {
  /** `start` must arrive (and be authorised) within this time. */
  startMs: 8000,
  /** Nobody says anything this long after the agent finished speaking: ask whether the caller is still there. */
  silenceMs: 12_000,
  /** After end_call / transfer: how long to wait for the goodbye to be spoken and played. */
  endGraceMs: 1500,
  /** The model said nothing after end_call / transfer: end anyway after this. */
  endMaxMs: 8000,
};

export interface ToolOutcome {
  /** What the model gets back as the function's result. */
  response: Record<string, unknown>;
  /** The call leaves the stream afterwards (hang-up or transfer TwiML). */
  end?: { next: string; why: string };
}

export interface LiveCall {
  url: string;
  ws: WsClientFactory;
  setup: Record<string, unknown>;
  maxMs: number;
  timeoutMs?: number;
  tool(name: string, args: Record<string, unknown>): Promise<ToolOutcome>;
  /** One finished utterance of the caller / of the agent (for the transcript). */
  heard(text: string): void;
  said(text: string): void;
  /** Gemini failed: the TwiML the call continues with (Twilio's voices), or null. */
  degrade(reason: string, greeted: boolean): string | null;
  note(type: string, ok: boolean, detail: string): void;
  /** TwiML that ends the call (limit, silence). */
  hangup: string;
  /** The stream is over; `next` is the TwiML the call continues with, null = the caller hung up. */
  finish(next: string | null, why: string): void;
}

export interface LivePhoneEnv {
  begin(start: StartInfo): Promise<LiveCall | null>;
  now?: () => number;
}

const STREAM_SID = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_EARLY = 150;
export const LIVE_NOTES = {
  connected: '[call connected]',
  silent1: '[The caller has been silent for a while. Ask briefly whether they are still there.]',
  silent2: '[The caller is still silent. Say a short goodbye and call end_call.]',
  limit: '[The time for this call is up. Thank the caller, say a short goodbye and call end_call.]',
};

export class LivePhoneSession {
  private phase: 'wait' | 'starting' | 'live' | 'done' = 'wait';
  private streamSid = '';
  private call?: LiveCall;
  private live?: GeminiLiveSession;
  private early: Buffer[] = [];
  private readonly up = new Resampler(8000, 16000);
  private upBuf: Int16Array[] = [];
  private upLen = 0;
  private down?: Resampler;
  private downRate = 0;
  private out = new FrameSlicer(160);
  /** When Twilio will have played everything we sent (estimate: 8 bytes of µ-law per millisecond). */
  private playEnd = 0;
  private heardBuf = '';
  private saidBuf = '';
  private greeted = false;
  private silences = 0;
  private pendingEnd: { next: string; why: string } | null = null;
  private timers: Partial<Record<'start' | 'max' | 'limit' | 'silence' | 'end' | 'endMax', ReturnType<typeof setTimeout>>> = {};
  private readonly now: () => number;

  constructor(
    private readonly ws: WsLike,
    private readonly env: LivePhoneEnv,
  ) {
    this.now = env.now ?? Date.now;
    this.timers.start = setTimeout(() => {
      if (this.phase === 'wait' || this.phase === 'starting') this.stop(1008, 'Kein Start-Ereignis');
    }, liveTiming.startMs);
    this.timers.start.unref?.();
  }

  // --- Twilio → us ---------------------------------------------------------------------------------------------------

  onMessage(data: string | Buffer, isBinary = false) {
    if (isBinary || this.phase === 'done') return;
    let m: any;
    try {
      m = JSON.parse(String(data));
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (m.event === 'start') return this.onStart(m);
    if (m.event === 'stop') return this.end('caller');
    if (m.event !== 'media') return;
    const media = m.media;
    if (!media || typeof media.payload !== 'string' || media.payload.length > 12_000) return;
    if (media.track && media.track !== 'inbound') return;
    const buf = Buffer.from(media.payload, 'base64');
    if (this.phase === 'starting') {
      if (this.early.length < MAX_EARLY) this.early.push(buf);
    } else if (this.phase === 'live') this.onAudio(buf);
  }

  onClose() {
    if (this.phase !== 'done') this.end('caller');
  }

  private onStart(m: any) {
    if (this.phase !== 'wait') return;
    const s = m.start ?? {};
    const streamSid = String(s.streamSid ?? m.streamSid ?? '');
    const callSid = String(s.callSid ?? '');
    if (!STREAM_SID.test(streamSid) || !callSid) return this.stop(1008, 'Ungültiger Start');
    this.phase = 'starting';
    this.streamSid = streamSid;
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(s.customParameters ?? {})) if (typeof v === 'string') params[k] = v;
    this.env
      .begin({ streamSid, callSid, accountSid: String(s.accountSid ?? ''), params })
      .then((call) => {
        if (!call || this.phase !== 'starting') {
          call?.finish(null, 'caller');
          return this.stop(1008, 'Nicht erlaubt');
        }
        void this.run(call);
      })
      .catch((e) => {
        console.error('[voice-phone-live] start', (e as Error).message);
        this.stop(1011, 'Fehler beim Start');
      });
  }

  // --- the call ------------------------------------------------------------------------------------------------------

  private async run(call: LiveCall) {
    clearTimeout(this.timers.start);
    this.call = call;
    this.phase = 'live';
    this.timers.limit = setTimeout(() => this.onLimit(), call.maxMs);
    this.timers.limit.unref?.();
    this.timers.max = setTimeout(() => this.finish(call.hangup, 'limit'), call.maxMs + 30_000);
    this.timers.max.unref?.();
    const live = new GeminiLiveSession({ url: call.url, ws: call.ws, setup: call.setup, timeoutMs: call.timeoutMs, onEvent: (e) => this.onLive(e), onClose: (code, reason) => this.onLiveClosed(code, reason) });
    this.live = live;
    try {
      await live.open();
    } catch (e) {
      return this.degrade(`Echtzeit-Stimme: ${(e as Error).message}`);
    }
    if (this.phase !== 'live') return live.close();
    call.note('voice_transport', true, 'Echtzeit-Stimme (Gemini Live) verbunden');
    live.sendText(LIVE_NOTES.connected);
    for (const f of this.early.splice(0)) this.onAudio(f);
  }

  private onAudio(ulaw: Buffer) {
    const pcm = this.up.push(ulawToPcm(ulaw));
    if (!pcm.length) return;
    this.upBuf.push(pcm);
    this.upLen += pcm.length;
    // 40 ms per message (640 samples at 16 kHz): fewer frames upstream, no noticeable delay.
    if (this.upLen < 640) return;
    const all = new Int16Array(this.upLen);
    let o = 0;
    for (const p of this.upBuf) {
      all.set(p, o);
      o += p.length;
    }
    this.upBuf = [];
    this.upLen = 0;
    this.live?.sendAudio(pcmToBuffer(all));
  }

  private onLive(e: LiveEvent) {
    if (this.phase !== 'live') return;
    switch (e.type) {
      case 'audio':
        // The agent answers: the caller's turn is over.
        this.flushHeard();
        return this.play(e.pcm, e.rate);
      case 'input_transcript':
        this.flushSaid();
        this.heardBuf += e.text;
        this.silences = 0;
        clearTimeout(this.timers.silence);
        return;
      case 'output_transcript':
      case 'text':
        this.flushHeard();
        this.saidBuf += e.text;
        return;
      case 'interrupted':
        // The caller talks over the agent: drop what Twilio still has queued.
        this.send({ event: 'clear' });
        this.playEnd = this.now();
        this.down = undefined;
        this.out = new FrameSlicer(160);
        this.flushSaid();
        return;
      case 'turn_complete':
        this.flushHeard();
        this.flushSaid();
        this.greeted = true;
        if (this.pendingEnd) return this.armEnd();
        return this.armSilence();
      case 'tool_call':
        this.flushHeard();
        return void this.onTools(e.calls);
      case 'go_away':
        this.call?.note('live_go_away', true, `Gemini beendet die Sitzung bald (${e.timeLeft})`);
        return;
      case 'error':
        this.call?.note('live_error', false, e.message.slice(0, 200));
        return;
      default:
        return;
    }
  }

  private play(pcmBytes: Buffer, rate: number) {
    if (!this.down || this.downRate !== rate) {
      this.down = new Resampler(rate, 8000);
      this.downRate = rate;
    }
    clearTimeout(this.timers.silence);
    const frames = this.out.push(pcmToUlaw(this.down.push(pcmFromBuffer(pcmBytes))));
    for (let i = 0; i < frames.length; i += 4) {
      const part = Buffer.concat(frames.slice(i, i + 4));
      this.send({ event: 'media', media: { payload: part.toString('base64') } });
      this.playEnd = Math.max(this.playEnd, this.now()) + part.length / 8;
    }
    // A goodbye is still being spoken: wait for it to finish.
    if (this.pendingEnd) this.armEnd();
  }

  private async onTools(calls: { id: string; name: string; args: Record<string, unknown> }[]) {
    const call = this.call!;
    for (const c of calls) {
      let out: ToolOutcome;
      try {
        out = await call.tool(c.name, c.args);
      } catch (e) {
        out = { response: { error: (e as Error).message.slice(0, 300) } };
      }
      if (this.phase !== 'live') return;
      this.live?.sendToolResponse([{ id: c.id, name: c.name, response: out.response }]);
      if (out.end && !this.pendingEnd) {
        this.pendingEnd = out.end;
        clearTimeout(this.timers.silence);
        this.timers.endMax = setTimeout(() => this.finishPending(), liveTiming.endMaxMs + Math.max(0, this.playEnd - this.now()));
        this.timers.endMax.unref?.();
        this.armEnd();
      }
    }
  }

  /** Ends the stream once the goodbye (if any) has been played. */
  private armEnd() {
    clearTimeout(this.timers.end);
    this.timers.end = setTimeout(() => this.finishPending(), Math.max(0, this.playEnd - this.now()) + liveTiming.endGraceMs);
    this.timers.end.unref?.();
  }

  private finishPending() {
    const p = this.pendingEnd;
    if (!p) return;
    this.flushHeard();
    this.flushSaid();
    this.finish(p.next, p.why);
  }

  private armSilence() {
    clearTimeout(this.timers.silence);
    this.timers.silence = setTimeout(
      () => {
        if (this.phase !== 'live' || this.pendingEnd) return;
        this.silences++;
        if (this.silences === 1) this.live?.sendText(LIVE_NOTES.silent1);
        else if (this.silences === 2) this.live?.sendText(LIVE_NOTES.silent2);
        else this.finish(this.call!.hangup, 'silence');
      },
      Math.max(0, this.playEnd - this.now()) + liveTiming.silenceMs,
    );
    this.timers.silence.unref?.();
  }

  private onLimit() {
    if (this.phase !== 'live' || this.pendingEnd) return;
    this.call?.note('limit', true, 'Höchstdauer erreicht');
    this.live?.sendText(LIVE_NOTES.limit);
    this.pendingEnd = { next: this.call!.hangup, why: 'limit' };
    this.timers.endMax = setTimeout(() => this.finishPending(), liveTiming.endMaxMs);
    this.timers.endMax.unref?.();
  }

  private flushHeard() {
    const t = this.heardBuf.replace(/\s+/g, ' ').trim();
    this.heardBuf = '';
    if (t) this.call?.heard(t);
  }
  private flushSaid() {
    const t = this.saidBuf.replace(/\s+/g, ' ').trim();
    this.saidBuf = '';
    if (t) this.call?.said(t);
  }

  private onLiveClosed(code: number, reason: string) {
    if (this.phase !== 'live') return;
    if (this.pendingEnd) return this.finishPending();
    this.degrade(`Echtzeit-Stimme getrennt (${code}${reason ? ` ${reason.slice(0, 100)}` : ''})`);
  }

  // --- us → Twilio / the end ---------------------------------------------------------------------------------------

  private send(o: Record<string, unknown>) {
    if (this.ws.open) this.ws.send(JSON.stringify({ ...o, streamSid: this.streamSid }));
  }

  /** Gemini failed: Twilio's own voices carry the call from here. */
  private degrade(reason: string) {
    const call = this.call;
    if (!call || this.phase === 'done') return;
    this.flushHeard();
    this.flushSaid();
    call.note('voice_fallback', false, reason.slice(0, 300));
    this.finish(call.degrade(reason, this.greeted), 'fallback');
  }

  private finish(next: string | null, why: string) {
    if (this.phase === 'done') return;
    this.phase = 'done';
    this.cleanup();
    try {
      this.call?.finish(next, why);
    } catch (e) {
      console.error('[voice-phone-live] finish', (e as Error).message);
    }
    this.ws.close(1000, 'fertig');
  }

  private end(why: string) {
    if (this.phase === 'done') return;
    this.phase = 'done';
    this.flushHeard();
    this.flushSaid();
    this.cleanup();
    try {
      this.call?.finish(null, why);
    } catch (e) {
      console.error('[voice-phone-live] finish', (e as Error).message);
    }
    this.ws.close(1000, 'beendet');
  }

  private stop(code: number, reason: string) {
    if (this.phase === 'done') return;
    this.phase = 'done';
    this.cleanup();
    this.ws.close(code, reason);
  }

  private cleanup() {
    for (const t of Object.values(this.timers)) clearTimeout(t);
    try {
      this.live?.close();
    } catch {
      /* already closed */
    }
  }
}
