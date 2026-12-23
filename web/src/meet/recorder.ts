// Records a meeting in the host's browser (docs/team-chat.md#recording): everyone's picture drawn into one video, everyone's
// sound mixed, sent to the server in pieces while the meeting runs (server/modules/teamchat-meet-rec.ts). Next to the video the
// sound alone goes up in parts of 10 minutes – the parts the speech provider turns into the transcript.
import { currentLocation } from '../api';

/** One person in the picture: their camera (or shared screen) and their sound. */
export type RecSource = {
  id: string;
  name: string;
  video: MediaStreamTrack | null;
  audio: MediaStreamTrack | null;
  cam: boolean;
  screen: boolean;
  avatar?: string | null;
};

const W = 960;
const H = 540;
const FPS = 15;
const PIECE_MS = 4000;
const PART_MS = 10 * 60_000;

const pick = (list: string[]) => list.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(m)) ?? '';

/** Recording needs MediaRecorder, a canvas that can be filmed and WebAudio (all current browsers on a computer). */
export function canRecord(): boolean {
  return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype && typeof AudioContext !== 'undefined' && !!pick(['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']);
}

class UploadError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function upload(path: string, body: Blob): Promise<void> {
  let last: unknown;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(path, { method: 'POST', body, credentials: 'same-origin', headers: { 'x-pghl': '1', 'content-type': 'application/octet-stream', ...(currentLocation() ? { 'x-location-id': currentLocation() } : {}) } });
      if (r.ok) return;
      const msg = ((await r.json().catch(() => null)) as { error?: string } | null)?.error || `Fehler ${r.status}`; // i18n-ignore (shown through serverText)
      // the server refuses for good (full disk, recording over, not yours): no point trying again
      if (r.status < 500) throw new UploadError(msg, r.status);
      last = new UploadError(msg, r.status);
    } catch (e) {
      if (e instanceof UploadError && e.status < 500) throw e;
      last = e;
    }
    await new Promise((res) => setTimeout(res, 1000 * 2 ** i));
  }
  throw last;
}

/** Ends a recording on the server without sending more (a failed upload, a recorder that could not start). */
export const stopOnServer = (id: string) => upload(`/api/team-chat/recordings/${id}/stop`, new Blob([])).catch(() => undefined);

export class MeetingRecorder {
  private canvas = document.createElement('canvas');
  private g: CanvasRenderingContext2D;
  private actx = new AudioContext();
  private mix = this.actx.createMediaStreamDestination();
  private inputs = new Map<string, MediaStreamAudioSourceNode>();
  private videos = new Map<string, HTMLVideoElement>();
  private images = new Map<string, HTMLImageElement>();
  private ticker: Worker | null = null;
  private timer = 0;
  private video: MediaRecorder | null = null;
  private part: MediaRecorder | null = null;
  private partN = 0;
  private partStart = 0;
  private seq = 0;
  private chain: Promise<void> = Promise.resolve();
  private stopped = false;
  private failed = false;
  readonly startedAt = Date.now();

  constructor(
    readonly id: string,
    private readonly sources: () => RecSource[],
    private readonly onError: (message: string) => void,
    private readonly maxSec = 3 * 3600,
  ) {
    this.canvas.width = W;
    this.canvas.height = H;
    this.g = this.canvas.getContext('2d')!;
  }

  start() {
    void this.actx.resume().catch(() => undefined);
    this.frame();
    const picture = (this.canvas as HTMLCanvasElement & { captureStream(fps?: number): MediaStream }).captureStream(FPS).getVideoTracks()[0];
    const sound = this.mix.stream.getAudioTracks()[0];
    const mime = pick(['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']);
    this.video = new MediaRecorder(new MediaStream([picture, sound]), { mimeType: mime, videoBitsPerSecond: 700_000, audioBitsPerSecond: 64_000 });
    this.video.ondataavailable = (e) => {
      if (!e.data.size) return;
      const n = this.seq++;
      this.queue(() => upload(`/api/team-chat/recordings/${this.id}/video?seq=${n}`, e.data));
    };
    this.video.start(PIECE_MS);
    this.startPart();
    // a steady clock (keeps drawing while the tab is in the background, e.g. while sharing another window)
    try {
      this.ticker = new Worker('/mediapipe/tick.js');
      this.ticker.onmessage = () => this.frame();
      this.ticker.postMessage(Math.round(1000 / FPS));
    } catch {
      this.timer = window.setInterval(() => this.frame(), Math.round(1000 / FPS));
    }
  }

  /** The sound alone, in self-contained parts (each one file the speech provider can read). */
  private startPart() {
    if (this.stopped) return;
    const mime = pick(['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']);
    if (!mime) return;
    const rec = new MediaRecorder(new MediaStream(this.mix.stream.getAudioTracks()), { mimeType: mime, audioBitsPerSecond: 32_000 });
    const chunks: Blob[] = [];
    const n = this.partN++;
    const start = Math.round((Date.now() - this.startedAt) / 1000);
    this.partStart = Date.now();
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    rec.onstop = () => {
      const blob = new Blob(chunks, { type: mime });
      if (blob.size) this.queue(() => upload(`/api/team-chat/recordings/${this.id}/audio?part=${n}&start=${start}`, blob));
    };
    rec.start();
    this.part = rec;
  }

  private queue(job: () => Promise<void>) {
    this.chain = this.chain.then(async () => {
      if (this.failed) return;
      try {
        await job();
      } catch (e) {
        this.failed = true;
        this.onError((e as Error).message);
      }
    });
  }

  get seconds() {
    return Math.round((Date.now() - this.startedAt) / 1000);
  }

  get active() {
    return !this.stopped;
  }

  /** false once a piece could not be sent (the recording was stopped early) */
  get ok() {
    return !this.failed;
  }

  /** Stop, send what is left, and ask the server to write the transcript and summary. */
  async stop(): Promise<void> {
    if (this.stopped) return this.chain;
    this.stopped = true;
    this.ticker?.terminate();
    clearInterval(this.timer);
    const done = (r: MediaRecorder | null) =>
      new Promise<void>((res) => {
        if (!r || r.state === 'inactive') return res();
        r.addEventListener('stop', () => setTimeout(res, 0), { once: true });
        r.stop();
      });
    await Promise.all([done(this.video), done(this.part)]);
    await this.chain;
    for (const v of this.videos.values()) v.srcObject = null;
    for (const n of this.inputs.values()) n.disconnect();
    void this.actx.close().catch(() => undefined);
    if (!this.failed) await upload(`/api/team-chat/recordings/${this.id}/finish`, new Blob([])).catch((e) => this.onError((e as Error).message));
    // a piece failed: the red sign goes away for everyone now (the server finishes what arrived)
    else await stopOnServer(this.id);
  }

  // --- drawing ---------------------------------------------------------------------------------------------------------
  private frame() {
    if (this.stopped) return;
    if (this.seconds >= this.maxSec) {
      void this.stop();
      return;
    }
    if (this.part && Date.now() - this.partStart >= PART_MS) {
      this.part.stop();
      this.startPart();
    }
    const list = this.sources();
    this.syncAudio(list);
    const g = this.g;
    g.fillStyle = '#111317';
    g.fillRect(0, 0, W, H);
    const screen = list.find((s) => s.screen && s.video);
    if (screen) {
      // a shared screen fills most of the picture, the people go in a column beside it
      const others = list.filter((s) => s !== screen).slice(0, 4);
      const side = others.length ? 200 : 0;
      this.tile(screen, 8, 8, W - side - (side ? 24 : 16), H - 16, true);
      const h = Math.min(150, (H - 8 * (others.length + 1)) / Math.max(1, others.length));
      others.forEach((s, i) => this.tile(s, W - side - 8, 8 + i * (h + 8), side, h, false));
    } else {
      const n = Math.max(1, list.length);
      const cols = Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      const gap = 8;
      // 4:3 tiles, as large as fit
      let tw = (W - gap * (cols + 1)) / cols;
      let th = (tw * 3) / 4;
      if (th * rows + gap * (rows + 1) > H) {
        th = (H - gap * (rows + 1)) / rows;
        tw = (th * 4) / 3;
      }
      const top = (H - (th * rows + gap * (rows - 1))) / 2;
      list.forEach((s, i) => {
        const r = Math.floor(i / cols);
        const inRow = r === rows - 1 ? n - r * cols : cols;
        const left = (W - (tw * inRow + gap * (inRow - 1))) / 2;
        this.tile(s, left + (i % cols) * (tw + gap), top + r * (th + gap), tw, th, false);
      });
    }
    // drop the players of people who left
    const keep = new Set(list.map((s) => s.video?.id).filter(Boolean));
    for (const [k, v] of this.videos)
      if (!keep.has(k)) {
        v.srcObject = null;
        this.videos.delete(k);
      }
  }

  private player(track: MediaStreamTrack): HTMLVideoElement {
    let v = this.videos.get(track.id);
    if (!v) {
      v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.srcObject = new MediaStream([track]);
      void v.play().catch(() => undefined);
      this.videos.set(track.id, v);
    }
    return v;
  }

  private image(url: string): HTMLImageElement | null {
    let img = this.images.get(url);
    if (!img) {
      img = new Image();
      img.src = url;
      this.images.set(url, img);
    }
    return img.complete && img.naturalWidth ? img : null;
  }

  private tile(s: RecSource, x: number, y: number, w: number, h: number, contain: boolean) {
    const g = this.g;
    g.save();
    g.beginPath();
    g.roundRect(x, y, w, h, 8);
    g.clip();
    g.fillStyle = '#25272d';
    g.fillRect(x, y, w, h);
    const v = s.video && s.video.readyState === 'live' && (s.cam || s.screen) ? this.player(s.video) : null;
    if (v && v.videoWidth) {
      const vr = v.videoWidth / v.videoHeight;
      // a camera fills its tile (cut at the edges), a screen is shown whole
      const wide = vr > w / h;
      const byWidth = contain ? wide : !wide;
      const dw = byWidth ? w : h * vr;
      const dh = byWidth ? w / vr : h;
      g.drawImage(v, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    } else {
      const r = Math.min(w, h) * 0.22;
      const cx = x + w / 2;
      const cy = y + h / 2 - 8;
      const img = s.avatar ? this.image(s.avatar) : null;
      g.save();
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.clip();
      if (img) g.drawImage(img, cx - r, cy - r, r * 2, r * 2);
      else {
        g.fillStyle = '#4b5563';
        g.fillRect(cx - r, cy - r, r * 2, r * 2);
        g.fillStyle = '#fff';
        g.font = `600 ${Math.round(r)}px system-ui, sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText((s.name.trim()[0] || '?').toUpperCase(), cx, cy + 1);
      }
      g.restore();
    }
    // the name in the corner
    g.font = '600 13px system-ui, sans-serif';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    const label = s.name.length > 32 ? `${s.name.slice(0, 31)}…` : s.name;
    const lw = g.measureText(label).width + 14;
    g.fillStyle = 'rgba(0,0,0,.55)';
    g.beginPath();
    g.roundRect(x + 6, y + h - 28, lw, 22, 5);
    g.fill();
    g.fillStyle = '#fff';
    g.fillText(label, x + 13, y + h - 17);
    g.restore();
  }

  /** Everyone's sound into one mix (people coming and going). */
  private syncAudio(list: RecSource[]) {
    const live = new Set<string>();
    for (const s of list) {
      const t = s.audio;
      if (!t || t.readyState !== 'live') continue;
      live.add(t.id);
      if (!this.inputs.has(t.id)) {
        try {
          const node = this.actx.createMediaStreamSource(new MediaStream([t]));
          node.connect(this.mix);
          this.inputs.set(t.id, node);
        } catch {
          /* a track that cannot be mixed is left out */
        }
      }
    }
    for (const [k, n] of this.inputs)
      if (!live.has(k)) {
        n.disconnect();
        this.inputs.delete(k);
      }
  }
}
