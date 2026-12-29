import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { ERRORS_EN, errorText } from '../server/i18n/errors-en.js';
import { PERMISSIONS } from '../server/core/permissions.js';
import { translateErrors } from '../server/core/app.js';
import { DEFAULT_STAGE_EN, defaultStages, stagesInLang } from '../server/services/helpdesk.js';
import { activityEn } from '../server/i18n/activity-en.js';

/** Error answers ({ error: … }) follow the web app's language (header x-pghl-lang); every other client keeps German. */

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
});
afterAll(async () => {
  await t.close();
});

describe('error messages', () => {
  it('stay German by default and turn English with x-pghl-lang: en, field names included', async () => {
    const de = await t.api.get('/api/contacts/nope');
    expect(de.status).toBe(404);
    expect(de.data.error).toBe('Kontakt nicht gefunden');
    const en = await t.api.get('/api/contacts/nope', { 'x-pghl-lang': 'en' });
    expect(en.data.error).toBe('Contact not found');
    const missing = await t.api.post('/api/tags', {}, { 'x-pghl-lang': 'en' });
    expect(missing.status).toBe(400);
    expect(missing.data.error).not.toMatch(/fehlt|[äöüß]/);
  });

  it('a request without sign-in gets “Not signed in” in English', async () => {
    const r = await fetch(t.base + '/api/me', { headers: { 'x-pghl': '1', 'x-pghl-lang': 'en' } });
    expect(r.status).toBe(401);
    expect((await r.json()).error).toBe('Not signed in');
  });

  it('translates exact texts, templates and field names, and never mixes the two languages', () => {
    expect(errorText('Betreff fehlt')).toBe('Subject is missing');
    expect(errorText('„Telefon“ muss eine Zahl sein')).toBe('“Phone” must be a number');
    expect(errorText('Nicht angemeldet')).toBe('Not signed in');
    expect(errorText('Zu viele Anfragen')).toBe('Too many requests');
    expect(errorText('Tage: 1 bis 90')).toBe('Days: 1 to 90');
    // a value that stays German keeps the whole message German
    expect(errorText('Die Hausnummer der Firma fehlt')).toBe('Die Hausnummer der Firma fehlt');
    expect(errorText('Etwas völlig Unbekanntes')).toBe('Etwas völlig Unbekanntes');
    // a very long text is not matched against the patterns (their gaps backtrack)
    const long = `Kein Zugriff auf „${'a'.repeat(3000)}“`;
    expect(errorText(long)).toBe(long);
  });

  it('names every area of the access rights in English (a new area needs its line)', () => {
    const same = ['Dashboard', 'Opportunities', 'Social Planner'];
    for (const label of Object.values(PERMISSIONS)) {
      expect(label in ERRORS_EN || same.includes(label), `${label}: add it to server/i18n/errors-en.ts`).toBe(true);
      expect(errorText(`Kein Zugriff auf „${label}“`), label).toMatch(/^No access to “.+”$/);
    }
    expect(errorText('Kein Zugriff auf „Aufgaben & Projekte“')).toBe('No access to “Tasks & projects”');
  });

  it('the catalogue keeps placeholders and has no long dashes', () => {
    for (const [de, en] of Object.entries(ERRORS_EN)) {
      expect(en.match(/\{v\d\}/g)?.sort(), de).toEqual(de.match(/\{v\d\}/g)?.sort());
      expect(en, de).not.toMatch(/—/);
    }
  });
});

describe('labels the server builds itself', () => {
  it('turns *_label fields English by exact match and leaves every other field alone', () => {
    const label = (x: string) => ({ Entwurf: 'Draft', Gesendet: 'Sent' })[x] ?? x;
    const body = { quotes: [{ title: 'Entwurf', status_label: 'Entwurf' }, { status_label: 'Gesendet', note: 'Gesendet' }], kind_label: 'Etwas Eigenes' };
    const out = translateErrors(body, (x) => x, 0, label) as typeof body;
    expect(out.quotes[0]).toEqual({ title: 'Entwurf', status_label: 'Draft' });
    expect(out.quotes[1]).toEqual({ status_label: 'Sent', note: 'Gesendet' });
    expect(out.kind_label).toBe('Etwas Eigenes');
    expect(body.quotes[0].status_label).toBe('Entwurf'); // the original stays untouched
  });

  it('a quote reads "Draft" in English and "Entwurf" for everyone else', async () => {
    const pipes = await t.api.get('/api/pipelines');
    const p = pipes.data[0];
    const c = await t.api.post('/api/contacts', { first_name: 'Robin', last_name: 'Sample', email: 'robin@client.example' });
    const d = await t.api.post('/api/opportunities', { name: 'Website', pipeline_id: p.id, stage_id: p.stages[0].id, contact_id: c.data.id, value: 100 });
    const q = await t.api.post('/api/quotes', { deal_id: d.data.id, title: 'Proposal', items: [{ name: 'Design', qty: 1, price_cents: 10000 }] });
    expect(q.data.status_label).toBe('Entwurf');
    expect((await t.api.get(`/api/quotes/${q.data.id}`, { 'x-pghl-lang': 'en' })).data.status_label).toBe('Draft');
  });

  it('ticket stages start in the sub-account language and untouched German defaults read English', () => {
    expect(defaultStages('en').map((s) => s.name)).toEqual(['New', 'In progress', 'Waiting on customer', 'Solved', 'Closed']);
    expect(defaultStages().map((s) => s.name)[0]).toBe('Neu');
    const stored = { name: 'Support', stages: [...defaultStages(), { id: 'x', name: 'Eigene Stufe', kind: 'open' as const }] };
    expect(stagesInLang(stored, 'en').stages.map((s) => s.name)).toEqual([...Object.values(DEFAULT_STAGE_EN), 'Eigene Stufe']);
    expect(stagesInLang(stored, 'de')).toBe(stored);
  });

  it('field-change history lines read English', () => {
    expect(activityEn('E-Mail geändert · System')).toBe('Email changed · System');
    expect(activityEn('Telefon: +1 → +2 · Robin')).toBe('Phone: +1 → +2 · Robin');
    expect(activityEn('Nicht stören: aus → an · Workflow „Welcome“')).toBe('Do not disturb: off → on · Workflow "Welcome"');
    expect(activityEn('Deal „Website“ – Wert geändert · System')).toBe('Deal "Website" – Value changed · System');
  });
});

describe('time zone of a new sub-account', () => {
  it("takes the browser's zone, else New York for English and Berlin otherwise", async () => {
    const { requestTz } = await import('../server/core/time.js');
    expect(requestTz({ headers: { 'x-pghl-tz': 'America/Chicago' } }, 'en')).toBe('America/Chicago');
    expect(requestTz({ headers: { 'x-pghl-tz': 'Not/AZone' } }, 'en')).toBe('America/New_York');
    expect(requestTz(undefined, 'en')).toBe('America/New_York');
    expect(requestTz({ headers: {} }, 'de')).toBe('Europe/Berlin');
  });
});
