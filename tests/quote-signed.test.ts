import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deviceOf, momentIn } from '../server/services/quote-pdf.js';
import { startTestApp } from './helpers.js';

// The signed quote: the drawn signature on the PDF's signature line, a certificate of completion on the last page, the
// signed copy mailed to the customer – and, on an English install, every mail of the flow in English.
let t: Awaited<ReturnType<typeof startTestApp>>;
const mails: any[] = [];
const before = process.env.PGHL_CONTENT_LANGUAGE;
const SIG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36';
let q: any;
let token = '';

const bytes = async (path: string, auth = true) => {
  const r = await t.api.raw(path, { headers: auth ? { cookie: t.api.cookie, 'x-pghl': '1', 'x-location-id': t.api.location } : {} });
  return { status: r.status, disposition: r.headers.get('content-disposition') ?? '', body: Buffer.from(await r.arrayBuffer()) };
};
const settle = () => new Promise((r) => setTimeout(r, 300));

beforeAll(async () => {
  process.env.PGHL_CONTENT_LANGUAGE = 'en';
  t = await startTestApp();
  await t.setup();
  t.app.services.emailTransports = { capture: async (_l: any, m: any) => (mails.push(m), { status: 'sent', providerId: `m${mails.length}` }) };
  await t.api.patch('/api/location', { timezone: 'America/Chicago', settings: { email: { provider: 'capture' }, currency: 'USD' } });
  const pipe = (await t.api.post('/api/pipelines', { name: 'Sales', stages: ['New', 'Won'] })).data;
  const contact = (await t.api.post('/api/contacts', { email: 'kim@client.example', first_name: 'Kim', last_name: 'Client' })).data.id;
  const deal = (await t.api.post('/api/opportunities', { pipeline_id: pipe.id, contact_id: contact, name: 'Website', value: 0 })).data;
  q = (await t.api.post('/api/quotes', { deal_id: deal.id, title: 'New website', items: [{ name: 'Build', qty: 1, price_cents: 100000, tax_rate: 0 }], payment: { mode: 'deposit', type: 'amount', value: 20000 } })).data;
  token = (t.app.db.get('SELECT public_token FROM deal_quotes WHERE id = ?', q.id) as any).public_token;
}, 60_000);
afterAll(async () => {
  if (before === undefined) delete process.env.PGHL_CONTENT_LANGUAGE;
  else process.env.PGHL_CONTENT_LANGUAGE = before;
  await t.close();
});

describe('signed quote', () => {
  it('on an English install the quote mail is English when subject and message are left empty', async () => {
    expect((await t.api.post(`/api/quotes/${q.id}/send`, {})).status).toBe(200);
    const m = mails.at(-1);
    expect(m.subject).toMatch(/^Your quote \S+ from /);
    expect(m.text).toContain('Hi Kim,');
    expect(m.text).toContain('Valid until ');
    expect(m.text).not.toMatch(/Hallo|Angebot|Gültig/);
  });

  it('after signing, the customer gets an English deposit invoice mail and a thank-you mail with the signed PDF', async () => {
    const n = mails.length;
    const r = await t.api.raw(`/api/public/quotes/${token}/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': UA },
      body: JSON.stringify({ option_id: q.doc?.options?.[0]?.id, optional_ids: [], name: 'Kim Client', agree: true, signature: SIG }),
    });
    expect(r.status).toBe(200);
    await settle();
    const fresh = mails.slice(n);
    const invoice = fresh.find((m) => /invoice/i.test(m.subject));
    expect(invoice.subject).toMatch(/^Deposit invoice for your quote /);
    expect(invoice.text).toContain('here is your deposit invoice');
    const thanks = fresh.find((m) => /^Thank you – your signed quote /.test(m.subject));
    expect(thanks, JSON.stringify(fresh.map((m) => m.subject))).toBeTruthy();
    expect(thanks.text).toContain('signature certificate on the last page');
    expect(thanks.text).toContain('The invoice for the amount due comes in a separate email.');
    expect(thanks.attachments).toHaveLength(1);
    expect(thanks.attachments[0]).toMatchObject({ contentType: 'application/pdf', encoding: 'base64' });
    expect(thanks.attachments[0].filename).toMatch(/^Quote-[A-Za-z0-9-]+-signed\.pdf$/);
    expect(Buffer.from(thanks.attachments[0].content, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('the signed PDF carries the drawn signature and a certificate of completion', async () => {
    const r = await bytes(`/api/quotes/${q.id}/pdf?download=1`);
    expect(r.status).toBe(200);
    expect(r.disposition).toMatch(/filename="Quote-[A-Za-z0-9-]+-signed\.pdf"/);
    const text = r.body.toString('latin1');
    const rec = t.app.db.get('SELECT c.* FROM contracts c JOIN deal_quotes q ON q.contract_id = c.id WHERE q.id = ?', q.id) as any;
    expect(text).toContain('/Subtype /Image');
    expect(text).toContain('Signed electronically');
    expect(text).toContain('CERTIFICATE OF COMPLETION');
    expect(text).toContain('kim@client.example');
    expect(text).toContain('Chrome 131 on Windows');
    expect(text).toContain(rec.content_hash);
    expect(text).toContain(rec.signer_ip);
    expect(text).toContain(`/s/${rec.public_token}`);
    expect(text).toMatch(/C[SD]T/); // times in the sub-account's time zone
    expect((text.match(/\/Type \/Page\b/g) ?? []).length).toBe(2);
  });

  it('the customer downloads the same signed PDF from the thank-you page', async () => {
    const page = await t.api.raw(`/q/${token}`).then((x) => x.text());
    expect(page).toContain('Signed PDF with certificate');
    const r = await bytes(`/q/${token}/pdf`, false);
    expect(r.status).toBe(200);
    expect(r.body.toString('latin1')).toContain('CERTIFICATE OF COMPLETION');
  });

  it('a quote that is not signed yet has empty signature lines and no certificate', async () => {
    const r = await bytes(`/api/quotes/${q.id}/pdf`);
    expect(r.status).toBe(200);
    const other = (await t.api.post('/api/quotes', { deal_id: q.deal_id, title: 'Extra', items: [{ name: 'Care', qty: 1, price_cents: 5000, tax_rate: 0 }] })).data;
    const d = (await bytes(`/api/quotes/${other.id}/pdf`)).body.toString('latin1');
    expect(d).toContain('Accepted by');
    expect(d).not.toContain('Signed electronically');
    expect(d).not.toContain('CERTIFICATE OF COMPLETION');
  });

  it('names the device and writes the time with its zone', () => {
    expect(deviceOf(UA)).toBe('Chrome 131 on Windows');
    expect(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')).toBe('Safari 18 on iPhone');
    expect(deviceOf('')).toBe('');
    expect(momentIn('2026-12-28T21:14:05.000Z', 'America/Chicago', true)).toBe('Dec 28, 2026, 03:14:05 PM CST');
  });
});
