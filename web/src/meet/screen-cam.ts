/**
 * Screen and camera at the same time (docs/team-chat.md#in-the-meeting): while you share your screen, your camera picture sits in
 * a round bubble on the shared picture – bottom right at first; the presenter can drag it anywhere and change its size on their
 * own tile (MeetingRoom.tsx BubbleEditor), and the place is kept on this device. It is one picture, so everyone – guests, phones, the
 * recording – sees it without anything new on the connection (client.ts keeps exactly one video line per person).
 *
 * Drawn by a worker clock (/mediapipe/tick.js): while you present, this tab is usually in the background, where page timers
 * slow to once a second and animation frames stop.
 */
const MAX_W = 1920;
const FPS = 24;
const KEY = 'pghl.meet.bubble';

/** Where the bubble sits: its centre as a share of the picture's width and height, its diameter as a share of the shorter side. */
export type BubblePlace = { x: number; y: number; size: number };
export const BUBBLE_MIN = 0.1;
export const BUBBLE_MAX = 0.6;
const DEFAULT: BubblePlace = { x: 0.915, y: 0.85, size: 0.22 };

function savedPlace(): BubblePlace {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as BubblePlace | null;
    if (p && [p.x, p.y, p.size].every((n) => typeof n === 'number' && Number.isFinite(n))) return p;
  } catch {
    /* unreadable – use the corner */
  }
  return { ...DEFAULT };
}

export class ScreenCam {
  readonly track: MediaStreamTrack;
  private out = document.createElement('canvas');
  private g: CanvasRenderingContext2D;
  private screenV = document.createElement('video');
  private camV = document.createElement('video');
  private camSrc: MediaStreamTrack | null = null;
  private ticker: Worker | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  /** Where the bubble is now (see BubblePlace); change it with move(). */
  place: BubblePlace = savedPlace();

  /** cam(): the camera track to show right now, or null (camera off) – asked for every picture. */
  constructor(
    screen: MediaStreamTrack,
    private cam: () => MediaStreamTrack | null,
  ) {
    this.g = this.out.getContext('2d')!;
    for (const v of [this.screenV, this.camV]) {
      v.muted = true;
      v.playsInline = true;
    }
    this.screenV.srcObject = new MediaStream([screen]);
    void this.screenV.play().catch(() => undefined);
    const s = screen.getSettings();
    this.resize(s.width || 1280, s.height || 720);
    this.track = this.out.captureStream(FPS).getVideoTracks()[0];
    // shared screens are mostly text and slides: keep letters sharp rather than motion smooth
    if ('contentHint' in this.track) this.track.contentHint = 'detail';
    this.draw();
    try {
      this.ticker = new Worker('/mediapipe/tick.js');
      this.ticker.onmessage = () => this.draw();
      this.ticker.postMessage(Math.round(1000 / FPS));
    } catch {
      this.timer = setInterval(() => this.draw(), Math.round(1000 / FPS));
    }
  }

  /** The picture's size in pixels (the bubble editor maps the tile onto it). */
  get size() {
    return { w: this.out.width, h: this.out.height };
  }

  /** Move or resize the bubble (kept inside the picture); `save` keeps it for the next time. */
  move(p: Partial<BubblePlace>, save = false) {
    const next = { ...this.place, ...p };
    next.size = Math.min(BUBBLE_MAX, Math.max(BUBBLE_MIN, next.size));
    const { width: W, height: H } = this.out;
    const r = (next.size * Math.min(W, H)) / 2 + 4;
    next.x = Math.min(1 - r / W, Math.max(r / W, next.x));
    next.y = Math.min(1 - r / H, Math.max(r / H, next.y));
    this.place = next;
    if (save)
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* private mode */
      }
  }

  /** Back to the bottom-right corner at the normal size. */
  reset() {
    this.move({ ...DEFAULT }, true);
  }

  private resize(w: number, h: number) {
    const k = Math.min(1, MAX_W / w);
    const W = Math.max(2, Math.round(w * k));
    const H = Math.max(2, Math.round(h * k));
    if (this.out.width !== W || this.out.height !== H) {
      this.out.width = W;
      this.out.height = H;
    }
  }

  private draw() {
    if (this.stopped) return;
    const v = this.screenV;
    if (v.videoWidth) this.resize(v.videoWidth, v.videoHeight);
    const { width: W, height: H } = this.out;
    const g = this.g;
    if (v.readyState >= 2) g.drawImage(v, 0, 0, W, H);
    else {
      g.fillStyle = '#0d1533';
      g.fillRect(0, 0, W, H);
    }
    const cam = this.cam();
    if (cam !== this.camSrc) {
      this.camSrc = cam;
      this.camV.srcObject = cam ? new MediaStream([cam]) : null;
      if (cam) void this.camV.play().catch(() => undefined);
    }
    const c = this.camV;
    if (!cam || c.readyState < 2 || !c.videoWidth) return;
    // the bubble: where the presenter put it (a fifth of the shorter side, bottom right, at first), a ring in the accent colour
    this.move({});
    const d = Math.round(Math.min(W, H) * this.place.size);
    const cx = this.place.x * W;
    const cy = this.place.y * H;
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.45)';
    g.shadowBlur = d * 0.12;
    g.fillStyle = '#3b82f6';
    g.beginPath();
    g.arc(cx, cy, d / 2 + Math.max(3, d * 0.025), 0, Math.PI * 2);
    g.fill();
    g.restore();
    g.save();
    g.beginPath();
    g.arc(cx, cy, d / 2, 0, Math.PI * 2);
    g.clip();
    // cover the circle, centred (like object-fit: cover)
    const k = Math.max(d / c.videoWidth, d / c.videoHeight);
    const iw = c.videoWidth * k;
    const ih = c.videoHeight * k;
    g.drawImage(c, cx - iw / 2, cy - ih / 2, iw, ih);
    g.restore();
  }

  stop() {
    this.stopped = true;
    this.ticker?.terminate();
    this.ticker = null;
    if (this.timer) clearInterval(this.timer);
    this.track.stop();
    this.screenV.srcObject = null;
    this.camV.srcObject = null;
  }
}
