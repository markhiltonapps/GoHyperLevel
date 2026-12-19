import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { TEMPLATES, formSpec, templateIn } from '../server/services/site-templates.js';
import { FORM_PARTS_EN, contentLang, installContentLang, swapParts } from '../server/i18n/content-lang.js';

/** Texts a visitor sees in an English template: everything but ids, kinds, paths, colours and fonts. */
const SKIP = /^(id|type|slug|preset|kind|needs|legal|form|icon|thanks|collection_id|form_id|calendar_slug|product_id|url|href|src|image|cta_url|button_url|link|video_url|valign|stack|align|variant|style|colors|color|font|fonts|bg|background|radius|shadow|width|height|size|ratio|position|animation|target|layout)$/i;
function texts(v: unknown, key = '', out: string[] = []): string[] {
  if (typeof v === 'string') {
    if (!SKIP.test(key) && /[a-zäöüß]{3}/i.test(v) && !/^(https?:|#|page:|\/|preset:)/.test(v)) out.push(v);
  } else if (Array.isArray(v)) v.forEach((x) => texts(x, key, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) texts(x, k, out);
  return out;
}
/** Signs of German left in a text: umlauts, ß, or common German words. */
const GERMAN = /[äöüßÄÖÜ]|\b(und|oder|nicht|mit|für|jetzt|Ihre|Ihr|deine|dein|Sie|wir|ich|der|die|das|ist|zu|auf|bei)\b/;

describe('website templates in English', () => {
  it('has an English text for everything a visitor sees, in every template', () => {
    const left: string[] = [];
    for (const tpl of TEMPLATES) for (const s of texts(templateIn(tpl, 'en'))) if (GERMAN.test(s)) left.push(`${tpl.id}: ${s.slice(0, 80)}`);
    expect(left).toEqual([]);
  });

  it('keeps the paths pointing at each other and the legal pages at their paths', () => {
    for (const tpl of TEMPLATES) {
      const en = templateIn(tpl, 'en');
      const paths = new Set(en.pages.map((p) => p.slug));
      expect(paths.size, tpl.id).toBe(tpl.pages.length);
      for (const kind of en.legal) expect(paths.has(kind), `${tpl.id} keeps its ${kind} page`).toBe(true);
      if (en.thanks) expect(paths.has(en.thanks), `${tpl.id} thank-you page`).toBe(true);
      for (const [, to] of en.menu ?? []) if (!to.startsWith('#') && !to.startsWith('http')) expect(paths.has(to), `${tpl.id} menu → ${to}`).toBe(true);
      for (const ref of JSON.stringify(en.pages).match(/"page:[a-z0-9-]+"/g) ?? []) expect(paths.has(ref.slice(6, -1)), `${tpl.id} link ${ref}`).toBe(true);
      // ids, kinds and needs stay as they are
      expect([en.id, en.kind, en.needs, en.legal, en.form]).toEqual([tpl.id, tpl.kind, tpl.needs, tpl.legal, tpl.form]);
    }
    expect(templateIn(TEMPLATES[0], 'de')).toBe(TEMPLATES[0]);
    const coach = templateIn(TEMPLATES.find((x) => x.id === 'coach')!, 'en');
    expect(coach.pages.map((p) => p.slug)).toContain('contact');
    expect(coach.menu?.find(([, to]) => to === 'contact')?.[0]).toBe('Contact');
  });

  it('builds the form in English', () => {
    const f = formSpec('contact', 'Acme', 'en');
    expect(f.name).toBe('Acme – Contact');
    expect(f.fields.map((x) => x.label)).toEqual(['First name', 'Last name', 'Email', 'Phone', 'Your message', 'I agree to the processing of my data as described in the privacy policy.']);
    expect(f.settings).toEqual({ submit_text: 'Send message', thank_you: 'Thank you! We will get back to you shortly.' });
    expect(formSpec('optin', 'Acme').settings.submit_text).toBe('Jetzt kostenlos sichern');
    for (const kind of ['optin', 'registration', 'application', 'contact'] as const) {
      const spec = formSpec(kind, 'Acme', 'en');
      for (const s of [spec.name, ...spec.fields.map((x) => x.label), ...Object.values(spec.settings)]) expect(s).not.toMatch(GERMAN);
    }
  });

  it('reads the installation default from PGHL_CONTENT_LANGUAGE', () => {
    expect(installContentLang({ PGHL_CONTENT_LANGUAGE: 'en-US' })).toBe('en');
    expect(installContentLang({ PGHL_CONTENT_LANGUAGE: 'de' })).toBe('de');
    expect(installContentLang({})).toBeNull();
  });
});

describe('building a site from a template in the content language', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => {
    t = await startTestApp();
    await t.setup();
  });
  afterAll(() => t.close());
  /** PATCH /api/location for another sub-account (the helper's patch goes to the current one). */
  const setLang = async (loc: string, lang: string) => {
    const home = t.api.location;
    t.api.setLocation(loc);
    await t.api.patch('/api/location', { settings: { content_language: lang } });
    t.api.setLocation(home);
  };

  it('builds English pages, menus, form and page language for an English sub-account', async () => {
    const loc = (await t.api.post('/api/locations', { name: 'Acme Coaching' })).data.id;
    const h = { 'x-location-id': loc };
    await setLang(loc, 'en');
    expect(contentLang(t.app, loc)).toBe('en');
    const r = await t.api.post('/api/site-templates/coach/apply', {}, h);
    expect(r.status).toBe(200);
    expect(r.data.pages.map((p: any) => p.name)).toEqual(expect.arrayContaining(['Home', 'Contact', 'Legal notice', 'Privacy policy']));
    expect(r.data.pages.map((p: any) => p.slug)).toEqual(expect.arrayContaining(['home', 'contact', 'impressum', 'datenschutz']));
    expect(r.data.settings.languages.default).toBe('en');
    expect(r.data.settings.menus.main.map((m: any) => m.label)).toContain('Contact');
    expect(r.data.legal.applied).toBe(false);
    expect(r.data.notes.join(' ')).toMatch(/Platzhalter/);
    const form = (await t.api.get(`/api/forms/${r.data.wiring.form_id}`, h)).data;
    expect(form.fields.map((f: any) => f.label)).toContain('First name');
    // the page a visitor sees: English throughout, also the header, footer and form labels the code adds
    for (const slug of ['', 'contact']) {
      const page = await t.api.raw(new URL(r.data.url).pathname + (slug ? `/${slug}` : ''));
      const body = await page.text();
      expect(page.status, slug).toBe(200);
      expect(body).toContain('<html lang="en"');
      const visible = body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ');
      expect(visible, slug).not.toMatch(/[äöüß]|\b(Zum Inhalt|Absenden|Weiter|Impressum|Datenschutz|Kontakt|Jetzt|Ihre|deine)\b/);
    }
  });

  it('follows the English web app when the sub-account has no setting, and keeps German otherwise', async () => {
    const loc = (await t.api.post('/api/locations', { name: 'Neutral' })).data.id;
    const en = await t.api.post('/api/site-templates/restaurant/apply', { name: 'Diner' }, { 'x-location-id': loc, 'x-pghl-lang': 'en' });
    expect(en.data.pages.map((p: any) => p.name)).toContain('Menu');
    const de = await t.api.post('/api/site-templates/restaurant/apply', { name: 'Gasthaus' }, { 'x-location-id': loc });
    expect(de.data.pages.map((p: any) => p.name)).toContain('Speisekarte');
    await setLang(loc, 'de');
    const set = await t.api.post('/api/site-templates/restaurant/apply', { name: 'Gasthaus 2' }, { 'x-location-id': loc, 'x-pghl-lang': 'en' });
    expect(set.data.pages.map((p: any) => p.name)).toContain('Speisekarte');
  });

  it('opens the chat window in English: default title, greeting, labels and language', async () => {
    const loc = (await t.api.post('/api/locations', { name: 'Chat Co' })).data.id;
    const home = t.api.location;
    t.api.setLocation(loc);
    await t.api.patch('/api/location', { settings: { content_language: 'en', chat: { enabled: true, title: 'Fragen? Schreib uns!' } } });
    t.api.setLocation(home);
    const widget = await (await t.api.raw(`/chat/${loc}/widget.js`)).text();
    expect(widget).toContain('"Open chat"');
    expect(widget).not.toContain('Chat öffnen');
    const frame = await (await t.api.raw(`/chat/${loc}/frame`)).text();
    expect(frame).toContain('<html lang="en"');
    expect(frame).toContain('Questions? Message us!');
    expect(frame).toContain('Hi 👋 How can we help?');
    // a title the owner wrote stays as written
    t.api.setLocation(loc);
    await t.api.patch('/api/location', { settings: { chat: { enabled: true, title: 'Talk to Acme' } } });
    t.api.setLocation(home);
    expect(await (await t.api.raw(`/chat/${loc}/frame`)).text()).toContain('Talk to Acme');
  });

  it('previews the English template, also when asked for a German page path', async () => {
    const loc = (await t.api.post('/api/locations', { name: 'Preview Co' })).data.id;
    await setLang(loc, 'en');
    const r = await t.api.get('/api/site-templates/coach/preview?page=kontakt', { 'x-location-id': loc });
    expect(r.status).toBe(200);
    const body = String(r.data);
    expect(body).toContain('<html lang="en"');
    expect(body).toContain('Your Company');
  });
});

describe('English form scripts', () => {
  it('swaps the messages in the source and in the minified build alike', () => {
    const src = "e('Bitte ausfüllen.');x=\"Bitte ausfüllen.\";n=\"Mindestens \"+3;b=['Weiter',\"Absenden\"]";
    expect(swapParts(src, FORM_PARTS_EN)).toBe("e('Please fill this in.');x=\"Please fill this in.\";n=\"At least \"+3;b=['Next',\"Submit\"]");
  });
});
