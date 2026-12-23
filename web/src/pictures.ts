/**
 * Pictures people add of themselves: a profile picture (square, round crop on screen) and a company logo (kept wide).
 * Used by Settings → My account (pages/ProfileCard.tsx) and the guest join screen of a meeting (meet/MeetingRoom.tsx).
 * Everything happens in the browser, so the server only gets a small JPEG/PNG/WebP – even from SVG or ICO files.
 */

/** A picture from a File, a Blob or a data/blob URL. */
async function load(src: Blob | string): Promise<{ img: HTMLImageElement; done: () => void }> {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  const done = () => {
    if (typeof src !== 'string') URL.revokeObjectURL(url);
  };
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => fail(new Error('image'));
      i.src = url;
    });
    // an SVG without its own size says 0 × 0 (or 150 × 150): give it room to draw sharply
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('image');
    return { img, done };
  } catch (e) {
    done();
    throw e;
  }
}

/** A square, centred crop as a JPEG data URL (size × size). */
export async function squareJpeg(src: Blob | string, size = 320, quality = 0.88): Promise<string> {
  const { img, done } = await load(src);
  try {
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return c.toDataURL('image/jpeg', quality);
  } finally {
    done();
  }
}

/**
 * A logo, scaled to fit w × h with its proportions kept, as PNG (a transparent background stays transparent); small logos
 * (a website's icon) are drawn larger so they stay sharp on the name bar. Too big as PNG → WebP.
 */
export async function logoPng(src: Blob | string, w = 600, h = 200, maxChars = 1.3e6): Promise<string> {
  const { img, done } = await load(src);
  try {
    const k = Math.min(w / img.naturalWidth, h / img.naturalHeight, Math.max(1, 96 / Math.min(img.naturalWidth, img.naturalHeight)));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    const png = c.toDataURL('image/png');
    return png.length < maxChars ? png : c.toDataURL('image/webp', 0.88);
  } finally {
    done();
  }
}

/** A web address someone typed, for "Fill in from website" ("acme.com" counts). */
export const looksLikeSite = (s: string) => /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(s.trim());
