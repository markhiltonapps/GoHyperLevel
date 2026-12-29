import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { activityEn, sourceEn } from '../server/i18n/activity-en.js';
import { logActivity } from '../server/services/contacts.js';

/** Calls on a contact's timeline read in English on an English install (docs/telephony.md#call-log-on-the-contact). */

let t: Awaited<ReturnType<typeof startTestApp>>;
const before = process.env.PGHL_CONTENT_LANGUAGE;
beforeAll(async () => {
  process.env.PGHL_CONTENT_LANGUAGE = 'en';
  t = await startTestApp();
  await t.setup();
});
afterAll(async () => {
  if (before === undefined) delete process.env.PGHL_CONTENT_LANGUAGE;
  else process.env.PGHL_CONTENT_LANGUAGE = before;
  await t.close();
});

describe('call entries on the contact timeline', () => {
  it('translates the call entries and leaves other text alone', () => {
    expect(activityEn('Anruf aus dem Browser von Mark Hilton (mit Aufzeichnung)')).toBe('Browser call by Mark Hilton (recorded)');
    expect(activityEn('Anruf gestartet von Chef')).toBe('Call started by Chef');
    expect(activityEn('Anruf gestartet')).toBe('Call started');
    expect(activityEn('Ausgehender Anruf (03:12)')).toBe('Outgoing call (03:12)');
    expect(activityEn('Gesprächsauswertung: Pricing – They want a quote.\n\nNächster Schritt: Send the quote')).toBe('Call summary: Pricing – They want a quote.\n\nNext step: Send the quote');
    expect(activityEn('Verpasster Anruf (außerhalb der Geschäftszeiten)')).toBe('Missed call (outside business hours)');
    expect(activityEn('Form submitted: Contact us')).toBe('Form submitted: Contact us');
    // The call's own entry in the contact's messages
    expect(activityEn('Anruf an Mark Hilton · aufgezeichnet')).toBe('Call to Mark Hilton · recorded');
    expect(activityEn('Zusammenfassung: The caller wants a quote.')).toBe('Summary: The caller wants a quote.');
    expect(activityEn('Anruf von unbekannter Nummer: keine Antwort')).toBe('Call from unknown number: no answer');
    expect(activityEn('Anruf an Robin fehlgeschlagen')).toBe('Call to Robin failed');
    expect(activityEn('Eingehender Anruf')).toBe('Incoming call');
  });

  it('shows them in English on the contact and in the activity feed', async () => {
    const c = (await t.api.post('/api/contacts', { first_name: 'Dana', phone: '+15551234567' })).data;
    const loc = c.location_id;
    logActivity(t.app, loc, c.id, 'call.started', 'Anruf aus dem Browser von Chef (mit Aufzeichnung)');
    logActivity(t.app, loc, c.id, 'call.completed', 'Ausgehender Anruf (04:05)');
    logActivity(t.app, loc, c.id, 'call.summary', 'Gesprächsauswertung: Renewal – Dana renews for a year.\n\nNächster Schritt: Send the contract');
    const got = (await t.api.get(`/api/contacts/${c.id}`)).data.activities.map((a: any) => a.summary);
    expect(got).toEqual(expect.arrayContaining(['Browser call by Chef (recorded)', 'Outgoing call (04:05)', 'Call summary: Renewal – Dana renews for a year.\n\nNext step: Send the contract']));
    const feed = (await t.api.get('/api/activities?limit=20')).data.map((a: any) => a.summary);
    expect(feed).toContain('Outgoing call (04:05)');
  });
});

describe('other timeline entries and the contact source', () => {
  it('translates what the server writes, values included, and leaves unknown text alone', () => {
    expect(activityEn('E-Mails importiert')).toBe('Emails imported');
    expect(activityEn('Kontakt angelegt (Postfach Sales)')).toBe('Contact created (Mailbox Sales)');
    expect(activityEn('Kontakt angelegt (manuell)')).toBe('Contact created (manual)');
    expect(activityEn('Tag „VIP“ hinzugefügt')).toBe('Tag “VIP” added');
    expect(activityEn('E-Mail gesendet: Your quote')).toBe('Email sent: Your quote');
    expect(activityEn('SMS gesendet')).toBe('SMS sent');
    expect(activityEn('Termin gebucht: Consultation')).toBe('Appointment booked: Consultation');
    expect(activityEn('Ticket #12 gelöst')).toBe('Ticket #12 resolved');
    expect(activityEn('Abo über die Abo-Verwaltung gekündigt (zum Laufzeitende)')).toBe('Subscription cancelled in the subscription portal (at the end of the term)');
    // a German name inside keeps the whole line as written rather than half-translating it
    expect(activityEn('Tag „Für später“ hinzugefügt')).toBe('Tag „Für später“ hinzugefügt');
    expect(activityEn('Called back, all good')).toBe('Called back, all good');
    expect(sourceEn('Postfach Sales')).toBe('Mailbox Sales');
    expect(sourceEn('Kalender: Beratung')).toBe('Calendar: Beratung');
    expect(sourceEn('Website')).toBe('Website');
  });

  it('shows them in English on the contact and in the contact list', async () => {
    const c = (await t.api.post('/api/contacts', { first_name: 'Lee', email: 'lee@example.com', source: 'Postfach Sales' })).data;
    logActivity(t.app, c.location_id, c.id, 'email.imported', 'E-Mails importiert');
    const one = (await t.api.get(`/api/contacts/${c.id}`)).data;
    expect(one.source).toBe('Mailbox Sales');
    expect(one.activities.map((a: any) => a.summary)).toContain('Emails imported');
    const list = (await t.api.get('/api/contacts?q=lee@example.com')).data.contacts;
    expect(list.find((x: any) => x.id === c.id)?.source).toBe('Mailbox Sales');
  });
});
