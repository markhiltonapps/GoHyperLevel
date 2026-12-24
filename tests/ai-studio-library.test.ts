import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { stubChat } from '../server/services/ai-studio.js';
import { LIBRARY } from '../server/services/ai-studio-library.js';
import { detailsText } from '../server/modules/ai-studio-leads.js';

/**
 * App Builder library (docs/ai-studio.md#library): twelve ready-made apps in the reader's language, created as working projects,
 * and their leads – a published app's POST to its own `lead` address becomes a contact and a submission of the app's own form;
 * the editor preview checks but never saves; honeypot, rate limit, CORS and an unknown address behave.
 */

let t: Awaited<ReturnType<typeof startTestApp>>;
const ES = { 'x-pghl-lang': 'es' };
const EN = { 'x-pghl-lang': 'en' };
beforeAll(async () => {
  process.env.PGHL_APP_LEADS_PER_MINUTE = '4';
  t = await startTestApp();
  await t.setup();
  t.app.services.aiStudioChat = stubChat;
  (t.app.config as { behindProxy: boolean }).behindProxy = true; // the test visitors' addresses come from x-forwarded-for
}, 60_000);
afterAll(async () => {
  delete process.env.PGHL_APP_LEADS_PER_MINUTE;
  await t?.close();
});

/** A public POST from the sandboxed page: text/plain, no cookie, no CSRF header. */
const visitor = (path: string, body: unknown, ip = '203.0.113.7') =>
  t.api.raw(path, { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8', 'x-forwarded-for': ip }, body: JSON.stringify(body) });

describe('the library', () => {
  it('has twelve apps, each with index.html, lead.js and a CONFIG block, without German in English or Spanish', () => {
    expect(LIBRARY).toHaveLength(12);
    expect(new Set(LIBRARY.map((x) => x.id)).size).toBe(12);
    for (const item of LIBRARY) {
      for (const lang of ['en', 'es'] as const) {
        const f = item.files(lang);
        expect(Object.keys(f).sort(), item.id).toEqual(['app.js', 'base.css', 'index.html', 'lead.js', 'style.css']);
        expect(f['index.html']).toContain(`lang="${lang}"`);
        expect(f['index.html']).toContain('<script src="lead.js" defer></script>');
        expect(f['app.js'], item.id).toMatch(/^\/\/ .*\nconst CONFIG = \{/);
        expect(() => new Function(f['app.js']), `${item.id} app.js parses`).not.toThrow();
        expect(() => new Function(f['lead.js']), `${item.id} lead.js parses`).not.toThrow();
        const all = Object.values(f).join('\n');
        expect(all, `${item.id}/${lang}`).not.toMatch(/\b(Bitte|Danke|Angebot|Anfrage|Absenden|Senden|Jetzt|Ihre?|Deine?)\b/);
        expect(all).not.toMatch(/https?:\/\/(?!www\.google\.com\/maps\/search)[\w-]/); // no third-party servers
      }
    }
  });

  it("lists the apps in the reader's language", async () => {
    const en = await t.api.get('/api/ai-studio/library', EN);
    expect(en.status).toBe(200);
    expect(en.data).toHaveLength(12);
    expect(en.data[0]).toEqual({ id: 'quote-calculator', icon: 'calculator', category: 'calculator', title: 'Project quote calculator', description: expect.stringContaining('price range') });
    const es = await t.api.get('/api/ai-studio/library', ES);
    expect(es.data[0].title).toBe('Calculadora de presupuesto');
  });

  it('creates a working project from a template (built, HTML, Spanish text), refuses unknown templates', async () => {
    const r = await t.api.post('/api/ai-studio/projects', { name: 'Ruleta', template: 'coupon-wheel' }, ES);
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data).toMatchObject({ stack: 'html', template: 'coupon-wheel', lang: 'es', build_status: 'ok', lead_form_id: '' });
    const d = (await t.api.get(`/api/ai-studio/projects/${r.data.id}`)).data;
    expect(d.files.map((f: any) => f.path).sort()).toEqual(['app.js', 'base.css', 'index.html', 'lead.js', 'style.css']);
    expect(d.lead_form).toBeNull();
    const page = await (await t.api.raw(d.preview_url)).text();
    expect(page).toContain('¡Gira y gana un descuento!');
    expect((await t.api.post('/api/ai-studio/projects', { name: 'X', template: 'nope' })).status).toBe(400);
  });

  it("gives blank projects lead.js in the reader's language", async () => {
    const r = await t.api.post('/api/ai-studio/projects', { name: 'Blank', stack: 'html' }, EN);
    const d = (await t.api.get(`/api/ai-studio/projects/${r.data.id}`)).data;
    expect(d.files.map((f: any) => f.path)).toContain('lead.js');
    const html = (await t.api.get(`/api/ai-studio/projects/${r.data.id}/file?path=index.html`)).data.content;
    expect(html).toContain('Describe in the chat');
    expect(html).toContain('lead.js');
  });
});

describe('leads from apps', () => {
  let pid = '';
  let preview = '';
  const slug = 'quote-lead-test';
  beforeAll(async () => {
    pid = (await t.api.post('/api/ai-studio/projects', { name: 'Roof quote', template: 'quote-calculator' }, EN)).data.id;
    preview = (await t.api.get(`/api/ai-studio/projects/${pid}`)).data.preview_url;
    expect((await t.api.post(`/api/ai-studio/projects/${pid}/publish`, { slug })).status).toBe(200);
  });

  it('the preview checks a lead but saves nothing', async () => {
    const ok = await visitor(`${preview}lead`, { name: 'Dana Ruiz', email: 'dana@example.com' }, '198.51.100.1');
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe('*');
    expect(await ok.json()).toEqual({ ok: true, preview: true });
    const bad = await visitor(`${preview}lead`, { name: 'No contact' }, '198.51.100.1');
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/email or phone/);
    expect((await visitor(`/studio-preview/${pid}.9999999999.forged/lead`, { email: 'a@b.co' })).status).toBe(404);
    expect(t.app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM contacts WHERE email = 'dana@example.com'")!.n).toBe(0);
    expect(t.app.db.get<any>('SELECT lead_form_id FROM studio_projects WHERE id = ?', pid).lead_form_id).toBe('');
  });

  it("a published app's lead becomes a contact and a submission of the app's own form", async () => {
    const r = await visitor(`/apps/${slug}/lead`, { name: 'Marcus Lee', email: 'Marcus@Example.com', phone: '+1 512 555 0199', message: 'Need it before spring', details: { Service: 'Roof replacement', Estimate: '$12,400 – $16,800' }, extra: 'ignored' });
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(await r.json()).toMatchObject({ ok: true, id: expect.any(String) });
    const p = t.app.db.get<any>('SELECT * FROM studio_projects WHERE id = ?', pid);
    const form = t.app.db.get<any>('SELECT * FROM forms WHERE id = ?', p.lead_form_id);
    expect(form).toMatchObject({ name: 'App: Roof quote', location_id: t.api.location });
    expect(JSON.parse(form.fields).map((f: any) => [f.name, f.label])).toEqual([
      ['name', 'Name'],
      ['email', 'Email'],
      ['phone', 'Phone'],
      ['message', 'Message'],
      ['details', 'Details from the app'],
    ]);
    expect(JSON.parse(form.settings)).toMatchObject({ tags: ['app-roof-quote'], notify_team: true });
    const contact = t.app.db.get<any>("SELECT * FROM contacts WHERE email = 'marcus@example.com' AND location_id = ?", t.api.location);
    expect(contact).toBeTruthy();
    expect(contact.first_name).toBe('Marcus');
    const sub = t.app.db.get<any>('SELECT * FROM form_submissions WHERE form_id = ?', form.id);
    expect(sub.contact_id).toBe(contact.id);
    const data = JSON.stringify(JSON.parse(sub.data));
    expect(data).toContain('Service: Roof replacement\\nEstimate: $12,400 – $16,800');
    expect(data).not.toContain('ignored');
    const d = (await t.api.get(`/api/ai-studio/projects/${pid}`)).data;
    expect(d.lead_form).toEqual({ id: form.id, name: 'App: Roof quote', submissions: 1 });
  });

  it('a second lead reuses the form; a deleted form is created again', async () => {
    const before = t.app.db.get<any>('SELECT lead_form_id FROM studio_projects WHERE id = ?', pid).lead_form_id;
    expect((await visitor(`/apps/${slug}/lead`, { phone: '+1 512 555 0142' }, '203.0.113.8')).status).toBe(200);
    expect(t.app.db.get<any>('SELECT lead_form_id FROM studio_projects WHERE id = ?', pid).lead_form_id).toBe(before);
    expect((await t.api.get(`/api/ai-studio/projects/${pid}`)).data.lead_form.submissions).toBe(2);
    t.app.db.run('DELETE FROM forms WHERE id = ?', before);
    expect((await visitor(`/apps/${slug}/lead`, { email: 'priya@example.com' }, '203.0.113.9')).status).toBe(200);
    expect(t.app.db.get<any>('SELECT lead_form_id FROM studio_projects WHERE id = ?', pid).lead_form_id).not.toBe(before);
  });

  it('refuses leads without contact details or with bad ones, ignores bots, 404s unknown apps', async () => {
    const ip = '203.0.113.20';
    const none = await visitor(`/apps/${slug}/lead`, { name: 'Only a name' }, ip);
    expect(none.status).toBe(400);
    expect(none.headers.get('access-control-allow-origin')).toBe('*');
    expect((await visitor(`/apps/${slug}/lead`, { email: 'not-an-email' }, ip)).status).toBe(400);
    const subs = () => t.app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM form_submissions')!.n;
    const n = subs();
    const bot = await visitor(`/apps/${slug}/lead`, { email: 'bot@example.com', _hp: 'filled' }, '203.0.113.21');
    expect(bot.status).toBe(200);
    expect(subs()).toBe(n);
    expect((await visitor('/apps/no-such-app/lead', { email: 'a@b.co' }, '203.0.113.22')).status).toBe(404);
  });

  it('rate-limits one address', async () => {
    const ip = '203.0.113.30';
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await visitor(`/apps/${slug}/lead`, { email: `r${i}@example.com` }, ip)).status);
    expect(codes.slice(0, 4)).toEqual([200, 200, 200, 200]);
    expect(codes.slice(4)).toEqual([429, 429]);
  });

  it('serves the published app with a CSP that allows its own lead address', async () => {
    const page = await t.api.raw(`/apps/${slug}/`);
    expect(page.headers.get('content-security-policy')).toContain("connect-src 'self' https:");
  });
});

describe('details (pure)', () => {
  it('turns an object into lines and caps it', () => {
    expect(detailsText({ a: 1, b: ['x', 'y'], c: { nested: true } })).toBe('a: 1\nb: x, y\nc: ');
    expect(detailsText('plain')).toBe('plain');
    expect(detailsText(Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, 'v']))).split('\n')).toHaveLength(40);
    expect(detailsText('x'.repeat(20000))).toHaveLength(8000);
  });
});
