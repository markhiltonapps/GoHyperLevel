/**
 * Meeting backgrounds: blur or replace what is behind you, in the browser (nothing leaves your computer but the finished
 * picture). Google's MediaPipe finds the person in each camera frame (selfie segmentation, ~250 KB model, WebAssembly
 * runtime from our own origin – vite.config.ts copies it to /mediapipe/wasm/); a canvas paints the person over the
 * blurred camera picture or over the chosen image, and the canvas becomes the video track the others receive.
 * Loaded on demand (dynamic import from client.ts), so it costs nothing until someone picks a background.
 *
 * MediaPipe also tries to send anonymous usage statistics to Google (odml.pa.googleapis.com) once a minute and has no
 * switch for it; the app's Content-Security-Policy (connect-src) blocks the request, so nothing leaves the browser.
 */
import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import type { Background } from './client';
import { loadImage } from './presets';

let segmenter: Promise<ImageSegmenter> | null = null;
function loadSegmenter(): Promise<ImageSegmenter> {
  segmenter ??= (async () => {
    const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
    const opts = (delegate: 'GPU' | 'CPU') => ({
      baseOptions: { modelAssetPath: '/mediapipe/selfie_segmenter.tflite', delegate },
      runningMode: 'VIDEO' as const,
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    });
    try {
      return await ImageSegmenter.createFromOptions(files, opts('GPU'));
    } catch {
      return await ImageSegmenter.createFromOptions(files, opts('CPU'));
    }
  })();
  segmenter.catch(() => (segmenter = null));
  return segmenter;
}

/** Can this browser blur with canvas filters? (Safari cannot: there a shrink-and-stretch blur stands in.) */
const canFilter = (() => {
  try {
    const c = document.createElement('canvas').getContext('2d');
    if (!c) return false;
    c.filter = 'blur(2px)';
    return c.filter === 'blur(2px)';
  } catch {
    return false;
  }
})();


/** Paints `src` so it covers w × h (cut at the sides or top/bottom, never stretched). */
function cover(ctx: CanvasRenderingContext2D, src: CanvasImageSource & { width?: number; height?: number; videoWidth?: number; videoHeight?: number }, w: number, h: number) {
  const sw = (src as HTMLVideoElement).videoWidth || (src as HTMLImageElement).naturalWidth || (src.width as number) || w;
  const sh = (src as HTMLVideoElement).videoHeight || (src as HTMLImageElement).naturalHeight || (src.height as number) || h;
  const s = Math.max(w / sw, h / sh);
  const dw = sw * s;
  const dh = sh * s;
  ctx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

/** A short video that loops silently behind you (same origin; the team's background files). */
async function loadLoop(url: string): Promise<HTMLVideoElement> {
  const v = document.createElement('video');
  v.muted = true;
  v.loop = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = url;
  await new Promise<void>((ok, fail) => {
    v.oncanplay = () => ok();
    v.onerror = () => fail(new Error('video'));
  });
  await v.play().catch(() => undefined);
  return v;
}

/**
 * The frames of an animated GIF, each with the time it ends (ImageDecoder: Chrome, Edge, Firefox). Without it – or for a GIF
 * that does not move – the caller falls back to the still picture.
 */
async function loadGif(url: string): Promise<{ frames: { bitmap: ImageBitmap; until: number }[]; total: number } | null> {
  const Dec = (globalThis as unknown as { ImageDecoder?: new (o: { data: ReadableStream<Uint8Array> | ArrayBuffer; type: string }) => { tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null }; decode: (o: { frameIndex: number }) => Promise<{ image: VideoFrame }>; close: () => void } }).ImageDecoder;
  if (!Dec) return null;
  const data = await (await fetch(url)).arrayBuffer();
  const dec = new Dec({ data, type: 'image/gif' });
  try {
    await dec.tracks.ready;
    const count = Math.min(dec.tracks.selectedTrack?.frameCount ?? 0, 600);
    if (count < 2) return null;
    const frames: { bitmap: ImageBitmap; until: number }[] = [];
    let at = 0;
    for (let i = 0; i < count; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      // browsers treat very short GIF delays as 100 ms
      const ms = image.duration && image.duration >= 20_000 ? image.duration / 1000 : 100;
      at += ms;
      frames.push({ bitmap: await createImageBitmap(image), until: at });
      image.close();
    }
    return { frames, total: at };
  } finally {
    dec.close();
  }
}

/** The work size of the segmentation: small is fast, the mask is stretched (smoothly) to the full picture. */
const SEG_W = 320;

export class BackgroundProcessor {
  readonly track: MediaStreamTrack;
  private video = document.createElement('video');
  private out = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private small = document.createElement('canvas');
  private sctx: CanvasRenderingContext2D;
  private mask = document.createElement('canvas');
  private mctx: CanvasRenderingContext2D;
  private blurC = document.createElement('canvas');
  private bctx: CanvasRenderingContext2D;
  private maskData: ImageData | null = null;
  private image: HTMLImageElement | null = null;
  /** a moving background: a looping video, or the frames of an animated GIF */
  private motionVideo: HTMLVideoElement | null = null;
  private gif: { frames: { bitmap: ImageBitmap; until: number }[]; total: number } | null = null;
  private ticker: Worker | null = null;
  private busy = false;
  private stopped = false;
  private lastTime = -1;
  private lastRun = 0;
  /** average milliseconds per frame (shown nowhere; handy when a computer is too slow) */
  cost = 0;
  private painted!: () => void;
  /** the first finished picture – until then the track would be black, so nobody is switched over before it */
  private firstFrame = new Promise<void>((r) => (this.painted = r));

  private constructor(
    private source: MediaStreamTrack,
    private seg: ImageSegmenter,
    private bg: Background,
  ) {
    this.ctx = this.out.getContext('2d')!;
    this.sctx = this.small.getContext('2d', { willReadFrequently: true })!;
    this.mctx = this.mask.getContext('2d')!;
    this.bctx = this.blurC.getContext('2d')!;
    this.video.muted = true;
    this.video.playsInline = true;
    this.size();
    this.track = this.out.captureStream(30).getVideoTracks()[0];
  }

  static async create(source: MediaStreamTrack, bg: Background): Promise<BackgroundProcessor> {
    const seg = await loadSegmenter();
    const p = new BackgroundProcessor(source, seg, bg);
    await p.setBackground(bg);
    await p.setSource(source);
    p.start();
    await Promise.race([p.firstFrame, new Promise((r) => setTimeout(r, 2500))]);
    return p;
  }

  private size() {
    const s = this.source.getSettings();
    const w = s.width || 640;
    const h = s.height || 480;
    if (this.out.width !== w || this.out.height !== h) {
      this.out.width = w;
      this.out.height = h;
    }
    this.small.width = SEG_W;
    this.small.height = Math.round((SEG_W * h) / w);
    this.mask.width = this.small.width;
    this.mask.height = this.small.height;
    this.maskData = this.mctx.createImageData(this.mask.width, this.mask.height);
  }

  async setSource(track: MediaStreamTrack) {
    this.source = track;
    this.video.srcObject = new MediaStream([track]);
    this.size();
    await this.video.play().catch(() => undefined);
  }

  async setBackground(bg: Background) {
    const motion = bg.kind === 'image' ? bg.motion : null;
    const video = motion === 'video' && bg.kind === 'image' ? await loadLoop(bg.url) : null;
    const gif = motion === 'gif' && bg.kind === 'image' ? await loadGif(bg.url).catch(() => null) : null;
    const image = bg.kind === 'image' && !video && !gif ? await loadImage(bg.url) : null;
    this.dropMotion();
    this.motionVideo = video;
    this.gif = gif;
    this.image = image;
    this.bg = bg;
  }

  private dropMotion() {
    if (this.motionVideo) {
      this.motionVideo.pause();
      this.motionVideo.removeAttribute('src');
      this.motionVideo.load();
    }
    this.gif?.frames.forEach((f) => f.bitmap.close());
    this.motionVideo = null;
    this.gif = null;
  }

  /** The picture behind you right now: the current frame of a moving background, or the still picture. */
  private backdrop(): CanvasImageSource | null {
    if (this.motionVideo && this.motionVideo.readyState >= 2) return this.motionVideo;
    if (this.gif) {
      const t = performance.now() % this.gif.total;
      return (this.gif.frames.find((f) => t < f.until) ?? this.gif.frames[this.gif.frames.length - 1]).bitmap;
    }
    return this.image;
  }

  set enabled(on: boolean) {
    this.track.enabled = on;
  }

  private start() {
    try {
      this.ticker = new Worker('/mediapipe/tick.js');
      this.ticker.onmessage = () => this.frame();
      this.ticker.postMessage(33);
    } catch {
      const loop = () => {
        if (this.stopped) return;
        this.frame();
        setTimeout(loop, 33);
      };
      loop();
    }
  }

  private frame() {
    if (this.stopped || this.busy || this.video.readyState < 2 || !this.source.enabled) return;
    if (this.video.currentTime === this.lastTime) return;
    // a slow computer: fewer pictures per second rather than a page that no longer reacts (at most ~60 % of the time here)
    if (performance.now() - this.lastRun < this.cost * 1.6) return;
    this.lastRun = performance.now();
    this.lastTime = this.video.currentTime;
    this.busy = true;
    const t0 = performance.now();
    try {
      const { width: W, height: H } = this.out;
      const { width: sw, height: sh } = this.small;
      if (this.video.videoWidth && (this.video.videoWidth !== W || this.video.videoHeight !== H)) {
        // the camera changed its size (another device, rotated phone, another video quality)
        this.out.width = this.video.videoWidth;
        this.out.height = this.video.videoHeight;
        this.size();
      }
      this.sctx.drawImage(this.video, 0, 0, sw, sh);
      const result = this.seg.segmentForVideo(this.small, t0);
      const conf = result.confidenceMasks?.[0]?.getAsFloat32Array();
      if (conf && this.maskData) {
        const d = this.maskData.data;
        for (let i = 0, j = 3; i < conf.length; i++, j += 4) {
          // a little contrast on the edge: below 0.25 surely background, above 0.75 surely person
          const a = (conf[i] - 0.25) * 2;
          d[j] = a <= 0 ? 0 : a >= 1 ? 255 : a * 255;
        }
        this.mctx.putImageData(this.maskData, 0, 0);
      }
      result.close();
      this.paint();
      this.painted();
    } catch {
      /* one bad frame: the next one tries again */
    } finally {
      this.busy = false;
      this.cost = this.cost * 0.9 + (performance.now() - t0) * 0.1;
    }
  }

  private paint() {
    const { ctx, out } = this;
    const W = out.width;
    const H = out.height;
    ctx.save();
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(this.video, 0, 0, W, H);
    // keep the person: the small mask, stretched smoothly (that softens its edge)
    ctx.globalCompositeOperation = 'destination-in';
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.mask, 0, 0, W, H);
    // and paint the background behind
    ctx.globalCompositeOperation = 'destination-over';
    const back = this.bg.kind === 'image' ? this.backdrop() : null;
    if (back) cover(ctx, back as HTMLImageElement, W, H);
    else if (this.bg.kind === 'blur') this.blurred(this.bg.strength === 'strong' ? 18 : 8);
    else ctx.drawImage(this.video, 0, 0, W, H);
    ctx.restore();
  }

  /** The camera picture, blurred: done on a quarter-size copy (16× less work) and stretched back – it is blurred anyway. */
  private blurred(px: number) {
    const { ctx, out, bctx, blurC } = this;
    // Safari has no canvas filters: there a much smaller copy, stretched, does the blurring
    const f = canFilter ? 4 : px > 10 ? 24 : 12;
    const w = Math.max(8, Math.round(out.width / f));
    const h = Math.max(6, Math.round(out.height / f));
    if (blurC.width !== w || blurC.height !== h) {
      blurC.width = w;
      blurC.height = h;
    }
    if (canFilter) {
      const r = px / f;
      bctx.filter = `blur(${r}px)`;
      // a little larger, so the soft edge of the blur stays outside the picture
      bctx.drawImage(this.video, -2 * r, -2 * r, w + 4 * r, h + 4 * r);
      bctx.filter = 'none';
    } else {
      bctx.imageSmoothingQuality = 'high';
      bctx.drawImage(this.video, 0, 0, w, h);
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(blurC, 0, 0, out.width, out.height);
  }

  stop() {
    this.stopped = true;
    this.ticker?.postMessage(0);
    this.ticker?.terminate();
    this.track.stop();
    this.video.srcObject = null;
    this.dropMotion();
  }
}
