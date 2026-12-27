import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { twilioSignature } from '../server/services/twilio.js';
import { deliverEmail, deliverSms } from '../server/services/messaging.js';
import { addMonth, agencySender } from '../server/modules/carrier.js';

/** The agency's own Twilio account (fake): every client's number lives here. */
const SID = `AC${'0'.repeat(31)}7`;
const TOKEN = 'a'.repeat(32);
const RESEND_KEY = 're_test_agency_1234';

const twilio: { path: string; method: string; body: URLSearchParams }[] = [];
let pn = 0;
const fakeTwilio = (async (input: any, init: any = {}) => {
  const url = String(input);
  const body = new URLSearchParams(init.body ?? '');
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  const auth = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])).authorization;
  if (auth !== `Basic ${Buffer.from(`${SID}:${TOKEN}`).toString('base64')}`) return json({ message: 'Authenticate' }, 401);
  const path = url.replace(`https://api.twilio.com/2010-04-01/Accounts/${SID}`, '');
  twilio.push({ path, method: init.method ?? 'GET', body });
  if (path === '.json') return json({ friendly_name: 'Agency main', type: 'Full' });
  if (path === '/IncomingPhoneNumbers.json' && init.method === 'POST') return json({ sid: `PN${String(++pn).padStart(32, '0')}`, phone_number: body.get('PhoneNumber') }, 201);
  if (/^\/IncomingPhoneNumbers\/PN\d{32}\.json$/.test(path) && init.method === 'DELETE') return new Response(null, { status: 204 });
  if (path.startsWith('/IncomingPhoneNumbers.json')) return json({ incoming_phone_numbers: [{ sid: `PN${'9'.repeat(32)}`, phone_number: '+15550000999', friendly_name: 'Another client' }] });
  if (path === '/Messages.json') return json({ sid: `SM${'1'.repeat(32)}` }, 201);
  return json({ message: `unknown ${path}` }, 404);
}) as unknown as typeof fetch;

const resend: any[] = [];
const fakeResend = (async (input: any, init: any = {}) => {
  const url = String(input);
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  if (url === 'https://api.resend.com/domains')
    return String(init.headers?.authorization).includes('re_sendonly')
      ? json({ statusCode: 401, name: 'restricted_api_key', message: 'This API key is restricted to only send emails' }, 401)
      : json({ data: [{ name: 'mail.agency.test', status: 'verified' }] });
  if (url === 'https://api.resend.com/emails') {
    resend.push({ auth: init.headers?.authorization, ...JSON.parse(String(init.body)) });
    return json({ id: `em_${resend.length}` });
  }
  return json({ message: 'unknown' }, 404);
}) as unknown as typeof fetch;

let t: Awaited<ReturnType<typeof startTestApp>>;
let home = '';
let client = '';

const asClient = <T>(fn: () => Promise<T>) => {
  t.api.setLocation(client);
  return fn().finally(() => t.api.setLocation(home));
};
const balance = () => t.app.db.get<{ balance_micros: number }>('SELECT balance_micros FROM saas_wallets WHERE location_id = ?', client)?.balance_micros ?? 0;
const numberRow = (n: string) => t.app.db.get('SELECT * FROM phone_numbers WHERE location_id = ? AND number = ?', client, n)!;

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  home = t.api.location;
  t.app.services.twilioFetch = fakeTwilio;
  t.app.services.carrierFetch = fakeResend;
  await t.api.put('/api/saas/settings', { unit_cost: { numbers: 115 } });
  const plan = (await t.api.post('/api/saas/plans', { name: 'Starter', price_month: 97, features: ['dashboard', 'conversations', 'contacts', 'calls'], limits: { numbers: 1 }, prices: { numbers: 199 } })).data;
  client = (await t.api.post('/api/locations', { name: 'Smile Dental' })).data.id;
  await t.api.put(`/api/saas/locations/${client}`, { plan_id: plan.id });
});
afterAll(async () => {
  await t.close();
});

describe('agency phone and e-mail accounts', () => {
  it('keeps the logins sealed, checks them, and only switches on when complete', async () => {
    expect((await t.api.put('/api/agency/carrier', { phone_on: true })).status).toBe(400);
    expect((await t.api.put('/api/agency/carrier', { twilio_sid: 'nope' })).status).toBe(400);
    const r = await t.api.put('/api/agency/carrier', { twilio_sid: SID, twilio_token: TOKEN, resend_key: RESEND_KEY, email_domain: 'Mail.Agency.test', phone_on: true, email_on: true });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data).toMatchObject({ twilio_sid: SID, twilio_token_set: true, resend_key_set: true, email_domain: 'mail.agency.test', phone_on: true, email_on: true });
    expect(JSON.stringify(r.data)).not.toContain(TOKEN);
    const stored = t.app.db.get<{ value: string }>("SELECT value FROM agency_settings WHERE key = 'carrier'")!.value;
    expect(stored).not.toContain(TOKEN);
    expect(stored).not.toContain(RESEND_KEY);
    const test = (await t.api.post('/api/agency/carrier/test', {})).data;
    expect(test).toMatchObject({ twilio_ok: true, resend_ok: true });
    // a key with "Sending access" only may not list domains – it still counts as working
    await t.api.put('/api/agency/carrier', { resend_key: 're_sendonly_1234567890' });
    const restricted = (await t.api.post('/api/agency/carrier/test', {})).data;
    expect(restricted).toMatchObject({ resend_ok: true });
    expect(restricted.resend).toMatch(/nur Senden/);
    await t.api.put('/api/agency/carrier', { resend_key: RESEND_KEY });
  });

  it('a client without its own Twilio login runs on the agency account – without seeing it or other clients’ numbers', async () => {
    const s = (await asClient(() => t.api.get('/api/telephony/settings'))).data;
    expect(s.managed).toBe(true);
    expect(JSON.stringify(s)).not.toContain(SID);
    expect((await asClient(() => t.api.get('/api/telephony/numbers'))).data).toEqual([]);
    expect((await asClient(() => t.api.post(`/api/telephony/numbers/PN${'9'.repeat(32)}/connect`, {}))).status).toBe(400);
    const reg = (await asClient(() => t.api.get('/api/telephony/registry'))).data;
    expect(reg.offer).toMatchObject({ managed: true, price_cents: 0, included: 1, used: 0, pay: 'balance', blocked: '' });
    // The agency account's addresses and bundles (its own, other clients') are never listed for a client.
    const before = twilio.length;
    const regu = (await asClient(() => t.api.get('/api/telephony/regulatory?country=US&type=local'))).data;
    expect(regu).toMatchObject({ managed: true, addresses: [], bundles: [], ready: true });
    expect(twilio.slice(before).some((x) => x.path.startsWith('/Addresses'))).toBe(false);
  });

  it('the included number is free; the next one costs the plan price every month from the balance', async () => {
    const first = await asClient(() => t.api.post('/api/telephony/numbers/buy', { phone_number: '+15125550101', confirm: true, type: 'local', address_sid: `AD${'7'.repeat(32)}` }));
    expect(first.status, JSON.stringify(first.data)).toBe(200);
    expect(first.data).toMatchObject({ agency: true, monthly_cents: 0 });
    const buy = twilio.find((x) => x.path === '/IncomingPhoneNumbers.json' && x.method === 'POST')!;
    expect(buy.body.get('AddressSid')).toBeNull();
    expect(buy.body.get('SmsUrl')).toBe(`http://localhost/hooks/twilio/sms-in/${client}`);
    // Texts now go out over the agency account.
    expect(t.app.location(client)!.settings.sms.provider).toBe('agency');

    // The second number is extra: with an empty balance it can't be bought.
    const offer = (await asClient(() => t.api.get('/api/telephony/registry'))).data.offer;
    expect(offer).toMatchObject({ price_cents: 199, used: 1, pay: 'balance', blocked: 'balance' });
    const refused = await asClient(() => t.api.post('/api/telephony/numbers/buy', { phone_number: '+15125550102', confirm: true }));
    expect(refused.status).toBe(402);
    expect(refused.data.error).toContain('1.99');

    await t.api.post(`/api/saas/locations/${client}/wallet/gift`, { amount_cents: 250, note: 'Start' });
    const second = await asClient(() => t.api.post('/api/telephony/numbers/buy', { phone_number: '+15125550102', confirm: true }));
    expect(second.status, JSON.stringify(second.data)).toBe(200);
    expect(second.data).toMatchObject({ agency: true, monthly_cents: 199, charge_error: '' });
    expect(balance()).toBe(51 * 10_000);
    const paidUntil = numberRow('+15125550102').paid_until;
    expect(new Date(paidUntil).getTime() - Date.now()).toBeGreaterThan(27 * 864e5);
  });

  it('charges again when the month is over, retries a failed charge, and stops once the number is released', async () => {
    const n = numberRow('+15125550102');
    t.app.db.run('UPDATE phone_numbers SET paid_until = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), n.id);
    // 0.51 left: not enough for 1.99.
    expect(await t.app.services.carrierChargeDue()).toBe(0);
    expect(numberRow('+15125550102').charge_error).toBe('Guthaben aufgebraucht');
    await t.api.post(`/api/saas/locations/${client}/wallet/gift`, { amount_cents: 500 });
    // Not retried at once …
    expect(await t.app.services.carrierChargeDue()).toBe(0);
    // … but after six hours.
    expect(await t.app.services.carrierChargeDue(new Date(Date.now() + 7 * 3600_000))).toBe(1);
    expect(balance()).toBe((51 + 500 - 199) * 10_000);
    expect(numberRow('+15125550102')).toMatchObject({ charge_error: '' });
    // The included number never costs anything.
    t.app.db.run('UPDATE phone_numbers SET paid_until = ? WHERE number = ?', new Date(Date.now() - 1000).toISOString(), '+15125550101');
    await t.app.services.carrierChargeDue();
    expect(balance()).toBe(352 * 10_000);

    const rel = await asClient(() => t.api.post(`/api/telephony/numbers/${n.id}/release`, { confirm: true }));
    expect(rel.status).toBe(200);
    expect(numberRow('+15125550102')).toMatchObject({ status: 'released', paid_until: null });
  });

  it('texts out from the client’s own number, and texts in land in its inbox only for its numbers', async () => {
    const r = await deliverSms(t.app.location(client)!, '+15125559999', 'Your appointment is tomorrow');
    expect(r.status).toBe('sent');
    const sent = twilio.filter((x) => x.path === '/Messages.json').pop()!;
    expect(sent.body.get('From')).toBe('+15125550101');

    const post = async (params: Record<string, string>, token = TOKEN) => {
      const path = `/hooks/twilio/sms-in/${client}`;
      return t.api.raw(path, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': twilioSignature(token, `http://localhost${path}`, params) },
        body: new URLSearchParams(params).toString(),
      });
    };
    expect((await post({ From: '+15125558888', To: '+15125550101', Body: 'hi', MessageSid: 'SM1' }, 'b'.repeat(32))).status).toBe(403);
    expect((await post({ From: '+15125558888', To: '+15125550101', Body: 'Can I move my cleaning?', MessageSid: 'SM2' })).status).toBe(200);
    // A number of another client (or a released one) is ignored.
    expect((await post({ From: '+15125558888', To: '+15125550102', Body: 'not yours', MessageSid: 'SM3' })).status).toBe(200);
    const msgs = t.app.db.all<{ body: string }>(`SELECT body FROM messages WHERE location_id = ? AND channel = 'sms' AND direction = 'in'`, client).map((m) => m.body);
    expect(msgs).toContain('Can I move my cleaning?');
    expect(msgs).not.toContain('not yours');
  });

  it('e-mails from a client without a sender go out on the agency domain, replies to the client', async () => {
    const loc = t.app.location(client)!;
    t.app.db.run('UPDATE locations SET settings = ? WHERE id = ?', JSON.stringify({ ...loc.settings, email: { provider: 'log', fromEmail: 'hello@smiledental.example', fromName: 'Smile Dental' } }), client);
    const r = await deliverEmail(t.app.location(client)!, { to: 'pat@example.com', subject: 'Reminder', html: '<p>Hi</p>', text: 'Hi' });
    expect(r).toMatchObject({ status: 'sent', providerId: 'em_1' });
    expect(resend[0]).toMatchObject({ auth: `Bearer ${RESEND_KEY}`, from: '"Smile Dental" <smile-dental@mail.agency.test>', reply_to: 'hello@smiledental.example' });
    // Switched off: back to logging only.
    await t.api.put('/api/agency/carrier', { email_on: false });
    expect((await deliverEmail(t.app.location(client)!, { to: 'pat@example.com', subject: 'x', html: 'x', text: 'x' })).status).toBe('logged');
  });
});

describe('helpers', () => {
  it('adds a calendar month, capped at the month end', () => {
    expect(addMonth('2026-01-31T10:00:00.000Z')).toBe('2026-02-28T10:00:00.000Z');
    expect(addMonth('2026-12-15T08:30:00.000Z')).toBe('2027-01-15T08:30:00.000Z');
  });
  it('uses the client’s own address on the agency domain when it already is one', () => {
    const loc = { id: 'abc12345xyz', name: 'Café Größe', settings: { email: { fromEmail: 'team@mail.agency.test' } } } as any;
    expect(agencySender(loc, 'mail.agency.test')).toEqual({ fromEmail: 'team@mail.agency.test', fromName: 'Café Größe', replyTo: '' });
    expect(agencySender({ ...loc, settings: {} }, 'mail.agency.test').fromEmail).toBe('cafe-grosse@mail.agency.test');
  });
});
