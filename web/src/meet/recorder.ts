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
  /** company logo, drawn on a light plate at the start of the name bar */
  logo?: string | null;
  /** The small line under the name, already in the viewer's language (e.g. "Acme · Host"). */
  role?: string;
};

const W = 960;
const H = 540;
// the "Broadcast studio" look of the room (meet.css), drawn into the recording
const ACCENT = '#3b82f6';
const INK = '#060c22';
const COND = "'Barlow Condensed', 'Roboto Condensed', 'Arial Narrow', system-ui, sans-serif";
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
    // the name bars use the room's condensed font; until it has loaded, the fallback is drawn
    void document.fonts?.load(`700 20px ${COND}`).catch(() => undefined);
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
    this.backdrop();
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
      const gap = 14;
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

  /** Navy studio background with two soft lights (still: the moving light is only in the room). */
  private backdrop() {
    const g = this.g;
    g.fillStyle = INK;
    g.fillRect(0, 0, W, H);
    const light = (x: number, y: number, r: number, color: string) => {
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, color);
      grad.addColorStop(1, 'rgba(6,12,34,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, W, H);
    };
    light(W * 0.18, H * 0.28, W * 0.42, 'rgba(37,99,235,0.38)');
    light(W * 0.84, H * 0.74, W * 0.4, 'rgba(14,165,233,0.26)');
  }

  private tile(s: RecSource, x: number, y: number, w: number, h: number, contain: boolean) {
    const g = this.g;
    const v = s.video && s.video.readyState === 'live' && (s.cam || s.screen) ? this.player(s.video) : null;
    const live = !!(v && v.videoWidth);
    g.save();
    g.beginPath();
    g.roundRect(x, y, w, h, 9);
    g.clip();
    if (live) {
      g.fillStyle = '#0d1533';
      g.fillRect(x, y, w, h);
      const vr = v!.videoWidth / v!.videoHeight;
      // a camera fills its tile (cut at the edges), a screen is shown whole
      const wide = vr > w / h;
      const byWidth = contain ? wide : !wide;
      const dw = byWidth ? w : h * vr;
      const dh = byWidth ? w / vr : h;
      g.drawImage(v!, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    } else {
      // camera off: the profile picture (or first letter) in a glowing ring on a soft spotlight
      const spot = g.createRadialGradient(x + w / 2, y + h * 0.42, 0, x + w / 2, y + h * 0.42, Math.max(w, h) * 0.7);
      spot.addColorStop(0, '#1e2a52');
      spot.addColorStop(1, '#0a1030');
      g.fillStyle = spot;
      g.fillRect(x, y, w, h);
      const r = Math.min(w, h) * 0.24;
      const cx = x + w / 2;
      const cy = y + h * 0.42;
      const ring = g.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
      ring.addColorStop(0, ACCENT);
      ring.addColorStop(1, '#67e8f9');
      g.save();
      g.shadowColor = 'rgba(59,130,246,0.55)';
      g.shadowBlur = r * 0.5;
      g.fillStyle = ring;
      g.beginPath();
      g.arc(cx, cy, r + Math.max(2, r * 0.07), 0, Math.PI * 2);
      g.fill();
      g.restore();
      const img = s.avatar ? this.image(s.avatar) : null;
      g.save();
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.clip();
      if (img) {
        // cover the circle, like object-fit: cover
        const k = Math.max((r * 2) / img.naturalWidth, (r * 2) / img.naturalHeight);
        const iw = img.naturalWidth * k;
        const ih = img.naturalHeight * k;
        g.drawImage(img, cx - iw / 2, cy - ih / 2, iw, ih);
      } else {
        g.fillStyle = '#1e293b';
        g.fillRect(cx - r, cy - r, r * 2, r * 2);
        g.fillStyle = '#fff';
        g.font = `700 ${Math.round(r * 0.9)}px ${COND}`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText((s.name.trim()[0] || '?').toUpperCase(), cx, cy + 1);
      }
      g.restore();
    }
    this.lowerThird(s, x, y, w, h, live);
    g.restore();
    // the frame: thin, shining in the accent colour at two corners
    const frame = g.createLinearGradient(x, y, x + w, y + h);
    frame.addColorStop(0, ACCENT);
    frame.addColorStop(0.35, 'rgba(255,255,255,0.2)');
    frame.addColorStop(0.65, 'rgba(255,255,255,0.05)');
    frame.addColorStop(1, ACCENT);
    g.strokeStyle = frame;
    g.lineWidth = 2;
    g.beginPath();
    g.roundRect(x + 1, y + 1, w - 2, h - 2, 8);
    g.stroke();
  }

  /** The name as a TV lower third: accent bar, name in capitals, the role underneath. */
  private lowerThird(s: RecSource, x: number, y: number, w: number, h: number, live: boolean) {
    const g = this.g;
    const k = Math.max(0.6, Math.min(1.1, w / 360));
    const name = (s.name.length > 32 ? `${s.name.slice(0, 31)}…` : s.name).toUpperCase();
    const sub = (s.role ?? '').toUpperCase();
    const pad = 12 * k;
    const nameSize = Math.round(19 * k);
    const subSize = Math.round(10 * k);
    // letter spacing where the browser can draw it (canvas letterSpacing)
    const font = (css: string, size: number, em: number) => {
      g.font = css;
      if ('letterSpacing' in g) (g as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${(em * size).toFixed(1)}px`;
    };
    const nameFont = () => font(`700 ${nameSize}px ${COND}`, nameSize, 0.05);
    const subFont = () => font(`600 ${subSize}px system-ui, sans-serif`, subSize, 0.1);
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    nameFont();
    const nw = g.measureText(name).width;
    subFont();
    const sw = sub ? g.measureText(sub).width : 0;
    const bh = sub ? nameSize + subSize + 12 : nameSize + 10;
    // the company logo on a white plate, as tall as the bar minus a margin, at most 2.6 × as wide
    const logo = s.logo ? this.image(s.logo) : null;
    const lh = bh - 8 * k;
    const lw = logo ? Math.min(lh * 2.6, (logo.naturalWidth / logo.naturalHeight) * lh) : 0;
    const plate = logo ? lw + 10 * k : 0;
    const textX = pad + (logo ? plate + 8 * k : 0);
    const bw = Math.min(w - 20, Math.max(nw, sw) + pad + textX);
    const bx = x + 2;
    const by = y + h - (live ? 14 : 12) * k - bh;
    g.fillStyle = 'rgba(6,12,34,0.86)';
    g.fillRect(bx, by, bw, bh);
    g.fillStyle = ACCENT;
    g.fillRect(bx, by, Math.max(4, 6 * k), bh);
    if (logo) {
      const px = bx + pad - 2 * k;
      g.fillStyle = '#fff';
      g.beginPath();
      g.roundRect(px, by + 4 * k, plate, bh - 8 * k, 3);
      g.fill();
      const ih = lh - 6 * k;
      const iw = Math.min(lw - 2 * k, (logo.naturalWidth / logo.naturalHeight) * ih);
      g.drawImage(logo, px + (plate - iw) / 2, by + 4 * k + (bh - 8 * k - ih) / 2, iw, ih);
    }
    g.save();
    g.beginPath();
    g.rect(bx, by, bw - 4, bh);
    g.clip();
    g.fillStyle = '#fff';
    nameFont();
    g.fillText(name, bx + textX, by + 4 + nameSize * 0.9);
    if (sub) {
      g.fillStyle = '#c7d2fe';
      subFont();
      g.fillText(sub, bx + textX, by + bh - 6);
    }
    font(g.font, 0, 0);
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
