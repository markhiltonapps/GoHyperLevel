/**
 * Screen and camera at the same time (docs/team-chat.md#in-the-meeting): while you share your screen, your camera picture sits in
 * a round bubble in the bottom-right corner of the shared picture. It is one picture, so everyone – guests, phones, the
 * recording – sees it without anything new on the connection (client.ts keeps exactly one video line per person).
 *
 * Drawn by a worker clock (/mediapipe/tick.js): while you present, this tab is usually in the background, where page timers
 * slow to once a second and animation frames stop.
 */
const MAX_W = 1920;
const FPS = 24;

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
    // the bubble: about a fifth of the shorter side, a small margin, a ring in the meeting's accent colour
    const d = Math.round(Math.min(W, H) * 0.22);
    const m = Math.round(d * 0.18);
    const cx = W - m - d / 2;
    const cy = H - m - d / 2;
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
