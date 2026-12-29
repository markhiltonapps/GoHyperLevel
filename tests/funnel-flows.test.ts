import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { ARCHETYPE_STEPS, defaultRouting, stubBlocks } from '../server/modules/funnel-flows.js';
import { setStripeFetch, signStripePayload } from '../server/services/stripe.js';

const KEY = 'sk_test_51FakeKeyForTests000abcd';
const WHSEC = 'whsec_testSigningSecret0000000';

// Fake Stripe: Checkout Sessions only (nothing leaves the test).
const sessions = new Map<string, any>();
let seq = 0;
const fake = (async (url: string, init: any) => {
  const u = new URL(url);
  const params = new URLSearchParams(init.body ?? u.search.slice(1));
  const json = (d: any, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  if (u.pathname === '/v1/account') return json({ id: 'acct_1', settings: { dashboard: { display_name: 'Shop' } } });
  if (u.pathname === '/v1/checkout/sessions' && init.method === 'POST') {
    const id = `cs_test_ff${++seq}`;
    const metadata: Record<string, string> = {};
    for (const [k, v] of params) if (k.startsWith('metadata[')) metadata[k.slice(9, -1)] = v;
    const s = { id, url: `https://checkout.stripe.com/c/pay/${id}`, mode: params.get('mode'), metadata, amount_total: 4700, currency: 'usd', payment_status: 'unpaid', status: 'open' };
    sessions.set(id, s);
    return json(s);
  }
  if (u.pathname.startsWith('/v1/checkout/sessions/')) return json(sessions.get(u.pathname.split('/').pop()!));
  return json({ error: { message: 'unknown endpoint' } }, 404);
}) as any;

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  setStripeFetch(fake);
  t = await startTestApp();
  await t.setup();
});
afterAll(async () => {
  setStripeFetch();
  await t.close();
});

const page = (url: string, query = '') => t.api.raw(new URL(url).pathname + query, { redirect: 'manual' });
const form = (body: Record<string, string>) => ({ method: 'POST', redirect: 'manual' as const, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });

describe('funnel builder: pure parts', () => {
  it('routes pages one after the other, offers to thank-you on yes and onward on no', () => {
    const r = defaultRouting(ARCHETYPE_STEPS.tripwire.map((type, i) => ({ page_id: `p${i}`, type })));
    expect(r).toEqual([
      { page_id: 'p0', type: 'sales', next: 'p1' },
      { page_id: 'p1', type: 'upsell', accepted: 'p3', declined: 'p2' },
      { page_id: 'p2', type: 'downsell', accepted: 'p3', declined: 'p3' },
      { page_id: 'p3', type: 'thankyou' },
    ]);
  });

  it('writes stub pages with one goal and no countdown, in the content language', () => {
    for (const type of ['landing', 'optin', 'sales', 'upsell', 'downsell', 'booking', 'webinar', 'thankyou'] as const) {
      const de = stubBlocks(type, 'de');
      const en = stubBlocks(type, 'en');
      expect(de.length).toBe(en.length);
      expect(JSON.stringify(en)).not.toMatch(/countdown/);
      expect(JSON.stringify(en)).not.toMatch(/[äöüß]/);
    }
    expect(JSON.stringify(stubBlocks('upsell', 'en'))).toContain('#flow-decline');
    expect(JSON.stringify(stubBlocks('landing', 'en'))).toContain('#flow-next');
    expect(stubBlocks('sales', 'en', { video: true }).some((b) => b.type === 'video')).toBe(true);
  });
});

describe('funnel builder: lead magnet in a new site', () => {
  let made: any;
  it('creates a draft with an opt-in form and two pages', async () => {
    const r = await t.api.post('/api/funnel-flows', { name: 'Free Checklist', archetype: 'leadmagnet' });
    expect(r.status).toBe(200);
    made = r.data;
    expect(made.new_site).toBe(true);
    expect(made.flow.status).toBe('draft');
    expect(made.flow.steps.map((s: any) => s.type)).toEqual(['optin', 'thankyou']);
    expect(made.flow.steps[0].next).toBe(made.flow.steps[1].page_id);
    expect(made.flow.steps[0].form_id).toBeTruthy();
    expect(made.flow.can_publish).toBe(true);
    const site = (await t.api.get(`/api/funnels/${made.funnel_id}`)).data;
    expect(site.kind).toBe('funnel');
    expect(site.pages).toHaveLength(2);
    expect(site.pages[0].layout.header).toBe(false);
    const forms = (await t.api.get('/api/forms')).data;
    expect(forms.some((f: any) => f.id === made.flow.steps[0].form_id)).toBe(true);
  });

  it('keeps draft pages hidden from visitors, but shows them on the test link', async () => {
    const entry = made.flow.steps[0].page.url;
    expect((await page(entry)).status).toBe(404);
    const thanks = made.flow.steps[1].page.url;
    expect((await page(thanks)).status).toBe(404);
    const tested = await page(entry, `?ftest=${made.flow.test_key}`);
    expect(tested.status).toBe(200);
    const html = await tested.text();
    expect(html).toContain('ftest');
    // The form goes on to the next step, carrying the test key.
    expect(html).toContain(`${new URL(thanks).pathname}?ftest=${made.flow.test_key}`);
    expect(html).not.toContain('#flow-next');
    expect((await page(entry, '?ftest=wrong')).status).toBe(404);
  });

  it('publishes and then serves the pages without the banner', async () => {
    const r = await t.api.post(`/api/funnels/${made.funnel_id}/flows/${made.flow.id}/publish`, { live: true });
    expect(r.status).toBe(200);
    expect(r.data.status).toBe('live');
    const res = await page(made.flow.steps[0].page.url);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('role="status" style="position:sticky');
    expect(html).toContain(`"redirect":"${made.flow.steps[1].page.url}"`);
    // Back to draft hides it again.
    await t.api.post(`/api/funnels/${made.funnel_id}/flows/${made.flow.id}/publish`, { live: false });
    expect((await page(made.flow.steps[0].page.url)).status).toBe(404);
  });
});

describe('funnel builder: tripwire with checks, routing and purchases', () => {
  let made: any;
  let main: any;
  let up: any;
  const steps = () => made.flow.steps;

  it('refuses to publish while products are missing', async () => {
    made = (await t.api.post('/api/funnel-flows', { name: 'Starter Kit', archetype: 'tripwire' })).data;
    expect(made.flow.can_publish).toBe(false);
    expect(made.flow.checks.filter((c: any) => c.code === 'product')).toHaveLength(3);
    const r = await t.api.post(`/api/funnels/${made.funnel_id}/flows/${made.flow.id}/publish`, { live: true });
    expect(r.status).toBe(400);
  });

  it('connects products to the steps', async () => {
    main = (await t.api.post('/api/products', { name: 'Starter Kit', price_cents: 4700 })).data;
    up = (await t.api.post('/api/products', { name: 'Pro Add-on', price_cents: 9700 })).data;
    const base = `/api/funnels/${made.funnel_id}/flows/${made.flow.id}/steps`;
    expect((await t.api.put(`${base}/${steps()[0].page_id}/connect`, { product_id: 'nope' })).status).toBe(400);
    await t.api.put(`${base}/${steps()[0].page_id}/connect`, { product_id: main.id });
    await t.api.put(`${base}/${steps()[1].page_id}/connect`, { product_id: up.id });
    const last = await t.api.put(`${base}/${steps()[2].page_id}/connect`, { product_id: up.id });
    made.flow = last.data;
    expect(made.flow.steps[0].product_id).toBe(main.id);
    expect(made.flow.can_publish).toBe(true);
  });

  it('validates routing changes', async () => {
    const url = `/api/funnels/${made.funnel_id}/flows/${made.flow.id}`;
    const s = steps();
    const plain = (x: any) => ({ page_id: x.page_id, type: x.type, next: x.next, accepted: x.accepted, declined: x.declined });
    expect((await t.api.patch(url, { steps: [{ page_id: 'x', type: 'sales' }] })).status).toBe(400);
    expect((await t.api.patch(url, { steps: [plain(s[0]), plain(s[0])] })).status).toBe(400);
    expect((await t.api.patch(url, { steps: [{ ...plain(s[0]), type: 'weird' }] })).status).toBe(400);
    // Upsell "no" straight to thank-you: the downsell is then unreached (a warning, not an error).
    const r = await t.api.patch(url, { steps: s.map((x: any) => ({ ...plain(x), declined: x.type === 'upsell' ? s[3].page_id : x.declined })) });
    expect(r.status).toBe(200);
    expect(r.data.checks.some((c: any) => c.code === 'unreached' && c.page_id === s[2].page_id)).toBe(true);
    expect(r.data.can_publish).toBe(true);
    // An upsell without its "yes" target is an error.
    const broken = await t.api.patch(url, { steps: s.map((x: any) => ({ ...plain(x), accepted: x.type === 'upsell' ? '' : x.accepted })) });
    expect(broken.data.can_publish).toBe(false);
    made.flow = (await t.api.patch(url, { steps: s.map(plain) })).data;
    expect(made.flow.can_publish).toBe(true);
  });

  it('simulates purchases on the test link of the draft', async () => {
    const html = await (await page(steps()[1].page.url, `?ftest=${made.flow.test_key}`)).text();
    expect(html).toContain('Kauf simulieren');
    expect(html).toContain(`${new URL(steps()[2].page.url).pathname}?ftest=${made.flow.test_key}`); // "No thanks" → downsell
    expect(html).not.toMatch(/href="[^"]*\/buy\//);
  });

  it('after a real purchase on the live sales page, goes on to the upsell', async () => {
    await t.api.put('/api/stripe', { secret_key: KEY, webhook_secret: WHSEC });
    made.flow = (await t.api.post(`/api/funnels/${made.funnel_id}/flows/${made.flow.id}/publish`, { live: true })).data;
    expect(made.flow.status).toBe('live');
    const sales = await (await page(steps()[0].page.url)).text();
    expect(sales).toContain(`/buy/${main.id}?fp=${steps()[0].page_id}`);
    const upsellHtml = await (await page(steps()[1].page.url)).text();
    expect(upsellHtml).toContain(`href="${steps()[2].page.url}"`); // "No thanks" → downsell
    const go = await t.api.raw(`/buy/${main.id}`, form({ email: 'buyer@example.test', fp: steps()[0].page_id }));
    expect(go.status).toBe(303);
    const sid = go.headers.get('location')!.split('/').pop()!;
    expect(sessions.get(sid).metadata.fp).toBe(steps()[0].page_id);
    sessions.set(sid, { ...sessions.get(sid), status: 'complete', payment_status: 'paid', customer_details: { email: 'buyer@example.test', name: 'Test Buyer' } });
    const raw = JSON.stringify({ id: 'evt_ff1', type: 'checkout.session.completed', data: { object: sessions.get(sid) } });
    await t.api.raw(`/hooks/stripe/${t.api.location}`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': signStripePayload(raw, WHSEC) }, body: raw });
    await t.app.events.flush();
    const back = await t.api.raw(`/buy/${main.id}/danke?session_id=${sid}`, { redirect: 'manual' });
    expect(back.status).toBe(303);
    expect(back.headers.get('location')).toBe(steps()[1].page.url);
  });

  it('adds and removes steps and relinks around them', async () => {
    const base = `/api/funnels/${made.funnel_id}/flows/${made.flow.id}`;
    const added = (await t.api.post(`${base}/steps`, { type: 'landing', name: 'Bonus', after: steps()[0].page_id })).data;
    expect(added.steps).toHaveLength(5);
    expect(added.steps[0].next).toBe(added.steps[1].page_id);
    expect(added.steps[1].next).toBe(steps()[1].page_id);
    const removed = (await t.api.del(`${base}/steps/${added.steps[1].page_id}?delete_page=1`)).data;
    expect(removed.steps).toHaveLength(4);
    expect(removed.steps[0].next).toBe(steps()[1].page_id);
    const site = (await t.api.get(`/api/funnels/${made.funnel_id}`)).data;
    expect(site.pages).toHaveLength(4);
  });
});

describe('funnel builder: inside an existing website', () => {
  it('adds the funnel pages to the website without hiding the website', async () => {
    const site = (await t.api.post('/api/funnels', { name: 'Company Site', kind: 'website' })).data;
    const home = site.pages[0];
    const r = await t.api.post('/api/funnel-flows', { name: 'Webinar Spring', archetype: 'webinar', site_id: site.id });
    expect(r.status).toBe(200);
    expect(r.data.new_site).toBe(false);
    const flow = r.data.flow;
    expect(flow.steps[0].page.slug).toMatch(/^webinar-spring-/);
    expect((await page(site.url)).status).toBe(200);
    expect((await page(flow.steps[0].page.url)).status).toBe(404);
    expect((await t.api.get(`/api/funnels/${site.id}/flows`)).data).toHaveLength(1);
    // Removing the funnel with its pages leaves the website as it was.
    expect((await t.api.del(`/api/funnels/${site.id}/flows/${flow.id}?delete_pages=1`)).status).toBe(200);
    const after = (await t.api.get(`/api/funnels/${site.id}`)).data;
    expect(after.pages.map((p: any) => p.id)).toContain(home.id);
    expect(after.pages.some((p: any) => flow.steps.some((s: any) => s.page_id === p.id))).toBe(false);
  });

  it('leaves sites without a funnel alone', async () => {
    const site = (await t.api.post('/api/funnels', { name: 'Plain Funnel', kind: 'funnel', template: 'leadmagnet' })).data;
    expect((await page(site.url)).status).toBe(200);
    expect((await t.api.get(`/api/funnels/${site.id}/flows`)).data).toEqual([]);
  });

  it('offers the tools to the assistant', () => {
    const names = (t.app.services.mcpTools as any[]).map((x) => x.name);
    for (const n of ['ghl_funnel_flow_create', 'ghl_funnel_flows', 'ghl_funnel_flow_update', 'ghl_funnel_flow_publish']) expect(names).toContain(n);
  });
});
