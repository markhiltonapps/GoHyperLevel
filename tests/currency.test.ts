import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installCurrency } from '../server/core/currency.js';
import { startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
});
afterAll(async () => {
  await t.close();
});

describe('currency of a sub-account', () => {
  it('follows the installation: PGHL_CURRENCY, else USD for English installs, else EUR', () => {
    expect(installCurrency({})).toBe('EUR');
    expect(installCurrency({ PGHL_CONTENT_LANGUAGE: 'en' })).toBe('USD');
    expect(installCurrency({ PGHL_CONTENT_LANGUAGE: 'en', PGHL_CURRENCY: 'gbp' })).toBe('GBP');
    expect(installCurrency({ PGHL_CURRENCY: 'nonsense' })).toBe('EUR');
  });

  it('is set under Settings → Company; new deals, products and other money rows take it', async () => {
    expect((await t.api.get('/api/me')).data.locations[0].currency).toBe('EUR');
    expect((await t.api.patch('/api/location', { settings: { currency: 'dollars' } })).status).toBe(400);
    expect((await t.api.patch('/api/location', { settings: { currency: 'usd' } })).status).toBe(200);
    const me = (await t.api.get('/api/me')).data;
    expect(me.locations[0].currency).toBe('USD');
    expect(me.currency_default).toBe('EUR');

    const product = (await t.api.post('/api/products', { name: 'Cleaning', price_cents: 12000 })).data;
    expect(product.currency).toBe('USD');
    const pipelines = (await t.api.get('/api/pipelines')).data;
    const p = pipelines[0];
    const deal = (await t.api.post('/api/opportunities', { name: 'Implants', pipeline_id: p.id, stage_id: p.stages[0].id, value: 4000, contact: { first_name: 'Ann', email: 'ann@example.com' } })).data;
    expect(deal.currency).toBe('USD');
    // rows written without a currency (the column default used to be EUR) get the sub-account's
    const id = 'gc_test_1';
    t.app.db.insert('gift_cards', { id, location_id: t.api.location, code: 'TEST-1', initial_cents: 500, balance_cents: 500, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    expect(t.app.db.get<{ currency: string }>('SELECT currency FROM gift_cards WHERE id = ?', id)?.currency).toBe('USD');
    // an explicit currency still wins
    expect((await t.api.post('/api/products', { name: 'Consult', price_cents: 5000, currency: 'CAD' })).data.currency).toBe('CAD');
    // back to automatic
    await t.api.patch('/api/location', { settings: { currency: '' } });
    expect((await t.api.get('/api/me')).data.locations[0].currency).toBe('EUR');
  });

  it("/api/me also tells the web app each sub-account's content language (for default texts in forms)", async () => {
    expect((await t.api.get('/api/me')).data.locations[0].content_language).toBe('de');
    await t.api.patch('/api/location', { settings: { content_language: 'en' } });
    expect((await t.api.get('/api/me')).data.locations[0].content_language).toBe('en');
    await t.api.patch('/api/location', { settings: { content_language: '' } });
    expect((await t.api.get('/api/me')).data.locations[0].content_language).toBe('de');
  });
});
