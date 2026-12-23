import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { activityEn } from '../server/i18n/activity-en.js';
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
