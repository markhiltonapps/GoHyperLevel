import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { createMailFake, type MailFake } from './mailbox-fakes.js';
import { settle } from './mailbox-helpers.js';
import { retry, signWebhook } from '../server/services/composio.js';
import { composioFetcher } from '../server/services/mailbox-composio.js';
import { apiFor, getMailbox } from '../server/services/mailbox-sync.js';

/**
 * Mailboxes through Composio: Composio's own sign-in instead of the agency's Google/Microsoft app. A fake
 * Composio forwards proxy calls into the fake Gmail API (with the login Composio would add), so the whole
 * path runs: connect link → callback → first import → new-mail trigger → reconnect → disconnect.
 */

type T = Awaited<ReturnType<typeof startTestApp>>;
const KEY = 'ak_agency_test_key_0001';
const SECRET = 'whsec_test_secret_123';

function fakeComposio(mail: MailFake) {
  const reqs: { method: string; path: string; body: any }[] = [];
  const accounts = new Map<string, any>();
  const triggers = new Map<string, any>();
  const subs: any[] = [];
  const authConfigs: any[] = [];
  let n = 0;
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  const err = (status: number, message: string) => json({ error: { message, code: status, slug: 'x', status } }, status);
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const path = url.pathname.replace('/api/v3.1', '');
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    reqs.push({ method, path, body });
    let m: RegExpMatchArray | null;
    if (method === 'GET' && path === '/auth_configs') return json({ items: authConfigs.filter((a) => a.toolkit.slug === url.searchParams.get('toolkit_slug')) });
    if (method === 'POST' && path === '/auth_configs') {
      const a = { id: `ac_${++n}`, toolkit: { slug: body.toolkit.slug }, is_composio_managed: true, status: 'ENABLED' };
      authConfigs.push(a);
      return json({ auth_config: { id: a.id } }, 201);
    }
    if (method === 'POST' && path === '/connected_accounts/link') {
      const ac = authConfigs.find((a) => a.id === body.auth_config_id)!;
      const id = `ca_${++n}`;
      accounts.set(id, { id, toolkit: { slug: ac.toolkit.slug }, status: 'ACTIVE', status_reason: '', user_id: body.user_id });
      return json({ redirect_url: `https://connect.composio.dev/link/${id}`, connected_account_id: id }, 201);
    }
    if ((m = path.match(/^\/connected_accounts\/(ca_\w+)$/))) {
      const a = accounts.get(m[1]);
      if (!a) return err(404, 'Connected account not found');
      if (method === 'DELETE') {
        accounts.delete(m[1]);
        return json({ success: true });
      }
      return json(a);
    }
    if (method === 'POST' && path === '/tools/execute/proxy') {
      const a = accounts.get(body.connected_account_id);
      if (!a || a.status !== 'ACTIVE') return err(404, 'Connected account not found');
      if (a.user_id !== body.user_id) return err(403, 'user_id does not own this connected account');
      const target = new URL(body.endpoint);
      const headers: Record<string, string> = { authorization: `Bearer ${mail.g.access}`, 'content-type': 'application/json' };
      for (const p of body.parameters ?? []) {
        if (p.type === 'query') target.searchParams.append(p.name, p.value);
        else headers[p.name] = p.value;
      }
      const r = await mail.fetch(target.toString(), { method: body.method, headers, body: body.body === undefined ? undefined : JSON.stringify(body.body) });
      const text = await r.text();
      let data: unknown = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
      return json({ data, status: r.status, headers: Object.fromEntries(r.headers) });
    }
    if (method === 'GET' && path === '/triggers_types') {
      return json({ items: [{ slug: 'GMAIL_EMAIL_SENT_TRIGGER', config: { properties: {} }, toolkit: { slug: 'gmail' } }, { slug: 'GMAIL_NEW_GMAIL_MESSAGE', config: { properties: { labelIds: { type: 'string', default: 'INBOX' }, interval: { type: 'number', default: 1 }, query: { type: 'string' } } }, toolkit: { slug: 'gmail' } }] });
    }
    if (method === 'POST' && (m = path.match(/^\/trigger_instances\/(\w+)\/upsert$/))) {
      const id = `ti_${++n}`;
      triggers.set(id, { id, slug: m[1], ...body });
      return json({ trigger_id: id });
    }
    if ((m = path.match(/^\/trigger_instances\/manage\/(ti_\w+)$/)) && method === 'DELETE') {
      triggers.delete(m[1]);
      return json({ trigger_id: m[1] });
    }
    if (method === 'GET' && path === '/webhook_subscriptions') return json({ items: subs });
    if (method === 'POST' && path === '/webhook_subscriptions') {
      const sub = { id: `ws_${++n}`, webhook_url: body.webhook_url, enabled_events: body.enabled_events, secret: SECRET };
      subs.push(sub);
      return json(sub, 201);
    }
    return err(404, `fake: ${method} ${path}`);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, reqs, accounts, triggers };
}

let t: T;
let mail: MailFake;
let fake: ReturnType<typeof fakeComposio>;
let me = '';
let mb = '';

async function deliver(payload: unknown) {
  const raw = JSON.stringify(payload);
  const wid = `msg_${Math.random().toString(36).slice(2)}`;
  const ts = String(Math.floor(Date.now() / 1000));
  const r = await t.api.raw('/hooks/composio/agency', { method: 'POST', headers: { 'content-type': 'application/json', 'webhook-id': wid, 'webhook-timestamp': ts, 'webhook-signature': signWebhook(SECRET, wid, ts, raw) }, body: raw });
  return { status: r.status, data: await r.json().catch(() => null) };
}

beforeAll(async () => {
  retry.ms = 1;
  t = await startTestApp();
  await t.setup();
  me = (await t.api.get('/api/me')).data.user.id;
  mail = createMailFake();
  fake = fakeComposio(mail);
  t.app.services.composioFetch = fake.fetch;
  t.app.services.oauthFetch = mail.fetch;
  expect((await t.api.put('/api/agency/composio', { api_key: KEY })).status).toBe(200);
  mail.gmail.add({ id: 'c1', from: 'Ella Kundin <ella@kunde.example>', subject: 'Frage zum Angebot', text: 'Wann geht es los?', labels: ['INBOX', 'UNREAD'], threadId: 'th-ella' });
});
afterAll(() => t.close());

describe('mailboxes through Composio', () => {
  it('is offered without a Google/Microsoft app of the agency once a Composio key is set', async () => {
    const r = await t.api.get('/api/mailboxes');
    expect(r.data.providers).toMatchObject({ google: false, microsoft: false, composio: true });
  });

  it('connects a personal Gmail mailbox with its own Composio user and imports through the proxy', async () => {
    const start = await t.api.post('/api/mailboxes/composio/connect', { provider: 'google', scope: 'user', access: 'full' });
    expect(start.status, JSON.stringify(start.data)).toBe(200);
    expect(start.data.url).toMatch(/^https:\/\/connect\.composio\.dev\/link\/ca_/);
    const link = fake.reqs.find((q) => q.path === '/connected_accounts/link')!;
    // only for this person: a Composio user of its own, not the sub-account's
    expect(link.body.user_id).toBe(`gohigh:user:${me}`);
    const cb = new URL(link.body.callback_url);
    expect(cb.pathname).toBe('/mailboxes/composio/callback');
    const ca = start.data.url.split('/').pop();
    const back = await t.api.get(`${cb.pathname}${cb.search}&status=success&connected_account_id=${ca}`);
    expect(back.status).toBe(302);
    const q = new URLSearchParams((back.headers.get('location') ?? '').split('?')[1]);
    expect(q.get('oauth'), q.get('msg') ?? '').toBe('ok');
    mb = q.get('mailbox')!;
    await settle(t, mb);
    const row = t.app.db.get('SELECT * FROM mailboxes WHERE id = ?', mb);
    expect(row).toMatchObject({ scope: 'user', owner_user_id: me, address: mail.g.address, window_days: 30 });
    // no tokens of its own: Composio holds the login
    const conn = t.app.db.get('SELECT * FROM oauth_connections WHERE id = ?', row.connection_id);
    expect(conn.access_token).toBeNull();
    expect(JSON.parse(conn.settings)).toMatchObject({ via: 'composio', connected_account_id: ca, user_id: `gohigh:user:${me}` });
    // the mail arrived, and every Gmail request went through Composio's proxy
    // (a personal mailbox without routing rules keeps the mail out of the CRM: fetched, then skipped)
    expect(JSON.parse(t.app.db.get('SELECT last_result FROM mailboxes WHERE id = ?', mb).last_result)).toMatchObject({ fetched: 1 });
    expect(mail.calls(/\/messages\/c1\?format=full$/).length).toBe(1);
    expect(mail.calls(/\/messages\?labelIds=INBOX&q=after/).length).toBe(1);
    const proxied = fake.reqs.filter((x) => x.path === '/tools/execute/proxy');
    expect(proxied.length).toBeGreaterThan(1);
    expect(proxied.every((x) => x.body.endpoint.startsWith('https://gmail.googleapis.com/') && !x.body.endpoint.includes('?'))).toBe(true);
    expect(mail.reqs.every((x) => !x.url.includes('oauth2'))).toBe(true);
    // a personal mailbox is not one of the sub-account's Composio apps (the assistant never gets it)
    expect((await t.api.get('/api/composio/connections')).data).toEqual([]);
  });

  it('registers the "new mail" trigger with Composio\'s defaults and syncs when it fires', async () => {
    for (let i = 0; i < 100 && !t.app.db.get(`SELECT 1 FROM mailboxes WHERE id = ? AND json_extract(push, '$.id') IS NOT NULL`, mb); i++) await new Promise((r) => setTimeout(r, 15));
    const listed = (await t.api.get('/api/mailboxes')).data.mailboxes.find((x: any) => x.id === mb);
    expect(listed).toMatchObject({ via: 'composio', push: { active: true, kind: 'composio_trigger' } });
    const [tr] = [...fake.triggers.values()];
    expect(tr).toMatchObject({ slug: 'GMAIL_NEW_GMAIL_MESSAGE', user_id: `gohigh:user:${me}`, trigger_config: { labelIds: 'INBOX', interval: 1 } });
    // fallback check is rare: every request costs
    const next = Date.parse(t.app.db.get('SELECT next_sync_at FROM mailboxes WHERE id = ?', mb).next_sync_at);
    expect(next - Date.now()).toBeGreaterThan(20 * 60_000);

    mail.gmail.add({ id: 'c2', from: 'finn@kunde.example', subject: 'Neue Anfrage', text: 'Hallo', labels: ['INBOX', 'UNREAD'] });
    // an event for somebody else's trigger is not ours
    const other = await deliver({ id: 'e0', type: 'composio.trigger.message', metadata: { trigger_id: 'ti_nope', trigger_slug: 'GMAIL_NEW_GMAIL_MESSAGE', connected_account_id: 'ca_x', user_id: 'gohigh:user:x' }, data: {} });
    expect(other.data.mailbox).toBeUndefined();
    const hit = await deliver({ id: 'e1', type: 'composio.trigger.message', metadata: { trigger_id: tr.id, trigger_slug: 'GMAIL_NEW_GMAIL_MESSAGE', connected_account_id: tr.connected_account_id, user_id: tr.user_id }, data: { subject: 'Neue Anfrage' } });
    expect(hit).toMatchObject({ status: 200, data: { ok: true, mailbox: mb } });
    const arrived = () => mail.calls(/\/messages\/c2\?format=full$/).length > 0;
    for (let i = 0; i < 200 && !arrived(); i++) await new Promise((r) => setTimeout(r, 15));
    expect(arrived()).toBeTruthy();
    // the mail itself is not kept in the event log
    expect(t.app.db.get(`SELECT payload FROM composio_events WHERE type = 'GMAIL_NEW_GMAIL_MESSAGE' AND status = 'ok'`)?.payload ?? null).not.toContain('Neue Anfrage');
  });

  it('sends mail through the proxy (JSON body as is)', async () => {
    const api = apiFor(t.app, getMailbox(t.app, mb)!);
    const sent = await api.send({ from: { email: mail.g.address, name: 'Alex Demo' }, to: [{ email: 'finn@kunde.example', name: 'Finn' }], cc: [], bcc: [], subject: 'Re: Neue Anfrage', text: 'Gern!', html: '<p>Gern!</p>', attachments: [] });
    expect(sent.id).toBeTruthy();
    expect(mail.g.sentRaw.at(-1).parsed).toMatchObject({ subject: 'Re: Neue Anfrage' });
    const call = fake.reqs.filter((x) => x.path === '/tools/execute/proxy').at(-1)!;
    expect(call.body).toMatchObject({ method: 'POST', endpoint: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', body: { raw: expect.any(String) } });
  });

  it('asks to reconnect when the account is gone at Composio, and reconnecting keeps the mailbox', async () => {
    const conn = t.app.db.get('SELECT connection_id FROM mailboxes WHERE id = ?', mb).connection_id;
    const old = JSON.parse(t.app.db.get('SELECT settings FROM oauth_connections WHERE id = ?', conn).settings).connected_account_id;
    fake.accounts.get(old)!.status = 'EXPIRED';
    await t.app.services.mailbox.sync(mb).catch(() => undefined);
    const listed = (await t.api.get('/api/mailboxes')).data.mailboxes.find((x: any) => x.id === mb);
    expect(listed).toMatchObject({ needs_reconnect: true, status: 'reconnect' });

    const start = await t.api.post('/api/mailboxes/composio/connect', { provider: 'google', mailbox_id: mb });
    expect(start.status).toBe(200);
    const link = fake.reqs.filter((q) => q.path === '/connected_accounts/link').at(-1)!;
    expect(link.body.user_id).toBe(`gohigh:user:${me}`);
    const cb = new URL(link.body.callback_url);
    const back = await t.api.get(`${cb.pathname}${cb.search}&status=success`);
    expect(back.headers.get('location')).toContain(`mailbox=${mb}`);
    const s = JSON.parse(t.app.db.get('SELECT settings FROM oauth_connections WHERE id = ?', conn).settings);
    expect(s.connected_account_id).not.toBe(old);
    // the old account is removed at Composio (no double connection costs)
    expect(fake.accounts.has(old)).toBe(false);
    await settle(t, mb);
    expect((await t.api.get('/api/mailboxes')).data.mailboxes.find((x: any) => x.id === mb).needs_reconnect).toBe(false);
  });

  it('refuses tampered or reused callbacks and works only in the browser', async () => {
    await t.api.post('/api/mailboxes/composio/connect', { provider: 'google', scope: 'location' });
    const link = fake.reqs.filter((q) => q.path === '/connected_accounts/link').at(-1)!;
    expect(link.body.user_id).toBe(`gohigh:${t.api.location}`);
    const cb = new URL(link.body.callback_url);
    const wrong = await t.api.get(`${cb.pathname}${cb.search}&status=success&connected_account_id=ca_999`);
    expect(decodeURIComponent(wrong.headers.get('location')!)).toContain('oauth=error');
    const again = await t.api.get(`${cb.pathname}${cb.search}&status=success`);
    expect(decodeURIComponent(again.headers.get('location')!)).toContain('abgelaufen');
    const bad = await t.api.get(`/mailboxes/composio/callback?state=${cb.searchParams.get('state')!.slice(0, -3)}abc`);
    expect(bad.status).toBe(400);
    const key = (await t.api.post('/api/api-keys', { name: 'x' })).data.key;
    const viaKey = await t.api.raw('/api/mailboxes/composio/connect', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'google' }) });
    expect(viaKey.status).toBe(403);
  });

  it('disconnecting removes the trigger and the account at Composio', async () => {
    const conn = t.app.db.get('SELECT connection_id FROM mailboxes WHERE id = ?', mb).connection_id;
    const s = JSON.parse(t.app.db.get('SELECT settings FROM oauth_connections WHERE id = ?', conn).settings);
    const r = await t.api.del(`/api/mailboxes/${mb}`);
    expect(r.data).toMatchObject({ ok: true, revoked: true });
    expect(fake.accounts.has(s.connected_account_id)).toBe(false);
    expect(fake.triggers.size).toBe(0);
    expect(t.app.db.get('SELECT 1 FROM mailboxes WHERE id = ?', mb)).toBeUndefined();
  });
});

describe('the Composio fetcher', () => {
  it('sends query and extra headers as proxy parameters and returns the provider answer as a Response', async () => {
    const calls: any[] = [];
    const f = composioFetcher(
      async (p) => {
        calls.push(p);
        return p.method === 'DELETE' ? { status: 204, headers: {}, data: null } : { status: 404, headers: { 'retry-after': '7' }, data: { error: { message: 'Not Found' } } };
      },
      () => undefined,
      async () => new Response('direct'),
    );
    const r = await f('https://graph.microsoft.com/v1.0/me/messages?$top=5&$select=id', { method: 'GET', headers: { authorization: 'Bearer x', prefer: 'outlook.body-content-type="text"' } });
    expect(r.status).toBe(404);
    expect(r.headers.get('retry-after')).toBe('7');
    expect(await r.json()).toEqual({ error: { message: 'Not Found' } });
    expect(calls[0]).toEqual({ endpoint: 'https://graph.microsoft.com/v1.0/me/messages', method: 'GET', body: undefined, parameters: [{ name: '$top', value: '5', type: 'query' }, { name: '$select', value: 'id', type: 'query' }, { name: 'prefer', value: 'outlook.body-content-type="text"', type: 'header' }] });
    expect((await f('https://graph.microsoft.com/v1.0/me/messages/1', { method: 'DELETE' })).status).toBe(204);
    // pre-signed upload URLs are not the mail API: straight there
    expect(await (await f('https://upload.example/session/1', { method: 'PUT' })).text()).toBe('direct');
  });
});
