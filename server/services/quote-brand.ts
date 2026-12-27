import type { App } from '../core/app.js';
import { brandKitOf } from './brand-kit.js';

/**
 * The look of a sub-account's customer documents (quote page and quote PDF): its logo and up to three brand colours from the
 * brand kit, with a dark colour for the header band. Nothing set: a calm default (slate, teal, orange, amber), so every quote
 * looks finished even before a business fills in its brand kit.
 */

export interface QuoteBrand {
  name: string;
  /** Logo for a light background (brand kit, else the sub-account's logo). */
  logo: string;
  /** Logo meant for a dark background, when the brand kit has one. */
  logoDark: string;
  dark: string;
  a: string;
  b: string;
  c: string;
  phone: string;
  email: string;
  website: string;
  address: string;
}

const HEX = /^#[0-9a-f]{6}$/i;
const full = (h: string) => (/^#[0-9a-f]{3}$/i.test(h) ? `#${[...h.slice(1)].map((x) => x + x).join('')}` : h);

/** Relative luminance (WCAG) of a #rrggbb colour. */
export function luminance(hex: string): number {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}

/** White or near-black text, whichever reads better on `hex`. */
export const inkOn = (hex: string) => (luminance(hex) > 0.4 ? '#1a1a1a' : '#ffffff');

export const DEFAULT_COLORS = { dark: '#1f2937', a: '#0f766e', b: '#ea580c', c: '#eab308' };

export function quoteBrand(app: App, locId: string): QuoteBrand {
  const loc = app.location(locId);
  const kit = brandKitOf(app, locId);
  const hexes = kit.colors.map((c) => full(String(c.hex ?? '').trim())).filter((h) => HEX.test(h));
  const dark = hexes.find((h) => luminance(h) < 0.05) ?? DEFAULT_COLORS.dark;
  // The colours that work as accents: not the dark one, not a near-white background colour.
  const mids = hexes.filter((h) => h !== dark && luminance(h) >= 0.05 && luminance(h) <= 0.75);
  const own = full(String(loc?.settings?.branding?.color ?? ''));
  const a = mids[0] ?? (HEX.test(own) && luminance(own) <= 0.75 ? own : DEFAULT_COLORS.a);
  const b = mids[1] ?? DEFAULT_COLORS.b;
  const c = mids[2] ?? DEFAULT_COLORS.c;
  return {
    name: String(loc?.name ?? ''),
    logo: kit.logo_url || String(loc?.logo_url ?? ''),
    logoDark: kit.logo_dark_url || '',
    dark,
    a,
    b,
    c,
    phone: String(loc?.phone ?? ''),
    email: String(loc?.email ?? ''),
    website: String(kit.website || loc?.website || '').replace(/^https?:\/\//, '').replace(/\/$/, ''),
    address: String(loc?.address ?? ''),
  };
}

/** A brand colour dark enough for small text on white (contrast 4.5:1 or more): mixed toward black step by step. */
export function textTone(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '#1a1a1a';
  let [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  const hx = () => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  for (let i = 0; i < 20 && 1.05 / (luminance(hx()) + 0.05) < 4.5; i++) [r, g, b] = [r * 0.88, g * 0.88, b * 0.88];
  return hx();
}
