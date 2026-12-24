/**
 * The built-in meeting backgrounds and the shrinking of uploaded pictures. Small on purpose: the picker shows these
 * without loading the segmentation engine (background.ts).
 * - Photos and moving scenes: files in web/public/meet-bg/ (made for NeatoOS with an image/video generator, 4:3 like the
 *   video tiles, a quiet middle where the person sits): `<file>.jpg` or `<file>.mp4`, and `<file>-thumb.jpg` for the tile.
 * - Simple ones: drawn here (no file to load).
 */
export const loadImage = (url: string) =>
  new Promise<HTMLImageElement>((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('image'));
    img.src = url;
  });

export type Preset = {
  id: string;
  /** a photo or a moving scene from /meet-bg/ (the id is the file name) */
  file?: boolean;
  /** 'video': a short loop that plays behind you (labelled "Moving" in the picker) */
  motion?: 'video';
  /** a simple background drawn on a canvas */
  draw?: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
};

const gradient = (stops: string[], angle = 0) => (ctx: CanvasRenderingContext2D, w: number, h: number) => {
  const r = (angle * Math.PI) / 180;
  const g = ctx.createLinearGradient(w / 2 - (Math.cos(r) * w) / 2, h / 2 - (Math.sin(r) * h) / 2, w / 2 + (Math.cos(r) * w) / 2, h / 2 + (Math.sin(r) * h) / 2);
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
};
const bokeh = (base: string[], dots: string[]) => (ctx: CanvasRenderingContext2D, w: number, h: number) => {
  gradient(base, 90)(ctx, w, h);
  let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 38; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const rad = (0.03 + rnd() * 0.09) * w;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, dots[i % dots.length]);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
};
const shelves = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
  gradient(['#e9e4dc', '#d8d0c4'], 90)(ctx, w, h);
  ctx.fillStyle = 'rgba(120,100,80,0.35)';
  for (const y of [0.3, 0.55, 0.8]) ctx.fillRect(w * 0.05, h * y, w * 0.9, h * 0.015);
  let seed = 3;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  const colors = ['#8b5e3c', '#3f6e5a', '#a3473a', '#2f4f6f', '#c08a3e', '#6b5b95'];
  for (const y of [0.3, 0.55, 0.8])
    for (let x = w * 0.07; x < w * 0.93; ) {
      const bw = w * (0.012 + rnd() * 0.018);
      const bh = h * (0.12 + rnd() * 0.08);
      if (rnd() < 0.18) {
        x += bw * 3;
        continue;
      }
      ctx.fillStyle = colors[Math.floor(rnd() * colors.length)];
      ctx.globalAlpha = 0.75;
      ctx.fillRect(x, h * y - bh, bw, bh);
      ctx.globalAlpha = 1;
      x += bw + w * 0.003;
    }
  const g = ctx.createRadialGradient(w * 0.8, h * 0.15, 0, w * 0.8, h * 0.15, w * 0.6);
  g.addColorStop(0, 'rgba(255,248,230,0.55)');
  g.addColorStop(1, 'rgba(255,248,230,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
};

export const PRESETS: Preset[] = [
  // photos
  ...['home-office', 'living-room', 'library', 'open-office', 'boardroom', 'cafe', 'city-dusk', 'beach'].map((id) => ({ id, file: true })),
  // moving scenes (short loops)
  ...['fireplace-live', 'rain-live', 'beach-live', 'city-live'].map((id) => ({ id, file: true, motion: 'video' as const })),
  // simple, drawn
  { id: 'soft', draw: gradient(['#fdf2e9', '#f6d7c3', '#e9c2d0'], 35) },
  { id: 'ocean', draw: gradient(['#0f2a4a', '#1f5f8b', '#6fb3d2'], 60) },
  { id: 'lights', draw: bokeh(['#1b1530', '#2c2350'], ['rgba(255,190,110,0.55)', 'rgba(255,120,150,0.45)', 'rgba(120,180,255,0.4)']) },
  { id: 'study', draw: shelves },
  { id: 'slate', draw: gradient(['#2b2f36', '#3c434d', '#262a30'], 90) },
];

/** A preset as a picture: the file (or a data URL for a drawn one), large for the video, small for the choice tiles. */
export function presetUrl(p: Preset, w = 1280, h = 960): string {
  if (p.file) return w <= 320 ? `/meet-bg/${p.id}-thumb.jpg` : `/meet-bg/${p.id}.${p.motion === 'video' ? 'mp4' : 'jpg'}`;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  p.draw?.(c.getContext('2d')!, w, h);
  return c.toDataURL('image/jpeg', 0.9);
}
/** A saved built-in choice ("preset:beach") with its file and kind filled in. */
export function presetBackground(id: string): { url: string; motion: 'video' | null } {
  const p = PRESETS.find((x) => `preset:${x.id}` === id) ?? PRESETS[0];
  return { url: presetUrl(p), motion: p.motion ?? null };
}

/** An uploaded picture, shrunk to at most 1600 px and saved as JPEG (a phone photo is 3–6 MB, this is ~200 KB). */
export async function shrinkImage(file: File, max = 1600): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s);
    c.height = Math.round(img.naturalHeight * s);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.86);
  } finally {
    URL.revokeObjectURL(url);
  }
}
