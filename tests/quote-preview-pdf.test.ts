import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { luminance, quoteBrand, textTone } from '../server/services/quote-brand.js';
import { overviewBlocks, overviewHtml } from '../server/services/quote-overview.js';
import { plainParagraphs } from '../server/services/quote-pdf.js';
import { startTestApp } from './helpers.js';

// The quote's look in the brand of the sub-account, the team's preview of a draft, and the PDF for an email of one's own.
let t: Awaited<ReturnType<typeof startTestApp>>;
let pipe: any;
let contactId = '';
const item = (name: string, price_cents: number, extra: Record<string, unknown> = {}) => ({ name, qty: 1, price_cents, tax_rate: 0, ...extra });

async function quote(extra: Record<string, unknown> = {}) {
  const d = (await t.api.post('/api/opportunities', { pipeline_id: pipe.id, contact_id: contactId, name: 'Projekt', value: 0 })).data;
  const r = await t.api.post('/api/quotes', {
    deal_id: d.id,
    title: 'Neue Website',
    items: [item('Phase 1 · Entwurf', 400000, { description: 'Startseite\nKontaktformular\nZwei Korrekturrunden' }), item('Phase 2 · Umsetzung', 1100000)],
    payment: { mode: 'deposit', type: 'amount', value: 200000 },
    intro: 'Danke für das **Gespräch**.',
    terms: '- Zahlbar innerhalb von 14 Tagen\n\nPreise gelten 12 Monate.',
    ...extra,
  });
  expect(r.status, JSON.stringify(r.data)).toBe(200);
  return r.data;
}
const bytes = async (path: string, auth = true) => {
  const r = await t.api.raw(path, { headers: auth ? { cookie: t.api.cookie, 'x-pghl': '1', 'x-location-id': t.api.location } : {} });
  return { status: r.status, type: r.headers.get('content-type') ?? '', disposition: r.headers.get('content-disposition') ?? '', body: Buffer.from(await r.arrayBuffer()) };
};
const tokenOf = (id: string) => (t.app.db.get('SELECT public_token FROM deal_quotes WHERE id = ?', id) as any).public_token as string;

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  pipe = (await t.api.post('/api/pipelines', { name: 'Vertrieb', stages: ['Neu', 'Gewonnen'] })).data;
  contactId = (await t.api.post('/api/contacts', { first_name: 'Erika', last_name: 'Kundin', email: 'kundin@kunde.example' })).data.id;
  t.app.services.emailTransports = { capture: async () => ({ status: 'sent', providerId: 'm1' }) };
  await t.api.patch('/api/location', { settings: { email: { provider: 'capture' } } });
}, 60_000);
afterAll(async () => {
  await t.close();
});

describe('brand of the quote', () => {
  it('takes the brand kit colours: the darkest for the header band, the rest as accents', async () => {
    expect((await t.api.put('/api/brand-kit', { name: 'Neato', colors: [{ name: 'Ink', hex: '#291A14' }, { name: 'Teal', hex: '#45C4C2' }, { name: 'Orange', hex: '#F75A33' }, { name: 'Mustard', hex: '#F2C84A' }] })).status).toBe(200);
    const b = quoteBrand(t.app, t.api.location);
    expect(b).toMatchObject({ dark: '#291a14', a: '#45c4c2', b: '#f75a33', c: '#f2c84a' });
  });

  it('small coloured text is darkened until it is readable on white', () => {
    const tone = textTone('#45C4C2');
    expect(1.05 / (luminance(tone) + 0.05)).toBeGreaterThanOrEqual(4.5);
    expect(textTone('#1f2937')).toBe('#1f2937');
  });

  it('intro and terms become plain paragraphs for the PDF', () => {
    expect(plainParagraphs('## Titel\n\nDanke für das **Gespräch**.\n- eins\n- zwei')).toEqual(['Titel', 'Danke für das Gespräch.\n• eins\n• zwei']);
  });
});

describe('preview of a draft', () => {
  it('shows the draft in the brand look, marked as a preview, with nothing that can be signed', async () => {
    const q = await quote();
    const r = await t.api.get(`/api/quotes/${q.id}/page`);
    expect(r.status).toBe(200);
    expect(String(r.headers.get('content-type'))).toContain('text/html');
    const html = String(r.data);
    expect(html).toContain('Vorschau – noch nicht gesendet');
    expect(html).toContain('--qd:#291a14');
    expect(html).toContain('class="qh"');
    // the checklist from the description lines, the summary boxes
    expect(html).toContain('<li>Kontaktformular</li>');
    expect(html).toContain('id="q-t-total"');
    expect(html).toMatch(/id="q-go"[^>]*disabled/);
    // no script: the preview cannot accept or decline
    expect(html).not.toContain('/api/public/quotes/');
    // the draft is still not public, and the preview does not count as a view
    expect((await t.api.raw(`/q/${tokenOf(q.id)}`)).status).toBe(404);
    expect((t.app.db.get('SELECT viewed_at FROM deal_quotes WHERE id = ?', q.id) as any).viewed_at).toBeNull();
  });

  it('needs a sign-in of the sub-account', async () => {
    const q = await quote();
    expect((await bytes(`/api/quotes/${q.id}/page`, false)).status).toBe(401);
    expect((await bytes(`/api/quotes/${q.id}/pdf`, false)).status).toBe(401);
  });
});

describe('quote PDF', () => {
  it('a draft downloads as a PDF (letterhead, positions, terms) to attach to an email of one\'s own', async () => {
    const q = await quote();
    const r = await bytes(`/api/quotes/${q.id}/pdf?download=1`);
    expect(r.status).toBe(200);
    expect(r.type).toBe('application/pdf');
    expect(r.disposition).toMatch(/^attachment; filename="Angebot-[A-Za-z0-9._-]+\.pdf"$/);
    expect(r.body.subarray(0, 5).toString()).toBe('%PDF-');
    const text = r.body.toString('latin1');
    expect(text).toContain('ANGEBOT');
    expect(text).toContain('Neue Website');
  });

  it('a long quote runs over several pages', async () => {
    const many = Array.from({ length: 40 }, (_, i) => item(`Position ${i + 1}`, 1000 * (i + 1), { description: 'Eine längere Beschreibung der Leistung, die über eine Zeile hinausgeht und umbrechen muss.' }));
    const q = await quote({ items: many, payment: { mode: 'none', type: 'percent', value: 0 } });
    const r = await bytes(`/api/quotes/${q.id}/pdf`);
    expect(r.status).toBe(200);
    expect((r.body.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
  });

  it('the customer can download it from the quote page once it is sent, not before', async () => {
    const q = await quote();
    expect((await bytes(`/q/${tokenOf(q.id)}/pdf`, false)).status).toBe(404);
    expect((await t.api.post(`/api/quotes/${q.id}/send`, { deliver: false })).status).toBe(200);
    const page = await t.api.raw(`/q/${tokenOf(q.id)}`).then((x) => x.text());
    expect(page).toContain(`/q/${tokenOf(q.id)}/pdf`);
    const r = await bytes(`/q/${tokenOf(q.id)}/pdf`, false);
    expect(r.status).toBe(200);
    expect(r.disposition).toMatch(/^inline;/);
    expect(r.body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('switching the variant on the page also updates the summary boxes', async () => {
    const q = await quote({ options: [{ name: 'Basis', items: [item('Lizenz', 100000)] }, { name: 'Plus', items: [item('Lizenz Plus', 300000)] }] });
    await t.api.post(`/api/quotes/${q.id}/send`, { deliver: false });
    const fresh = (await t.api.get(`/api/quotes/${q.id}`)).data;
    const r = await t.api.raw(`/api/public/quotes/${tokenOf(q.id)}/preview`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ option_id: fresh.doc.options[1].id, optional_ids: [] }) });
    const j = (await r.json()) as any;
    expect(r.status).toBe(200);
    expect(j.html).toContain('q-tot');
    expect(j.total).toMatch(/18\.000|18,000/);
    expect(j.due).toMatch(/2\.000|2,000/);
  });
  it('written patterns in the overview become price cards, facts, number tiles, a list and steps', () => {
    const text = [
      'Every call in your customer\'s language.',
      '',
      'Prepared for Kim · Floor size: 40 reps · Reference: Q-1',
      '',
      'What your numbers say: about 200 conversations a day; about 20 hours of talk time a day.',
      '',
      'Ongoing monthly fees (billed separately):',
      '• Platform: $20 per rep per month, $500 minimum. Hosting and support.',
      '• Translation: $0.20 per minute. English-only calls are free.',
      '',
      'Languages: Spanish – live today. Russian – live today.',
      '',
      'Timeline: Kickoff (review) → Pilot live (5 reps) → Full floor',
      '',
      'A plain paragraph, with a colon: in the middle of a long sentence that is not a label at all.',
    ].join('\n');
    expect(overviewBlocks(text).map((b) => b.t)).toEqual(['lead', 'facts', 'stats', 'cards', 'defs', 'steps', 'p']);
    const cards = overviewBlocks(text).find((b) => b.t === 'cards') as any;
    expect(cards).toMatchObject({ title: 'Ongoing monthly fees', note: 'billed separately' });
    expect(cards.cards[0]).toEqual({ k: 'Platform', big: '$20 per rep per month', rest: '$500 minimum. Hosting and support.' });
    const html = overviewHtml(text);
    expect(html).toContain('<div class="ov-big">$0.20 per minute</div>');
    expect(html).toContain('<ol class="ov-steps"><li><b>Kickoff</b><span>review</span></li>');
    // text stays escaped
    expect(overviewHtml('- Setup: <script>x</script>, once\n- Care: $5')).not.toContain('<script>');
  });

  it('the quote page and the PDF use the cards for the monthly fees', async () => {
    const q = await quote({ intro: 'Ongoing monthly fees:\n- Platform: $20 per rep per month. Support included.\n- Minutes: $0.20 per minute.' });
    const page = (await bytes(`/api/quotes/${q.id}/page`)).body.toString('utf8');
    expect(page).toContain('class="ov-cards"');
    expect(page).toContain('<div class="ov-big">$20 per rep per month</div>');
    const pdf = await bytes(`/api/quotes/${q.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
  });
});
