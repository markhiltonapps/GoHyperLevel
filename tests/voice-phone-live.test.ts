import { afterEach, describe, expect, it } from 'vitest';
import { LIVE_NOTES, LivePhoneSession, liveTiming, type LiveCall, type ToolOutcome } from '../server/services/voice-phone-live.js';
import { pcmToUlaw } from '../server/services/voice-audio.js';
import { liveToolCall, liveToolDecls, liveVoiceTask } from '../server/services/voice-ai.js';
import type { WsClientLike } from '../server/services/voice-ws.js';

/** Realtime phone calls: Twilio's Media Stream ↔ a fake Gemini Live socket – audio both ways, barge-in, tools, fallbacks. */

const SID = 'MZ0123456789abcdef0123456789abcdef';
const CALL = 'CA0123456789abcdef0123456789abcdef';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (fn: () => boolean, ms = 2000) => {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) throw new Error('Zeitüberschreitung im Test');
    await sleep(5);
  }
};

class TwilioWs {
  open = true;
  sent: any[] = [];
  closed: { code?: number; reason?: string } | null = null;
  send(d: string | Uint8Array) {
    this.sent.push(JSON.parse(String(d)));
  }
  close(code?: number, reason?: string) {
    this.open = false;
    this.closed = { code, reason };
  }
  of(event: string) {
    return this.sent.filter((m) => m.event === event);
  }
}

/** The upstream: records what we send, lets the test push server frames. */
class FakeGemini implements WsClientLike {
  readyState = 0;
  binaryType = '';
  sent: any[] = [];
  onopen: ((ev: any) => void) | null = null;
  onmessage: ((ev: { data: any }) => void) | null = null;
  onerror: ((ev: any) => void) | null = null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
  constructor(private readonly ready = true) {
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.({});
    }, 1);
  }
  send(d: any) {
    const m = JSON.parse(String(d));
    this.sent.push(m);
    if (m.setup && this.ready) setTimeout(() => this.push({ setupComplete: {} }), 1);
  }
  close() {
    this.readyState = 3;
  }
  push(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  drop(code = 1011, reason = 'gone') {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
  get audio() {
    return this.sent.filter((m) => m.realtimeInput?.audio);
  }
  get texts() {
    return this.sent.filter((m) => m.clientContent).map((m) => m.clientContent.turns[0].parts[0].text);
  }
}

const tone = (ms: number) => pcmToUlaw(Int16Array.from({ length: (ms * 8000) / 1000 }, (_, i) => Math.round(9000 * Math.sin((2 * Math.PI * 300 * i) / 8000))));
const pcm24 = (ms: number) => Buffer.from(Int16Array.from({ length: (ms * 24000) / 1000 }, (_, i) => Math.round(8000 * Math.sin(i / 5))).buffer);

function rig(o: { ready?: boolean; tool?: (name: string, args: Record<string, unknown>) => Promise<ToolOutcome>; begin?: 'ok' | 'refuse' } = {}) {
  const tw = new TwilioWs();
  const gems: FakeGemini[] = [];
  const log = { heard: [] as string[], said: [] as string[], tools: [] as { name: string; args: Record<string, unknown> }[], notes: [] as string[], finished: [] as { next: string | null; why: string }[], degraded: [] as { reason: string; greeted: boolean }[] };
  const call: LiveCall = {
    url: 'wss://live.test/ws?key=k',
    ws: () => {
      const g = new FakeGemini(o.ready ?? true);
      gems.push(g);
      return g;
    },
    setup: { setup: { model: 'models/test' } },
    maxMs: 60_000,
    timeoutMs: 200,
    tool: async (name, args) => {
      log.tools.push({ name, args });
      return o.tool ? o.tool(name, args) : { response: { ok: true } };
    },
    heard: (t) => log.heard.push(t),
    said: (t) => log.said.push(t),
    degrade: (reason, greeted) => {
      log.degraded.push({ reason, greeted });
      return '<Response><Gather/></Response>';
    },
    note: (type, ok, detail) => log.notes.push(`${type}:${ok}:${detail}`),
    hangup: '<Response><Hangup/></Response>',
    finish: (next, why) => log.finished.push({ next, why }),
  };
  let begun: any = null;
  const session = new LivePhoneSession(tw as any, {
    begin: async (s) => {
      begun = s;
      return o.begin === 'refuse' ? null : call;
    },
  });
  const say = (m: unknown) => session.onMessage(JSON.stringify(m));
  return {
    tw,
    gems,
    log,
    session,
    get begun() {
      return begun;
    },
    say,
    start: () => say({ event: 'start', streamSid: SID, start: { streamSid: SID, callSid: CALL, accountSid: 'AC1', customParameters: { token: 'tok' } } }),
    media: (b: Buffer) => say({ event: 'media', streamSid: SID, media: { track: 'inbound', payload: b.toString('base64') } }),
  };
}

const saved = { ...liveTiming };
afterEach(() => Object.assign(liveTiming, saved));

describe('realtime phone session', () => {
  it('connects, greets, carries audio both ways and keeps the transcript', async () => {
    const r = rig();
    r.start();
    await until(() => r.gems.length === 1 && r.gems[0].texts.length === 1);
    const g = r.gems[0];
    expect(r.begun).toMatchObject({ streamSid: SID, callSid: CALL, params: { token: 'tok' } });
    expect(g.sent[0]).toEqual({ setup: { model: 'models/test' } });
    expect(g.texts[0]).toBe(LIVE_NOTES.connected);
    expect(r.log.notes.some((n) => n.startsWith('voice_transport:true'))).toBe(true);

    // Caller audio: µ-law 8 kHz in, PCM 16 kHz out, in 40 ms pieces.
    for (let i = 0; i < 5; i++) r.media(tone(20));
    await until(() => g.audio.length >= 2);
    const first = g.audio[0].realtimeInput.audio;
    expect(first.mimeType).toBe('audio/pcm;rate=16000');
    expect(Buffer.from(first.data, 'base64').length).toBeGreaterThanOrEqual(1280);

    // The model speaks: PCM 24 kHz → µ-law 8 kHz media frames for Twilio.
    g.push({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm24(200).toString('base64') } }] }, outputTranscription: { text: 'Hello, ' } } });
    g.push({ serverContent: { outputTranscription: { text: 'how can I help?' }, turnComplete: true } });
    const media = r.tw.of('media');
    expect(media.length).toBeGreaterThan(0);
    expect(media[0].streamSid).toBe(SID);
    const bytes = media.reduce((n, m) => n + Buffer.from(m.media.payload, 'base64').length, 0);
    expect(bytes).toBeGreaterThan(1400); // ~200 ms at 8 kHz (one partial frame may stay buffered)
    expect(r.log.said).toEqual(['Hello, how can I help?']);

    g.push({ serverContent: { inputTranscription: { text: 'I need ' } } });
    g.push({ serverContent: { inputTranscription: { text: 'an appointment.' } } });
    g.push({ serverContent: { outputTranscription: { text: 'Sure.' }, turnComplete: true } });
    expect(r.log.heard).toEqual(['I need an appointment.']);
    expect(r.log.said).toEqual(['Hello, how can I help?', 'Sure.']);

    r.say({ event: 'stop', streamSid: SID });
    expect(r.log.finished).toEqual([{ next: null, why: 'caller' }]);
    expect(r.tw.closed).toBeTruthy();
    expect(g.readyState).toBe(3);
  });

  it('empties Twilio’s buffer when the caller talks over the agent', async () => {
    const r = rig();
    r.start();
    await until(() => r.gems[0]?.texts.length === 1);
    const g = r.gems[0];
    g.push({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm24(300).toString('base64') } }] } } });
    g.push({ serverContent: { interrupted: true } });
    expect(r.tw.of('clear')).toEqual([{ event: 'clear', streamSid: SID }]);
    r.session.onClose();
  });

  it('runs tools and leaves the stream after end_call once the goodbye has played', async () => {
    liveTiming.endGraceMs = 20;
    const r = rig({ tool: async (name) => (name === 'end_call' ? { response: { ok: true }, end: { next: '<Response><Hangup/></Response>', why: 'agent' } } : { response: { result: 'Free: 10:00, 11:00' } }) });
    r.start();
    await until(() => r.gems[0]?.texts.length === 1);
    const g = r.gems[0];
    g.push({ toolCall: { functionCalls: [{ id: 'a', name: 'check_slots', args: { date: '2027-01-05' } }] } });
    await until(() => g.sent.some((m) => m.toolResponse));
    expect(g.sent.find((m) => m.toolResponse).toolResponse.functionResponses[0]).toEqual({ id: 'a', name: 'check_slots', response: { result: 'Free: 10:00, 11:00' } });
    expect(r.log.finished).toEqual([]);

    g.push({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm24(100).toString('base64') } }] }, outputTranscription: { text: 'Goodbye!' } } });
    g.push({ toolCall: { functionCalls: [{ id: 'b', name: 'end_call', args: {} }] } });
    await until(() => r.log.finished.length === 1, 1500);
    expect(r.log.finished[0]).toEqual({ next: '<Response><Hangup/></Response>', why: 'agent' });
    expect(r.log.said).toContain('Goodbye!');
    expect(r.log.tools.map((t) => t.name)).toEqual(['check_slots', 'end_call']);
  });

  it('nudges a silent caller, then ends the call', async () => {
    liveTiming.silenceMs = 30;
    const r = rig();
    r.start();
    await until(() => r.gems[0]?.texts.length === 1);
    const g = r.gems[0];
    g.push({ serverContent: { turnComplete: true } });
    await until(() => g.texts.includes(LIVE_NOTES.silent1));
    g.push({ serverContent: { turnComplete: true } });
    await until(() => g.texts.includes(LIVE_NOTES.silent2));
    g.push({ serverContent: { turnComplete: true } });
    await until(() => r.log.finished.length === 1);
    expect(r.log.finished[0]).toEqual({ next: '<Response><Hangup/></Response>', why: 'silence' });
  });

  it('falls back to Twilio’s voices when Gemini does not start or drops', async () => {
    const r = rig({ ready: false });
    r.start();
    await until(() => r.log.finished.length === 1, 2000);
    expect(r.log.finished[0]).toEqual({ next: '<Response><Gather/></Response>', why: 'fallback' });
    expect(r.log.degraded[0].greeted).toBe(false);

    const d = rig();
    d.start();
    await until(() => d.gems[0]?.texts.length === 1);
    d.gems[0].push({ serverContent: { outputTranscription: { text: 'Hi!' }, turnComplete: true } });
    d.gems[0].drop();
    expect(d.log.finished[0]).toEqual({ next: '<Response><Gather/></Response>', why: 'fallback' });
    expect(d.log.degraded[0].greeted).toBe(true);
  });

  it('refuses a stream the module does not accept', async () => {
    const r = rig({ begin: 'refuse' });
    r.start();
    await until(() => !!r.tw.closed);
    expect(r.tw.closed?.code).toBe(1008);
    expect(r.gems).toHaveLength(0);
  });
});

describe('realtime tools and task', () => {
  it('declares only the allowed tools and checks their arguments like the classic path', () => {
    const decls = liveToolDecls(['none', 'check_slots', 'book_appointment', 'end_call']);
    expect(decls.map((d) => d.name)).toEqual(['check_slots', 'book_appointment', 'end_call']);
    expect(decls[1].parameters).toMatchObject({ type: 'object', required: ['date', 'time'] });
    expect(liveToolCall('book_appointment', { date: '2027-01-05', time: '10:00', first_name: 'Ana' }, ['book_appointment'])).toMatchObject({ ok: true, value: { action: 'book_appointment', say: '', args: { date: '2027-01-05', time: '10:00', first_name: 'Ana' } } });
    expect(liveToolCall('book_appointment', { date: '2027-02-31', time: '10:00' }, ['book_appointment']).ok).toBe(false);
    expect(liveToolCall('transfer', {}, ['end_call']).ok).toBe(false);
  });
  it('puts the greeting, persona and instructions into the task', () => {
    const t = liveVoiceTask({ persona: 'Calm Dana.', instructions: 'Never quote prices.' }, 'Generic Dentist', 'Hello, this is "Dana".');
    expect(t).toContain('Generic Dentist');
    expect(t).toContain("Hello, this is 'Dana'.");
    expect(t).toContain('Calm Dana.');
    expect(t).toContain('Never quote prices.');
    expect(t).toContain('[call connected]');
  });
});
