import { currentLocation } from '../api';
import { getLocale } from '../i18n';

/**
 * The realtime voice of the agent builder's test panel (AgentTest.tsx): microphone → PCM16 16 kHz → WebSocket → Gemini Live on the
 * server (modules/livechat-live.ts, a test ticket that stores nothing) → PCM16 24 kHz back to the speakers. The visitor's widget does
 * the same (modules/livechat.ts, startLive). The other end hears while it speaks and stops when interrupted.
 */

export type LiveState = 'connecting' | 'listening' | 'speaking';
export interface LiveHandlers {
  state: (s: LiveState) => void;
  transcript: (who: 'user' | 'model', text: string) => void;
  turnDone: () => void;
  /** fallback: the realtime voice is not available – use the classic one. message "mic": no microphone access. */
  error: (message: string, fallback: boolean) => void;
  ended: () => void;
}

const AC: typeof AudioContext = (window as any).AudioContext ?? (window as any).webkitAudioContext;
const ctxAt = (rate: number) => {
  try {
    return new AC({ sampleRate: rate });
  } catch {
    return new AC();
  }
};

/** Float samples at `from` Hz → 16-bit PCM at `to` Hz (averaging). */
function pcm16(f: Float32Array, from: number, to: number): ArrayBuffer {
  const ratio = from / to;
  const n = Math.floor(f.length / ratio);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio);
    const b = Math.min(f.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = a; j < b; j++) sum += f[j];
    const v = Math.max(-1, Math.min(1, sum / Math.max(1, b - a)));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out.buffer;
}

const headers = (type: string) => ({ 'x-pghl': '1', 'x-pghl-lang': getLocale(), 'content-type': type, 'x-location-id': currentLocation() });

/** Starts a realtime conversation; call it straight from a click (the browser lets audio play then). Returns stop(). */
export function startRealtime(agentId: string, h: LiveHandlers, before?: () => Promise<boolean>): () => void {
  const outC = ctxAt(24000);
  const inC = ctxAt(16000);
  let ws: WebSocket | null = null;
  let stream: MediaStream | null = null;
  let proc: ScriptProcessorNode | null = null;
  let stopped = false;
  let done = false;
  let at = 0;
  const srcs: AudioBufferSourceNode[] = [];
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try {
      if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'bye' }));
      ws?.close();
    } catch {
      /* gone */
    }
    proc?.disconnect();
    stream?.getTracks().forEach((t) => t.stop());
    void inC.close().catch(() => undefined);
    void outC.close().catch(() => undefined);
  };
  const flush = () => {
    for (const s of srcs.splice(0)) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    at = 0;
    if (!stopped) h.state('listening');
  };
  const play = (pcm: Int16Array) => {
    const buf = outC.createBuffer(1, pcm.length, 24000);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
    const s = outC.createBufferSource();
    s.buffer = buf;
    s.connect(outC.destination);
    const t0 = Math.max(outC.currentTime + 0.03, at);
    s.start(t0);
    at = t0 + buf.duration;
    srcs.push(s);
    h.state('speaking');
    s.onended = () => {
      const i = srcs.indexOf(s);
      if (i >= 0) srcs.splice(i, 1);
      if (srcs.length || stopped) return;
      if (done) {
        stop();
        h.ended();
      } else h.state('listening');
    };
  };
  const fail = (message: string, fallback: boolean) => {
    if (stopped) return;
    stop();
    h.error(message, fallback);
  };

  h.state('connecting');
  void (async () => {
    let path = '';
    // e.g. saving the agent first – after the audio contexts were made inside the click.
    if (before && !(await before())) return fail('', false);
    if (stopped) return;
    try {
      const r = await fetch(`/api/chat-agents/${encodeURIComponent(agentId)}/live-test`, { method: 'POST', headers: headers('application/json'), body: '{}', credentials: 'same-origin' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return fail(j.error || `Fehler ${r.status}`, true); // i18n-ignore (server text)
      path = j.path;
    } catch (e) {
      return fail((e as Error).message, true);
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch {
      return fail('mic', false);
    }
    if (stopped) return stop();
    const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${path}`);
    sock.binaryType = 'arraybuffer';
    ws = sock;
    sock.onmessage = (ev) => {
      if (stopped) return;
      if (typeof ev.data !== 'string') {
        const b = ev.data as ArrayBuffer;
        return play(new Int16Array(b, 0, b.byteLength >> 1));
      }
      let m: any;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (m.type === 'ready') h.state('listening');
      else if (m.type === 'transcript') h.transcript(m.who === 'user' ? 'user' : 'model', String(m.text ?? ''));
      else if (m.type === 'interrupted') flush();
      else if (m.type === 'turn_complete') {
        h.turnDone();
        if (!srcs.length) h.state('listening');
      } else if (m.type === 'end') {
        done = true;
        if (!srcs.length) {
          stop();
          h.ended();
        }
      } else if (m.type === 'error') fail(String(m.message ?? ''), !!m.fallback);
    };
    sock.onclose = () => {
      if (!stopped && !done) fail('', true);
    };
    const src = inC.createMediaStreamSource(stream);
    proc = inC.createScriptProcessor(4096, 1, 1);
    const rate = inC.sampleRate;
    proc.onaudioprocess = (e) => {
      if (sock.readyState === 1) sock.send(pcm16(e.inputBuffer.getChannelData(0), rate, 16000));
    };
    src.connect(proc);
    const mute = inC.createGain();
    mute.gain.value = 0;
    proc.connect(mute);
    mute.connect(inC.destination);
  })();
  return stop;
}

/** A dropped document (PDF, Word, text) → the agent's knowledge (modules/chat-agents.ts, …/knowledge/upload). */
export async function uploadDoc(owner: string, file: File): Promise<{ title: string; read_by: 'file' | 'ai'; truncated: boolean }> {
  const r = await fetch(`/api/chat-agents/${encodeURIComponent(owner)}/knowledge/upload?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: headers(file.type || 'application/octet-stream'),
    body: file,
    credentials: 'same-origin',
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Fehler ${r.status}`); // i18n-ignore (server text)
  return j;
}
