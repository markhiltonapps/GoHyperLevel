/**
 * Find a company's logo from its website address (docs/profile.md#company): "Fill in from website" on the profile and on the
 * meeting join screen for guests. The page is read once through safeFetch (no internal addresses, size and time limits),
 * the best logo candidate is fetched and handed back as a data URL – the browser then fits it into the name bar's plate
 * (web/src/pages/ProfileCard.tsx logoPng), so SVG and ICO become a PNG there and nothing from the site is stored as is.
 *
 * Order of preference: a schema.org "logo", an <img> that calls itself a logo (usually the wordmark in the header), og:logo,
 * the largest apple-touch-icon / icon, and finally /favicon.ico.
 */
import { contentMatches } from '../core/files.js';
import { safeFetch } from './net.js';

const IMAGE_TYPES = /^image\/(png|jpeg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon)$/;
const MAX_IMAGE = 1024 * 1024;

/** "acme.com", "www.acme.com/about" or a full address → https://… (null if it is no web address). */
export function siteUrl(input: unknown): URL | null {
  let s = String(input ?? '').trim();
  if (!s || s.length > 300 || /\s/.test(s)) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !/\.[a-z]{2,}$/i.test(u.hostname) || u.username || u.password) return null;
    return u;
  } catch {
    return null;
  }
}

const attr = (tag: string, name: string): string | null => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[1] ?? m[2] ?? m[3] ?? '').trim() : null;
};
const unescape = (s: string) => s.replace(/&amp;/g, '&').replace(/&#x2F;/gi, '/').replace(/&#47;/g, '/').replace(/&quot;/g, '"');

/** The candidate addresses on a page, best first. */
export function logoCandidates(html: string, base: URL): string[] {
  const page = html.slice(0, 600_000);
  const out: string[] = [];
  const add = (href: string | null | undefined) => {
    if (!href) return;
    try {
      const u = new URL(unescape(href), base);
      if ((u.protocol === 'https:' || u.protocol === 'http:') && !out.includes(u.href)) out.push(u.href);
    } catch {
      /* not an address */
    }
  };
  // schema.org Organization logo (JSON-LD): "logo": "…" or "logo": { "url": "…" }
  for (const m of page.matchAll(/"logo"\s*:\s*(?:"([^"]+)"|\{[^}]*?"url"\s*:\s*"([^"]+)")/g)) add(m[1] ?? m[2]);
  // the site's own wordmark: only in the page header (or the top of the page) – further down, "logo" pictures are usually the
  // customers' logos ("trusted by …"). An <img> that calls itself a logo, or the picture in the link to the home page.
  const head = page.match(/<header\b[\s\S]*?<\/header>/i)?.[0] ?? page.match(/<nav\b[\s\S]*?<\/nav>/i)?.[0] ?? page.slice(page.search(/<body\b/i) >>> 0, (page.search(/<body\b/i) >>> 0) + 15_000);
  let fromHead = 0;
  for (const m of head.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>|<img\b[^>]*>/gi)) {
    const block = m[0];
    const img = block.startsWith('<img') ? block : block.match(/<img\b[^>]*>/i)?.[0];
    if (!img) continue;
    const hint = `${attr(img, 'class') ?? ''} ${attr(img, 'id') ?? ''} ${attr(img, 'alt') ?? ''} ${attr(img, 'src') ?? ''} ${block.startsWith('<a') ? (attr(block, 'class') ?? '') : ''}`;
    const home = block.startsWith('<a') && /^(\/|\.\/|#|\/index\.html?|https?:\/\/[^/]+\/?)?$/i.test(attr(block, 'href') ?? '');
    if (/logo|brand/i.test(hint) || home) {
      add(attr(img, 'src') ?? attr(img, 'data-src'));
      if (++fromHead >= 2) break;
    }
  }
  for (const m of page.matchAll(/<meta\b[^>]*>/gi)) {
    const p = (attr(m[0], 'property') ?? attr(m[0], 'name') ?? '').toLowerCase();
    if (p === 'og:logo') add(attr(m[0], 'content'));
  }
  // icons: the biggest first (apple-touch-icon is 180×180 and square; a plain favicon is often 16×16)
  const icons: { href: string; size: number }[] = [];
  for (const m of page.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attr(m[0], 'rel') ?? '').toLowerCase();
    const href = attr(m[0], 'href');
    if (!href || !/(^|\s)(icon|apple-touch-icon|apple-touch-icon-precomposed|mask-icon)(\s|$)/.test(rel)) continue;
    const sizes = attr(m[0], 'sizes') ?? '';
    const n = /any/i.test(sizes) || /\.svg(\?|$)/i.test(href) ? 512 : Number(sizes.match(/(\d+)x\d+/i)?.[1] ?? (rel.includes('apple') ? 180 : 32));
    icons.push({ href, size: n });
  }
  for (const i of icons.sort((a, b) => b.size - a.size)) add(i.href);
  add('/favicon.ico');
  return out;
}

const looksLike = (mime: string, buf: Buffer): boolean => {
  if (mime === 'image/svg+xml') return /<svg[\s>]/i.test(buf.subarray(0, 4000).toString('utf8'));
  if (mime === 'image/x-icon' || mime === 'image/vnd.microsoft.icon') return buf.length > 6 && buf[0] === 0 && buf[1] === 0 && (buf[2] === 1 || buf[2] === 2);
  if (mime === 'image/gif') return buf.subarray(0, 4).toString('latin1') === 'GIF8';
  return contentMatches(mime, buf);
};

/** The type by the file's first bytes when the server says nothing useful ("application/octet-stream"). */
const sniff = (buf: Buffer): string | null => {
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  if (buf[0] === 0 && buf[1] === 0 && buf[2] === 1) return 'image/x-icon';
  if (/<svg[\s>]/i.test(buf.subarray(0, 4000).toString('utf8'))) return 'image/svg+xml';
  return null;
};

async function fetchImage(href: string): Promise<{ mime: string; buf: Buffer } | null> {
  try {
    const r = await safeFetch(href, { timeoutMs: 6000, maxBytes: MAX_IMAGE, headers: { accept: 'image/*' } });
    if (!r.ok || !r.bytes) return null;
    const buf = await r.bytes();
    if (buf.length < 40) return null;
    let mime = String(r.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (!IMAGE_TYPES.test(mime)) mime = sniff(buf) ?? '';
    if (!IMAGE_TYPES.test(mime) || !looksLike(mime, buf)) return null;
    return { mime, buf };
  } catch {
    return null;
  }
}

export type SiteLogo = { data: string; mime: string; source: string };

/** The logo of the site at `input`, or null if none could be found (the page or its pictures could not be read). */
export async function findSiteLogo(input: unknown): Promise<SiteLogo | null> {
  const start = siteUrl(input);
  if (!start) return null;
  let html = '';
  try {
    const r = await safeFetch(start.href, { timeoutMs: 8000, maxBytes: 1_500_000, headers: { accept: 'text/html,application/xhtml+xml' } });
    if (r.ok && /html|xml/i.test(String(r.headers['content-type'] ?? 'text/html'))) html = await r.text();
  } catch {
    /* the page is down or refuses – /favicon.ico may still answer */
  }
  for (const href of logoCandidates(html, start).slice(0, 8)) {
    const img = await fetchImage(href);
    if (img) return { data: `data:${img.mime};base64,${img.buf.toString('base64')}`, mime: img.mime, source: href };
  }
  return null;
}
