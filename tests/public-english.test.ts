import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { PUBLIC_EN, publicEn } from '../server/i18n/public-en.js';

/** An English install (PGHL_CONTENT_LANGUAGE=en) shows its visitors English pages: booking, messages, public errors. */

let t: Awaited<ReturnType<typeof startTestApp>>;
let slug = '';
const before = process.env.PGHL_CONTENT_LANGUAGE;
beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  slug = (await t.api.post('/api/calendars', { name: 'Checkup', duration: 30 })).data.slug;
});
afterAll(async () => {
  if (before === undefined) delete process.env.PGHL_CONTENT_LANGUAGE;
  else process.env.PGHL_CONTENT_LANGUAGE = before;
  await t.close();
});
const page = async (path: string) => {
  const r = await t.api.raw(path);
  return { status: r.status, html: await r.text() };
};
/** Every inline script still parses after the texts were swapped. */
const scriptsParse = (html: string) => {
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="application\/(?:ld\+)?json")[^>]*>([\s\S]*?)<\/script>/g)) expect(() => new Function(m[1]), m[1].slice(0, 120)).not.toThrow();
};

describe('visitor pages of an English install', () => {
  it('keeps German pages German on a German install', async () => {
    delete process.env.PGHL_CONTENT_LANGUAGE;
    const r = await page(`/book/${slug}`);
    expect(r.status).toBe(200);
    expect(r.html).toContain('Lade freie Termine');
  });

  it('shows the booking page in English, with working scripts', async () => {
    process.env.PGHL_CONTENT_LANGUAGE = 'en';
    const r = await page(`/book/${slug}`);
    expect(r.status).toBe(200);
    expect(r.html).not.toContain('Lade freie Termine');
    expect(r.html).toContain('<html lang="en"');
    scriptsParse(r.html);
  });

  it('answers missing pages and public errors in English', async () => {
    process.env.PGHL_CONTENT_LANGUAGE = 'en';
    const r = await page('/p/does-not-exist');
    expect(r.status).toBe(404);
    expect(r.html).not.toMatch(/Nicht gefunden|gibt es nicht/);
    const api = await t.api.raw('/api/contacts/nope');
    expect((await api.json()).error).toBe('Not signed in');
  });

  it('swaps short words only as whole texts and never breaks quotes in scripts', () => {
    expect(Object.keys(PUBLIC_EN).length).toBeGreaterThan(500);
    for (const en of Object.values(PUBLIC_EN)) expect(en).not.toMatch(/[äöüß„]/);
    expect(publicEn('<script>var a = "Namensraum";</script>')).toBe('<script>var a = "Namensraum";</script>');
  });
});
