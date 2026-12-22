import type { App } from '../core/app.js';

/**
 * Brand kit of a sub-account (Library → Brand kit): name, logos, colours, fonts, voice and image style, kept once and
 * read by the AI wherever it makes something – the assistant (texts, e-mails, posts), the website AI and AI Studio
 * images and videos. Stored in the sub-account's settings as `brand_kit`. Only text and public image URLs: nothing secret.
 */
export interface BrandKit {
  name: string;
  tagline: string;
  description: string;
  website: string;
  logo_url: string;
  logo_dark_url: string;
  icon_url: string;
  colors: { name: string; hex: string }[];
  heading_font: string;
  body_font: string;
  voice: string;
  audience: string;
  words_use: string;
  words_avoid: string;
  image_style: string;
  updated_at?: string;
}

export const EMPTY_KIT: BrandKit = {
  name: '',
  tagline: '',
  description: '',
  website: '',
  logo_url: '',
  logo_dark_url: '',
  icon_url: '',
  colors: [],
  heading_font: '',
  body_font: '',
  voice: '',
  audience: '',
  words_use: '',
  words_avoid: '',
  image_style: '',
};

const TEXT_MAX: Record<string, number> = {
  name: 120,
  tagline: 200,
  description: 2000,
  website: 300,
  logo_url: 600,
  logo_dark_url: 600,
  icon_url: 600,
  heading_font: 80,
  body_font: 80,
  voice: 1500,
  audience: 1000,
  words_use: 1000,
  words_avoid: 1000,
  image_style: 1000,
};
const URL_KEYS = new Set(['website', 'logo_url', 'logo_dark_url', 'icon_url']);
const HEX = /^#[0-9a-f]{6}$/i;

/** Cleans what the page sends: known fields only, bounded text, http(s) URLs, #rrggbb colours (at most 10). */
export function cleanKit(input: any): BrandKit {
  const out: BrandKit = { ...EMPTY_KIT, colors: [] };
  for (const [k, max] of Object.entries(TEXT_MAX)) {
    let v = String(input?.[k] ?? '')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      .trim()
      .slice(0, max);
    if (URL_KEYS.has(k) && v && !/^https?:\/\/[^\s"'<>]+$/i.test(v)) v = '';
    (out as any)[k] = v;
  }
  const colors = Array.isArray(input?.colors) ? input.colors : [];
  for (const c of colors.slice(0, 10)) {
    const hex = String(c?.hex ?? '').trim();
    if (!HEX.test(hex)) continue;
    out.colors.push({ name: String(c?.name ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 40), hex: hex.toLowerCase() });
  }
  return out;
}

export function brandKitOf(app: App, locId: string): BrandKit {
  const raw = (app.location(locId)?.settings as any)?.brand_kit;
  return raw ? { ...cleanKit(raw), updated_at: raw.updated_at } : { ...EMPTY_KIT, colors: [] };
}

export function saveBrandKit(app: App, locId: string, kit: BrandKit) {
  const loc = app.location(locId);
  if (!loc) return;
  const settings = { ...(loc.settings ?? {}), brand_kit: { ...kit, updated_at: new Date().toISOString() } };
  app.db.run('UPDATE locations SET settings = ? WHERE id = ?', JSON.stringify(settings), locId);
}

export const kitIsEmpty = (k: BrandKit) => !k.name && !k.voice && !k.colors.length && !k.heading_font && !k.body_font && !k.image_style && !k.description && !k.logo_url;

/** The kit as a prompt section for text work (assistant, website AI). Empty when nothing is filled in. */
export function brandKitText(k: BrandKit): string {
  if (kitIsEmpty(k)) return '';
  const colors = k.colors.map((c) => `${c.name ? `${c.name} ` : ''}${c.hex}`).join(', ');
  return [
    '# Brand kit of this sub-account (use it whenever you write or design something for the brand – unless the person asks otherwise)',
    k.name && `Brand name: ${k.name}`,
    k.tagline && `Tagline: ${k.tagline}`,
    k.description && `About: ${k.description}`,
    k.website && `Website: ${k.website}`,
    k.audience && `Audience: ${k.audience}`,
    k.voice && `Voice and tone: ${k.voice}`,
    k.words_use && `Words and phrases to use: ${k.words_use}`,
    k.words_avoid && `Never use: ${k.words_avoid}`,
    colors && `Brand colours: ${colors}`,
    (k.heading_font || k.body_font) && `Fonts: headings ${k.heading_font || '–'}, text ${k.body_font || '–'}`,
    k.logo_url && `Logo (image URL): ${k.logo_url}`,
    k.image_style && `Image style: ${k.image_style}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** A short addition to an image or video prompt: the brand's look, without names or text to render. */
export function brandImageHint(k: BrandKit): string {
  const colors = k.colors.map((c) => c.hex).join(', ');
  const parts = [k.image_style, colors && `colour palette ${colors}`].filter(Boolean);
  return parts.length ? `Brand style: ${parts.join('; ')}.` : '';
}
