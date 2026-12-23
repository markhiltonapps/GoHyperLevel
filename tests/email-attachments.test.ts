// Email providers (server/services/email-providers.ts) pass attachments on – e.g. the calendar invite (.ics) of a meeting invitation.
import { describe, expect, it } from 'vitest';
import { sendMail, type Outgoing } from '../server/services/email-providers';

const mail: Outgoing = {
  fromEmail: 'meet@example.com',
  to: 'guest@example.com',
  subject: 'Invitation',
  html: '<p>Join</p>',
  text: 'Join',
  attachments: [
    { filename: 'meeting.ics', content: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR', contentType: 'text/calendar; charset=utf-8' },
    { filename: 'invoice.pdf', content: 'JVBERi0=', contentType: 'application/pdf', encoding: 'base64' },
  ],
};

function capture() {
  const sent: { url: string; body: any }[] = [];
  const fetcher = (async (url: string, init?: { body?: string }) => {
    sent.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
    return new Response(JSON.stringify({ id: 'x', MessageID: 'x', ErrorCode: 0, messageId: 'x' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as any;
  return { sent, fetcher };
}

const ics = Buffer.from('BEGIN:VCALENDAR\r\nEND:VCALENDAR').toString('base64');

describe('email attachments', () => {
  it('Resend gets them as base64', async () => {
    const { sent, fetcher } = capture();
    await sendMail('resend', { secrets: { api_key: 're_test_123456789' }, config: {} }, mail, fetcher);
    expect(sent[0].body.attachments).toEqual([
      { filename: 'meeting.ics', content: ics, content_type: 'text/calendar; charset=utf-8' },
      { filename: 'invoice.pdf', content: 'JVBERi0=', content_type: 'application/pdf' },
    ]);
  });

  it('Postmark and Brevo too', async () => {
    const pm = capture();
    await sendMail('postmark', { secrets: { server_token: 'x'.repeat(30) }, config: {} }, mail, pm.fetcher);
    expect(pm.sent[0].body.Attachments[0]).toEqual({ Name: 'meeting.ics', Content: ics, ContentType: 'text/calendar; charset=utf-8' });
    const br = capture();
    await sendMail('brevo', { secrets: { api_key: 'xkeysib-x' }, config: {} }, mail, br.fetcher);
    expect(br.sent[0].body.attachment[1]).toEqual({ name: 'invoice.pdf', content: 'JVBERi0=' });
  });

  it('no attachments, no field', async () => {
    const { sent, fetcher } = capture();
    await sendMail('resend', { secrets: { api_key: 're_test_123456789' }, config: {} }, { ...mail, attachments: undefined }, fetcher);
    expect(sent[0].body).not.toHaveProperty('attachments');
  });
});
