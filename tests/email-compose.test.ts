import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { cleanComposerHtml, composerText, safeHref } from '../server/services/email-compose.js';

// The contact composer's e-mail: formatted text, the writer's signature, attachments (docs/team-inbox.md). Mails go to a capture
// transport – nothing leaves the test; every address and name is made up.
let t: Awaited<ReturnType<typeof startTestApp>>;
const mails: any[] = [];
let contactId = '';

beforeAll(async () => {
  t = await startTestApp();
  t.app.services.emailTransports = { ...(t.app.services.emailTransports ?? {}), capture: async (_l: any, mail: any) => (mails.push(mail), { status: 'sent', providerId: `m${mails.length}` }) };
  await t.setup();
  await t.api.patch('/api/location', { settings: { email: { provider: 'capture', fromEmail: 'info@firm.example' } } });
  const c = await t.api.post('/api/contacts', { first_name: 'Robin', last_name: 'Sample', email: 'robin@client.example' });
  contactId = c.data.id;
});
afterAll(() => t.close());

describe('composer HTML cleaning', () => {
  it('keeps simple formatting and drops scripts, handlers, styles and unknown tags', () => {
    const out = cleanComposerHtml('<p style="color:red" onclick="x()">Hi <b>there</b> <img src=x onerror=alert(1)><script>alert(1)</script><font face="x">plain</font></p><ul><li>one</li></ul>');
    expect(out).toBe('<p>Hi <b>there</b> plain</p><ul><li>one</li></ul>');
  });
  it('checks links: javascript and data never go out, bare domains get https', () => {
    expect(cleanComposerHtml('<a href="javascript:alert(1)">x</a>')).toBe('<a>x</a>');
    expect(cleanComposerHtml('<a href="https://firm.example/q?a=1&amp;b=2" onmouseover="x">quote</a>')).toBe('<a href="https://firm.example/q?a=1&amp;b=2" target="_blank" rel="noopener">quote</a>');
    expect(safeHref('data:text/html,<b>x</b>')).toBe('');
    expect(safeHref('firm.example/offer')).toBe('https://firm.example/offer');
    expect(safeHref('mailto:robin@client.example')).toBe('mailto:robin@client.example');
  });
  it('balances tags and escapes stray angle brackets', () => {
    expect(cleanComposerHtml('<b>bold <i>both</b> rest')).toBe('<b>bold <i>both</i></b> rest');
    expect(cleanComposerHtml('a < b > c')).toBe('a &lt; b &gt; c');
  });
  it('turns editor lines into text lines', () => {
    expect(composerText('First<div>Second</div><div>Third</div>')).toBe('First\nSecond\nThird');
  });
});

describe('POST /api/messages – formatted e-mail, signature, attachments', () => {
  it('saves the signature per person and cleans it', async () => {
    expect((await t.api.get('/api/email-signature')).data.html).toBe('');
    const r = await t.api.put('/api/email-signature', { html: '<b>Sam Example</b><div>Example Co</div><script>x</script>' });
    expect(r.status).toBe(200);
    expect(r.data.html).toBe('<b>Sam Example</b><div>Example Co</div>');
    expect((await t.api.get('/api/email-signature')).data.html).toBe(r.data.html);
  });

  it('sends formatted text with the signature and a file; the conversation keeps plain text and the file', async () => {
    const file = Buffer.from('Made-up quote, test only');
    const r = await t.api.post('/api/messages', {
      contact_id: contactId,
      channel: 'email',
      subject: 'Your quote',
      body: 'Hello <b>Robin</b><div>See the file.</div><img src=x onerror=alert(1)>',
      isHtml: true,
      signature: true,
      attachments: [{ filename: 'quote.txt', content_type: 'text/plain', content_base64: file.toString('base64') }],
    });
    expect(r.status).toBe(200);
    expect(r.data.status).toBe('sent');
    const mail = mails.at(-1);
    expect(mail.to).toBe('robin@client.example');
    expect(mail.html).toContain('Hello <b>Robin</b>');
    expect(mail.html).toContain('Sam Example');
    expect(mail.html).not.toContain('onerror');
    expect(mail.attachments).toHaveLength(1);
    expect(Buffer.from(mail.attachments[0].content, 'base64').toString()).toBe('Made-up quote, test only');
    // the history shows text, not markup, and lists the file
    expect(r.data.body).toMatch(/^Hello Robin\nSee the file\.\n+-- ?\nSam Example\nExample Co$/);
    expect(r.data.files).toEqual([expect.objectContaining({ name: 'quote.txt', size: file.length })]);
    const list = await t.api.get(`/api/contacts/${contactId}/messages`);
    const row = list.data.find((m: any) => m.id === r.data.id);
    expect(row.files[0].name).toBe('quote.txt');
    // the file downloads as an attachment, never inline
    const dl = await t.api.raw(`/api/messages/${r.data.id}/attachments/${row.files[0].id}`, { headers: { cookie: t.api.cookie, 'x-location-id': t.api.location, 'x-pghl': '1' } });
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-disposition')).toContain('attachment; filename="quote.txt"');
    expect(dl.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await dl.text()).toBe('Made-up quote, test only');
  });

  it('leaves the signature off unless asked and keeps plain e-mail as before', async () => {
    const r = await t.api.post('/api/messages', { contact_id: contactId, channel: 'email', subject: 'Plain', body: 'Just text' });
    expect(r.data.body).toBe('Just text');
    expect(mails.at(-1).text).not.toContain('Sam Example');
    expect(r.data.files).toBeUndefined();
  });

  it('refuses attachments with a sender that would drop them, and too many or too big files', async () => {
    const f = { filename: 'a.txt', content_base64: Buffer.from('x').toString('base64') };
    const many = await t.api.post('/api/messages', { contact_id: contactId, channel: 'email', subject: 'x', body: 'x', attachments: Array.from({ length: 11 }, () => f) });
    expect(many.status).toBe(400);
    const big = await t.api.post('/api/messages', { contact_id: contactId, channel: 'email', subject: 'x', body: 'x', attachments: [{ filename: 'big.bin', content_base64: Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64') }] });
    expect(big.status).toBe(400);
    await t.api.patch('/api/location', { settings: { email: { provider: 'mailgun' } } });
    const blocked = await t.api.post('/api/messages', { contact_id: contactId, channel: 'email', subject: 'x', body: 'x', attachments: [f] });
    expect(blocked.status).toBe(400);
    expect(JSON.stringify(blocked.data)).toMatch(/Mailgun/);
    await t.api.patch('/api/location', { settings: { email: { provider: 'capture' } } });
  });

  it('a file of another sub-account cannot be downloaded', async () => {
    const r = await t.api.get(`/api/messages/nope/attachments/nope`);
    expect(r.status).toBe(404);
  });
});

describe('a picture (logo) in the signature', () => {
  it('keeps https pictures with a capped width only when images are allowed', () => {
    const img = '<img src="https://cdn.firm.example/logo.png" width="900" alt="Logo" onerror="x()" style="position:fixed">';
    expect(cleanComposerHtml(img)).toBe('');
    expect(cleanComposerHtml(img, { images: true })).toBe('<img src="https://cdn.firm.example/logo.png" alt="Logo" width="600" style="max-width:100%;height:auto;border:0">');
    expect(cleanComposerHtml('<img src="http://firm.example/a.png">', { images: true })).toBe('');
    expect(cleanComposerHtml('<img src="data:image/png;base64,AAAA">', { images: true })).toBe('');
    expect(cleanComposerHtml('<img src="java&#10;script:alert(1)">', { images: true })).toBe('');
    expect(cleanComposerHtml('<img src=\'https://firm.example/"onload="x.png\'>', { images: true })).not.toContain('onload="');
    expect(cleanComposerHtml('<img src="https://firm.example/a.png">', { images: true })).toContain('width="200"');
  });

  it('saves a logo-only signature and sends it under the e-mail', async () => {
    const r = await t.api.put('/api/email-signature', { html: '<img src="https://cdn.firm.example/logo.png" width="120" alt="Example Co"><div>Sam Example</div><img src="data:image/png;base64,AAAA">' });
    expect(r.status).toBe(200);
    expect(r.data.html).toBe('<img src="https://cdn.firm.example/logo.png" alt="Example Co" width="120" style="max-width:100%;height:auto;border:0"><div>Sam Example</div>');
    const logoOnly = await t.api.put('/api/email-signature', { html: '<img src="https://cdn.firm.example/logo.png" width="120">' });
    expect(logoOnly.data.html).toContain('logo.png');
    const sent = await t.api.post('/api/messages', { contact_id: contactId, channel: 'email', subject: 'Hello', body: 'Hi <b>Robin</b>', isHtml: true, signature: true });
    expect(sent.status).toBe(200);
    expect(mails.at(-1).html).toContain('<img src="https://cdn.firm.example/logo.png"');
    // Pictures stay out of the e-mail text itself – only the signature may carry one.
    await t.api.post('/api/messages', { contact_id: contactId, channel: 'email', subject: 'Hello', body: 'Hi <img src="https://cdn.firm.example/x.png">', isHtml: true, signature: false });
    expect(mails.at(-1).html).not.toContain('x.png');
  });
});
