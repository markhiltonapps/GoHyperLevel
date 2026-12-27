import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { PUBLIC_EN, publicEn } from '../server/i18n/public-en.js';
import { defaultHelpdeskSettings, withHelpdeskDefaults } from '../server/services/helpdesk.js';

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

  it('translates a whole sentence even when a short phrase starts it (quote page signature line)', () => {
    const html = '<html lang="de"><label><span>Ich habe das Angebot gelesen und nehme es mit meiner elektronischen Unterschrift verbindlich an.</span></label><th>Einzelpreis</th><label>Unterschrift <span>x</span></label></html>';
    const out = publicEn(html);
    expect(out).toContain('<span>I have read the quote and accept it as binding with my electronic signature.</span>');
    expect(out).toContain('<th>Unit price</th>');
    expect(out).toContain('<label>Signature <span>');
    expect(out).not.toMatch(/gelesen|Einzelpreis|Unterschrift/);
  });

  it('swaps short words only as whole texts and never breaks quotes in scripts', () => {
    expect(Object.keys(PUBLIC_EN).length).toBeGreaterThan(500);
    for (const en of Object.values(PUBLIC_EN)) expect(en).not.toMatch(/[äöüß„]/);
    expect(publicEn('<script>var a = "Namensraum";</script>')).toBe('<script>var a = "Namensraum";</script>');
  });

  it('writes the help center heading, ticket confirmation and survey mail in English, also when saved earlier in German', () => {
    delete process.env.PGHL_CONTENT_LANGUAGE;
    const german = defaultHelpdeskSettings();
    expect(german.help_center.intro).toBe('Wie können wir helfen?');
    process.env.PGHL_CONTENT_LANGUAGE = 'en';
    const en = defaultHelpdeskSettings();
    expect(en.help_center.intro).toBe('How can we help?');
    expect(en.auto_reply.subject).toMatch(/^We received your request/);
    expect(en.csat.body).toContain('{{csat_link}}');
    // settings saved while the defaults were still German read as English; texts the user wrote stay as written
    const saved = withHelpdeskDefaults({ help_center: { enabled: true, intro: german.help_center.intro }, auto_reply: { enabled: true, subject: german.auto_reply.subject, body: 'Own text' }, csat: german.csat });
    expect(saved.help_center).toMatchObject({ enabled: true, intro: 'How can we help?' });
    expect(saved.auto_reply).toMatchObject({ enabled: true, subject: en.auto_reply.subject, body: 'Own text' });
    expect(saved.csat.subject).toBe(en.csat.subject);
    expect(publicEn('<h1>Wie können wir helfen?</h1>')).toBe('<h1>How can we help?</h1>');
  });
});
