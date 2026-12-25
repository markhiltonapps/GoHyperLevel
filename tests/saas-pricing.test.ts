import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { setStripeFetch, signStripePayload } from '../server/services/stripe.js';
import { belowFloor, burnPerDay, callMinutes, daysLeft, margin, nicePrice, priceFor, runOutDate, unitPrice } from '../server/services/saas-pricing.js';

const KEY = 'sk_test_51AgencyKeyForWallet0wxyz';
const WHSEC = 'whsec_walletSigningSecret0000000';

describe('usage pricing (pure)', () => {
  it('turns a profit goal into readable prices that never round the profit away', () => {
    expect(priceFor(9, 0.8)).toBe(45); // AI minute: 9 ct cost → 45 ct, keeps 80 %
    expect(priceFor(115, 0.65)).toBe(329); // phone number at the 65 % minimum
    expect(priceFor(115, 0.8)).toBe(575);
    expect(priceFor(0.83, 0.8)).toBe(4.15); // a text
    expect(nicePrice(0.0001)).toBe(0.01);
    expect(margin(199, 115)).toBeCloseTo(0.422, 3); // $1.99 for a $1.15 number keeps 42 %
    expect(margin(0, 5)).toBe(-1);
  });

  it('uses own prices first, then the goal, then the old markup', () => {
    expect(unitPrice({ prices: { numbers: 199 }, pricing: { goal: 0.8, floor: 0.65 } }, 'numbers', 115, 30)).toBe(199);
    expect(unitPrice({ prices: {}, pricing: { goal: 0.8, floor: 0.65 } }, 'numbers', 115, 30)).toBe(575);
    expect(unitPrice({ prices: {}, pricing: null, markup_percent: null }, 'sms', 8, 50)).toBe(12);
    const plan = { prices: { numbers: 199 }, pricing: { goal: 0.8, floor: 0.65 }, limits: { numbers: 1, sms: 0 } };
    expect(belowFloor(plan, { numbers: 115, sms: 1 })).toEqual(['numbers']);
  });

  it('works out pace: run-out date, spend per day and days left', () => {
    const at = new Date('2026-12-15T00:00:00Z'); // 14 days into December
    expect(runOutDate(412, 500, at)?.slice(0, 10)).toBe('2026-12-17');
    expect(runOutDate(50, 50, at)).toBe('now');
    expect(runOutDate(10, 500, at)).toBeNull();
    expect(runOutDate(10, null, at)).toBeNull();
    const debits = [
      { amount_micros: -1_400_000, at: '2026-12-14T10:00:00Z' },
      { amount_micros: -2_800_000, at: '2026-12-12T10:00:00Z' },
      { amount_micros: 5_000_000, at: '2026-12-13T10:00:00Z' },
    ];
    expect(burnPerDay(debits, at, 14, '2026-12-13T00:00:00Z')).toBe(2_100_000);
    expect(daysLeft(18_400_000, 2_100_000)).toBe(8);
    expect(daysLeft(5, 0)).toBeNull();
    expect(callMinutes(61)).toBe(2);
    expect(callMinutes(0)).toBe(0);
  });
});

// --- the flow against a fake agency Stripe ---------------------------------------------------------------

const sessions = new Map<string, any>();
const intents: any[] = [];
let seq = 0;
const fake = (async (url: string, init: any) => {
  const u = new URL(url);
  const params = new URLSearchParams(init.body ?? u.search.slice(1));
  const json = (d: any, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  if (init.headers.authorization !== `Bearer ${KEY}`) return json({ error: { message: 'Invalid API Key provided' } }, 401);
  const p = u.pathname;
  if (p === '/v1/account') return json({ id: 'acct_agency', settings: { dashboard: { display_name: 'Agency' } } });
  if (p === '/v1/products') return json({ id: `prod_${++seq}` });
  if (p.startsWith('/v1/products/')) return json({ id: p.split('/').pop() });
  if (p === '/v1/prices') return json({ id: `price_${++seq}` });
  if (p.startsWith('/v1/prices/')) return json({ id: p.split('/').pop() });
  if (p === '/v1/checkout/sessions' && init.method === 'POST') {
    const s = {
      id: `cs_test_${++seq}`,
      url: `https://checkout.stripe.com/c/pay/cs_test_${seq}`,
      mode: params.get('mode'),
      amount_total: Number(params.get('line_items[0][price_data][unit_amount]')),
      currency: params.get('line_items[0][price_data][currency]'),
      name: params.get('line_items[0][price_data][product_data][name]'),
      setup: params.get('payment_intent_data[setup_future_usage]'),
      metadata: { saas_wallet_location: params.get('metadata[saas_wallet_location]'), amount_cents: params.get('metadata[amount_cents]') },
      payment_status: 'unpaid',
      customer: null as string | null,
      payment_intent: null as string | null,
    };
    sessions.set(s.id, s);
    return json(s);
  }
  if (p.startsWith('/v1/checkout/sessions/')) return json(sessions.get(p.split('/').pop()!));
  if (p.startsWith('/v1/payment_intents/')) return json({ id: p.split('/').pop(), payment_method: 'pm_card_1' });
  if (p === '/v1/payment_intents') {
    const pi = { id: `pi_${++seq}`, status: 'succeeded', amount: Number(params.get('amount')), customer: params.get('customer'), payment_method: params.get('payment_method'), off_session: params.get('off_session') };
    intents.push(pi);
    return json(pi);
  }
  if (p === '/v1/invoices') return json({ data: [{ id: 'in_1', number: 'A-1', created: 1765000000, total: 20098, currency: 'usd', status: 'paid', hosted_invoice_url: 'https://invoice.stripe.com/i/1' }] });
  return json({ error: { message: `unknown ${p}` } }, 404);
}) as any;

let t: Awaited<ReturnType<typeof startTestApp>>;
let home = '';
let client = '';
let plan: any;

beforeAll(async () => {
  setStripeFetch(fake);
  t = await startTestApp();
  await t.setup();
  home = t.api.location;
});
afterAll(async () => {
  setStripeFetch();
  await t.close();
});

async function hook(event: any) {
  const raw = JSON.stringify(event);
  const r = await t.api.raw('/hooks/stripe-agency', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': signStripePayload(raw, WHSEC) }, body: raw });
  return r.json();
}
const asClient = <T>(fn: () => Promise<T>) => {
  t.api.setLocation(client);
  return fn().finally(() => t.api.setLocation(home));
};
const balance = () => t.app.db.get<{ balance_micros: number }>('SELECT balance_micros FROM saas_wallets WHERE location_id = ?', client)?.balance_micros ?? 0;

describe('prepaid balance', () => {
  it('saves a plan with a profit goal, own prices and balance rules, and flags prices under the minimum', async () => {
    await t.api.put('/api/saas/settings', { secret_key: KEY, webhook_secret: WHSEC, unit_cost: { sms: 0.83, numbers: 115, ai_minutes: 9 } });
    const r = await t.api.post('/api/saas/plans', {
      name: 'AI-powered',
      price_month: 197,
      features: ['dashboard', 'conversations', 'contacts'],
      limits: { sms: 2, ai_minutes: 1, numbers: 1, emails: 0 },
      overage: { sms: 'wallet', ai_minutes: 'wallet', emails: 'block' },
      pricing: { goal: 0.8, floor: 0.65 },
      prices: { numbers: 199 },
      wallet: { monthly_gift_cents: 1000, topups: [2500, 5000, 10000], auto_topup: true },
    });
    expect(r.status).toBe(200);
    plan = r.data;
    expect(plan).toMatchObject({ pricing: { goal: 0.8, floor: 0.65 }, prices: { numbers: 199 }, wallet: { monthly_gift_cents: 1000, topups: [2500, 5000, 10000] }, below_floor: ['numbers'] });
    expect((await t.api.post('/api/saas/plans', { name: 'X', pricing: { goal: 2 } })).status).toBe(400);
  });

  it('gives the monthly gift once, and the agency can add more', async () => {
    client = (await t.api.post('/api/locations', { name: 'Smile Dental' })).data.id;
    await t.api.put(`/api/saas/locations/${client}`, { plan_id: plan.id });
    await t.app.tick();
    await t.app.tick();
    expect(balance()).toBe(10_000_000);
    const g = await t.api.post(`/api/saas/locations/${client}/wallet/gift`, { amount_cents: 2500, note: 'Welcome' });
    expect(g.data.balance_micros).toBe(35_000_000);
    expect((await t.api.post(`/api/saas/locations/${client}/wallet/gift`, { amount_cents: 5 })).status).toBe(400);
    const row = (await t.api.get('/api/saas/locations')).data.find((x: any) => x.location_id === client);
    expect(row.wallet).toMatchObject({ balance_micros: 35_000_000, card: false });
  });

  it('pays texts above the allowance from the balance and stops when it is empty', () => {
    const gate = t.app.services.usageGate as (l: string, k: string) => string | undefined;
    expect(gate(client, 'sms')).toBeUndefined();
    expect(gate(client, 'sms')).toBeUndefined();
    expect(balance()).toBe(35_000_000); // still inside the 2 included
    expect(gate(client, 'sms')).toBeUndefined();
    expect(balance()).toBe(35_000_000 - 41_500); // 4.15 ct at the 80 % goal
    // Emails are "off": blocked, never charged.
    expect(gate(client, 'email')).toContain('Limit');
    t.app.db.run('UPDATE saas_wallets SET balance_micros = 10000 WHERE location_id = ?', client);
    expect(gate(client, 'sms')).toContain('Guthaben ist aufgebraucht');
    const day = t.app.db.get<any>(`SELECT qty, amount_micros FROM saas_wallet_tx WHERE location_id = ? AND kind = 'usage' AND metric = 'sms'`, client);
    expect(day).toMatchObject({ qty: 1, amount_micros: -41_500 });
  });

  it('meters AI call minutes from calls and lets the agent stop when nothing pays for more', () => {
    t.app.db.run('UPDATE saas_wallets SET balance_micros = 5000000 WHERE location_id = ?', client);
    const ins = (sec: number) => t.app.db.insert('calls', { id: `c${++seq}`, location_id: client, direction: 'inbound', status: 'completed', reason: 'ai', answered: 1, duration: sec, started_at: new Date().toISOString(), ended_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    ins(50); // 1 minute: included
    ins(130); // 3 minutes: paid from the balance
    t.app.services.saasMeterCalls(client, plan);
    expect(balance()).toBe(5_000_000 - 3 * 450_000);
    t.app.services.saasMeterCalls(client, plan);
    expect(balance()).toBe(3_650_000); // counted once
    expect(t.app.services.callGate(client, 'ai_minutes')).toBeUndefined();
    t.app.db.run('UPDATE saas_wallets SET balance_micros = 0 WHERE location_id = ?', client);
    expect(t.app.services.callGate(client, 'ai_minutes')).toContain('Guthaben');
  });

  it('shows the client their plan, allowances with pace, balance and invoices', async () => {
    const r = await asClient(() => t.api.get('/api/saas/account/billing'));
    expect(r.data.plan).toMatchObject({ name: 'AI-powered', price_cents: 19700 });
    const sms = r.data.services.find((s: any) => s.key === 'sms');
    expect(sms).toMatchObject({ mode: 'limited', allowance: 2, used: 3, after: 'wallet', price_cents: 4.15, run_out: 'now' });
    expect(r.data.services.find((s: any) => s.key === 'emails').mode).toBe('off');
    expect(r.data.services.find((s: any) => s.key === 'contacts').mode).toBe('unlimited');
    expect(r.data.wallet).toMatchObject({ balance_micros: 0, monthly_gift_cents: 1000, topups: [2500, 5000, 10000], can_topup: true });
    expect(r.data.activity.length).toBeGreaterThan(2);
  });

  it('tops up by card once, even when Stripe reports it twice, and saves the card for auto top-ups', async () => {
    expect((await asClient(() => t.api.post('/api/saas/account/wallet/topup', { amount_cents: 1234 }))).status).toBe(400);
    const r = await asClient(() => t.api.post('/api/saas/account/wallet/topup', { amount_cents: 5000 }));
    expect(r.data.url).toMatch(/checkout\.stripe\.com/);
    const s = [...sessions.values()].pop();
    expect(s).toMatchObject({ mode: 'payment', amount_total: 5000, currency: 'eur', setup: 'off_session', metadata: { saas_wallet_location: client } });
    Object.assign(s, { payment_status: 'paid', customer: 'cus_9', payment_intent: 'pi_top' });
    const evt = { id: 'evt_w1', type: 'checkout.session.completed', data: { object: s } };
    expect(await hook(evt)).toMatchObject({ handled: 'wallet_topup' });
    expect(await hook({ ...evt, id: 'evt_w2' })).toMatchObject({ handled: 'duplicate' });
    const back = await asClient(() => t.api.post('/api/saas/account/wallet/confirm', { session_id: s.id }));
    expect(back.data).toMatchObject({ handled: 'duplicate', balance_micros: 50_000_000, card: true });

    const auto = await asClient(() => t.api.put('/api/saas/account/wallet/auto', { on: true, amount_cents: 2500, below_cents: 6000 }));
    expect(auto.data).toMatchObject({ auto: { on: true }, needs_card: false });
    // Below the threshold: the background job charges the saved card once.
    t.app.db.run('UPDATE saas_wallets SET balance_micros = 1000000 WHERE location_id = ?', client);
    await t.app.services.saasWalletTick();
    await t.app.services.saasWalletTick();
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({ amount: 2500, customer: 'cus_9', payment_method: 'pm_card_1', off_session: 'true' });
    expect(balance()).toBe(26_000_000);
  });
});
