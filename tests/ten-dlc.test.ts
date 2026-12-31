import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { EMPTY_DATA, campaignParams, checkData, cleanData, isTenDlcNumber, suggestTexts, type TenDlcData } from '../server/services/ten-dlc.js';
import { BRAND_STEPS } from '../server/modules/ten-dlc.js';

/** 10DLC texting registration: the form checks, the ready-made texts and Twilio's ISV steps against a fake Twilio (never the real one). */

const SID = `AC${'0'.repeat(31)}7`;
const TOKEN = 'e'.repeat(32);
const LOCAL = '+15125550100';
const TOLL_FREE = '+18885550111';
const PRIMARY = `BU${'9'.repeat(32)}`;
const sid = (prefix: string, n: number) => `${prefix}${String(n).padStart(32, '0')}`;

const GOOD: Partial<TenDlcData> = {
  business_name: 'Northwind Partners LLC',
  business_type: 'Limited Liability Corporation',
  business_industry: 'PROFESSIONAL_SERVICES',
  ein: '12-3456789',
  website_url: 'https://northwind.example.com',
  street: '100 Congress Ave',
  city: 'Austin',
  region: 'TX',
  postal_code: '78701',
  first_name: 'Dana',
  last_name: 'Ruiz',
  email: 'dana@northwind.example.com',
  phone_number: '+15125550199',
  business_title: 'Owner',
  job_position: 'CEO',
};

const calls: { url: string; method: string; params: URLSearchParams }[] = [];
let counter = 0;
let profileEval = 'compliant';
let brandStatus = 'PENDING';
let campaignStatus = 'IN_PROGRESS';
const fakeTwilio = (async (input: any, init: any = {}) => {
  const url = String(input);
  const method = init.method ?? 'GET';
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  // The browser phone sets itself up once the sub-account has Twilio and a number (docs/telephony.md): its key and TwiML
  // app are not part of the texting registration, so they are answered here and not counted as registration requests.
  if (method === 'POST' && url.endsWith('/Keys.json')) return json({ sid: 'SK' + 'd'.repeat(32), secret: 'x'.repeat(32) }, 201);
  if (method === 'POST' && url.endsWith('/Applications.json')) return json({ sid: 'AP' + 'd'.repeat(32) }, 201);
  calls.push({ url, method, params: new URLSearchParams(String(init.body ?? '')) });
  const n = ++counter;
  if (method === 'POST') {
    if (url.endsWith('/v1/CustomerProfiles') || url.endsWith('/v1/TrustProducts')) return json({ sid: sid('BU', n) }, 201);
    if (url.endsWith('/v1/EndUsers')) return json({ sid: sid('IT', n) }, 201);
    if (url.endsWith('/Addresses.json')) return json({ sid: sid('AD', n) }, 201);
    if (url.endsWith('/v1/SupportingDocuments')) return json({ sid: sid('RD', n) }, 201);
    if (url.endsWith('/EntityAssignments')) return json({ sid: sid('BV', n) }, 201);
    if (url.includes('/CustomerProfiles/') && url.endsWith('/Evaluations'))
      return json(profileEval === 'compliant' ? { sid: sid('EL', n), status: 'compliant', results: [] } : { sid: sid('EL', n), status: 'noncompliant', results: [{ friendly_name: 'Business Information', fields: [{ friendly_name: 'Website URL', passed: false, failure_reason: 'not reachable' }] }] }, 201);
    if (url.endsWith('/Evaluations')) return json({ sid: sid('EL', n), status: 'compliant' }, 201);
    if (/\/v1\/(CustomerProfiles|TrustProducts)\/BU\w+$/.test(url)) return json({ status: 'pending-review' });
    if (url.endsWith('/a2p/BrandRegistrations')) return json({ sid: sid('BN', 1), status: 'PENDING' }, 201);
    if (url.endsWith('/v1/Services')) return json({ sid: sid('MG', 1) }, 201);
    if (url.endsWith('/Compliance/Usa2p')) return json({ sid: sid('QE', 1), campaign_status: 'IN_PROGRESS' }, 201);
    if (url.endsWith('/PhoneNumbers')) return json({ sid: 'PN' + 'b'.repeat(32) }, 201);
  }
  if (url.includes('/a2p/BrandRegistrations/')) return json({ sid: sid('BN', 1), status: brandStatus, failure_reason: brandStatus === 'FAILED' ? 'EIN does not match' : null });
  if (url.includes('/Compliance/Usa2p/')) return json({ sid: sid('QE', 1), campaign_status: campaignStatus, errors: [] });
  if (url.endsWith('/Compliance/Usa2p')) return json({ compliance: [{ sid: sid('QE', 2), campaign_status: 'VERIFIED' }] });
  if (url.includes('/IncomingPhoneNumbers.json?PhoneNumber=')) return json({ incoming_phone_numbers: [{ sid: 'PN' + 'c'.repeat(32) }] });
  return json({ message: `unexpected ${method} ${url}` }, 404);
}) as unknown as typeof fetch;

describe('10DLC form checks and texts', () => {
  it('lists every missing field of an empty form', () => {
    const issues = checkData(cleanData({}));
    const missing = issues.filter((i) => i.code === 'required').map((i) => i.field);
    expect(missing).toEqual(expect.arrayContaining(['business_name', 'ein', 'website_url', 'first_name', 'description', 'privacy_url']));
    expect(issues.some((i) => i.code === 'samples_count')).toBe(true);
  });

  it('suggested texts pass the checks and name the brand', () => {
    const d = cleanData(GOOD);
    const filled = cleanData({ ...d, ...suggestTexts(d) });
    const errors = checkData(filled).filter((i) => i.level === 'error');
    expect(errors, JSON.stringify(errors)).toEqual([]);
    expect(filled.samples.every((s) => s.includes('Northwind Partners'))).toBe(true);
    expect(filled.message_flow).toMatch(/STOP/);
    expect(filled.privacy_url).toBe('https://northwind.example.com/privacy');
    // nothing the person typed is replaced
    expect(suggestTexts({ ...filled, description: 'Mine' }).description).toBeUndefined();
  });

  it('catches the common rejection reasons', () => {
    const base = cleanData({ ...GOOD, ...suggestTexts(cleanData(GOOD)) });
    const codes = (p: Partial<TenDlcData>) => checkData(cleanData({ ...base, ...p })).map((i) => i.code);
    expect(codes({ ein: '1234' })).toContain('ein_format');
    expect(codes({ phone_number: '512 555 0199' })).toContain('phone');
    expect(codes({ samples: ['Northwind Partners: see https://northwind.example.com/deal now. Reply STOP', 'Northwind Partners here, your order shipped today.'] })).toContain('links_flag');
    expect(codes({ samples: ['Hello there, your table is ready for you now.', 'Northwind Partners: big sale this weekend only. Reply STOP'] })).toContain('sample_brand');
    expect(codes({ samples: ['Northwind Partners: deal at bit.ly/abc123 today. Reply STOP', 'Northwind Partners: hello, how can we help today?'], has_links: true })).toContain('shortener');
    expect(codes({ terms_url: 'https://docs.google.com/terms' })).toContain('terms_domain');
    expect(codes({ low_volume: false, usecase: 'LOW_VOLUME' })).toContain('low_volume_off');
    expect(codes({ company_type: 'public' })).toEqual(expect.arrayContaining(['required']));
  });

  it('builds the campaign request and spots toll-free numbers', () => {
    const d = cleanData({ ...GOOD, ...suggestTexts(cleanData(GOOD)) });
    const p = campaignParams(d, sid('BN', 1));
    expect(p.filter(([k]) => k === 'MessageSamples')).toHaveLength(2);
    expect(p).toContainEqual(['UsAppToPersonUsecase', 'LOW_VOLUME']);
    expect(p).toContainEqual(['PrivacyPolicyUrl', 'https://northwind.example.com/privacy']);
    expect(isTenDlcNumber(LOCAL)).toBe(true);
    expect(isTenDlcNumber(TOLL_FREE)).toBe(false);
    expect(isTenDlcNumber('+4930777000')).toBe(false);
    expect(EMPTY_DATA.usecase).toBe('LOW_VOLUME');
  });
});

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  t.app.services.twilioFetch = fakeTwilio;
  await t.api.put('/api/telephony/settings', { account_sid: SID, auth_token: TOKEN, numbers: `${LOCAL}, ${TOLL_FREE}`, hours_mode: 'always' });
});
afterAll(async () => t?.close());

describe('10DLC registration with Twilio', () => {
  it('starts a draft from the company settings and saves the form', async () => {
    const r = await t.api.get('/api/ten-dlc');
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data).toMatchObject({ status: 'draft', ready: { twilio: true, reseller: false } });
    expect(r.data.data.business_name).toBe('Testfirma');
    expect(r.data.numbers).toEqual([{ number: LOCAL, eligible: true }, { number: TOLL_FREE, eligible: false }]);
    const s = await t.api.put('/api/ten-dlc', { data: GOOD });
    expect(s.data.data.business_name).toBe('Northwind Partners LLC');
    const sug = await t.api.post('/api/ten-dlc/suggest', { data: s.data.data });
    expect(sug.data.data.description).toMatch(/Northwind Partners/);
    await t.api.put('/api/ten-dlc', { data: sug.data.data });
  });

  it('sends nothing without the fee confirmation, the agency profile or a complete form', async () => {
    expect((await t.api.post('/api/ten-dlc/submit', {})).status).toBe(400);
    expect((await t.api.post('/api/ten-dlc/submit', { confirm: true })).data.error).toMatch(/Primärprofil/);
    expect((await t.api.put('/api/agency/ten-dlc', { primary_profile_sid: 'nope', email: 'isv@example.com' })).status).toBe(400);
    expect((await t.api.put('/api/agency/ten-dlc', { primary_profile_sid: PRIMARY, email: 'isv@example.com' })).status).toBe(200);
    await t.api.put('/api/ten-dlc', { data: { ein: '' } });
    const r = await t.api.post('/api/ten-dlc/submit', { confirm: true });
    expect(r.status).toBe(400);
    expect(r.data.issues).toContainEqual({ field: 'ein', level: 'error', code: 'required' });
    expect(calls).toHaveLength(0);
    await t.api.put('/api/ten-dlc', { data: { ein: '12-3456789' } });
  });

  it('stops at Twilio’s evaluation and resumes without creating the profile again', async () => {
    profileEval = 'noncompliant';
    const r = await t.api.post('/api/ten-dlc/submit', { confirm: true });
    expect(r.status).toBe(422);
    expect(r.data.error).toMatch(/Website URL not reachable/);
    const st = await t.api.get('/api/ten-dlc');
    expect(st.data.status).toBe('error');
    expect(st.data.progress.brand.done).toBe(BRAND_STEPS.indexOf('profile_eval'));
    expect(calls.filter((c) => c.url.endsWith('/v1/CustomerProfiles'))).toHaveLength(1);

    profileEval = 'compliant';
    const ok = await t.api.post('/api/ten-dlc/submit', { confirm: true });
    expect(ok.status, JSON.stringify(ok.data)).toBe(200);
    expect(ok.data).toMatchObject({ status: 'brand_pending', brand_status: 'PENDING', locked: { brand: true, campaign: false } });
    expect(ok.data.progress.brand.done).toBe(BRAND_STEPS.length);
    expect(calls.filter((c) => c.url.endsWith('/v1/CustomerProfiles'))).toHaveLength(1);

    const profile = calls.find((c) => c.url.endsWith('/v1/CustomerProfiles'))!;
    expect(profile.params.get('Email')).toBe('isv@example.com');
    expect(profile.params.get('PolicySid')).toBe('RNdfbf3fae0e1107f8aded0e7cead80bf5');
    const business = calls.find((c) => c.params.get('Type') === 'customer_profile_business_information')!;
    expect(JSON.parse(business.params.get('Attributes')!)).toMatchObject({ business_name: 'Northwind Partners LLC', business_registration_number: '12-3456789', business_regions_of_operation: 'USA_AND_CANADA' });
    expect(calls.some((c) => c.url.endsWith('/EntityAssignments') && c.params.get('ObjectSid') === PRIMARY)).toBe(true);
    const brand = calls.find((c) => c.url.endsWith('/a2p/BrandRegistrations'))!;
    expect(brand.params.get('SkipAutomaticSecVet')).toBe('true');
    expect(brand.params.get('CustomerProfileBundleSid')).toBe(profile && ok.data.sids.profile);
    expect((await t.api.post('/api/ten-dlc/submit', { confirm: true })).status).toBe(400);
  });

  it('keeps the brand details once sent and the campaign waits for the brand approval', async () => {
    const r = await t.api.put('/api/ten-dlc', { data: { business_name: 'Changed Inc', description: 'Northwind Partners sends appointment reminders to customers who opted in on our website.' } });
    expect(r.data.data.business_name).toBe('Northwind Partners LLC');
    expect(r.data.data.description).toMatch(/appointment reminders/);
    const c = await t.api.post('/api/ten-dlc/campaign', { confirm: true });
    expect(c.status).toBe(400);
    expect(c.data.error).toMatch(/nicht freigegeben/);
  });

  it('registers the campaign after approval and links only the local US number', async () => {
    brandStatus = 'APPROVED';
    expect((await t.api.post('/api/ten-dlc/refresh')).data.status).toBe('brand_approved');
    const r = await t.api.post('/api/ten-dlc/campaign', { confirm: true });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data).toMatchObject({ status: 'campaign_pending', campaign_status: 'IN_PROGRESS' });
    expect(r.data.sids.numbers).toEqual([LOCAL]);
    const service = calls.find((c) => c.url.endsWith('/v1/Services'))!;
    expect(service.params.get('UseInboundWebhookOnNumber')).toBe('true');
    const campaign = calls.find((c) => c.url.endsWith('/Compliance/Usa2p') && c.method === 'POST')!;
    expect(campaign.params.getAll('MessageSamples')).toHaveLength(2);
    expect(campaign.params.get('BrandRegistrationSid')).toBe(sid('BN', 1));
    expect(calls.filter((c) => c.url.endsWith('/PhoneNumbers'))).toHaveLength(1);
    expect((await t.api.put('/api/ten-dlc', { data: { description: 'x' } })).status).toBe(400);

    campaignStatus = 'VERIFIED';
    expect((await t.api.post('/api/ten-dlc/refresh')).data.status).toBe('approved');
  });

  it('follows a registration made in the Twilio Console', async () => {
    const other = (await t.api.post('/api/locations', { name: 'Marcus Lee Plumbing' })).data.id;
    t.api.setLocation(other);
    await t.api.put('/api/telephony/settings', { account_sid: SID, auth_token: TOKEN, numbers: '+15125550123', hours_mode: 'always' });
    expect((await t.api.post('/api/ten-dlc/link-existing', { messaging_service_sid: 'XX1' })).status).toBe(400);
    const r = await t.api.post('/api/ten-dlc/link-existing', { messaging_service_sid: sid('MG', 7) });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data).toMatchObject({ status: 'approved', linked_existing: true });
    const l = await t.api.post('/api/ten-dlc/link-numbers');
    expect(l.data.sids.numbers).toEqual(['+15125550123']);
    expect((await t.api.post('/api/ten-dlc/submit', { confirm: true })).status).toBe(400);
  });

  it('is a setting: members without the settings area cannot open it', async () => {
    const { requiredPermission } = await import('../server/core/permissions.js');
    expect(requiredPermission('GET', '/api/ten-dlc')).toBe('settings');
    expect(requiredPermission('POST', '/api/ten-dlc/submit')).toBe('settings');
  });
});
