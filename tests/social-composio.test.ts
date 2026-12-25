import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { retry } from '../server/services/composio.js';
import { findKey, findList, SOCIAL_DRIVERS } from '../server/services/social-composio.js';

/**
 * Social Planner through Composio (docs/social-planner.md#composio): no Postiz needed. A fake Composio answers the
 * platform actions, so the whole path runs: connect a Facebook page → channel in the planner → post now (published
 * here) → schedule and delete → a refusal becomes an error that "Publish now" repairs.
 */

type T = Awaited<ReturnType<typeof startTestApp>>;
const KEY = 'ak_agency_test_key_0001';

function fakeComposio() {
  const accounts = new Map<string, any>();
  const authConfigs: any[] = [];
  const executed: { slug: string; body: any }[] = [];
  const s = {
    refuse: '',
    result: (slug: string): any => {
      if (slug === 'FACEBOOK_LIST_MANAGED_PAGES') return { data: [{ id: 'p1', name: 'Bäckerei Sonne', picture: { data: { url: 'https://img.example/p1.png' } } }] };
      if (slug === 'INSTAGRAM_GET_USER_INFO') return { id: 'ig1', username: 'baeckerei' };
      if (slug === 'FACEBOOK_CREATE_POST') return { id: 'p1_99' };
      return {};
    },
  };
  let n = 0;
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  const err = (status: number, message: string) => json({ error: { message, code: status, slug: 'x', status } }, status);
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/api/v3.1', '');
    const method = String(init.method ?? 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    let m: RegExpMatchArray | null;
    if (method === 'GET' && (m = path.match(/^\/toolkits\/([\w-]+)$/))) {
      const name = m[1][0].toUpperCase() + m[1].slice(1);
      return json({ slug: m[1], name, meta: { logo: `https://logos.composio.dev/api/${m[1]}`, description: '', categories: [], tools_count: 1, triggers_count: 0 }, auth_schemes: ['OAUTH2'], composio_managed_auth_schemes: ['OAUTH2'], no_auth: false });
    }
    if (method === 'GET' && path === '/auth_configs') return json({ items: authConfigs.filter((a) => a.toolkit.slug === url.searchParams.get('toolkit_slug')) });
    if (method === 'POST' && path === '/auth_configs') {
      const a = { id: `ac_${++n}`, toolkit: { slug: body.toolkit.slug }, is_composio_managed: true, status: 'ENABLED' };
      authConfigs.push(a);
      return json({ auth_config: { id: a.id } }, 201);
    }
    if (method === 'POST' && path === '/connected_accounts/link') {
      const ac = authConfigs.find((a) => a.id === body.auth_config_id)!;
      const id = `ca_${++n}`;
      accounts.set(id, { id, toolkit: { slug: ac.toolkit.slug }, status: 'ACTIVE', status_reason: '', user_id: body.user_id, callback: body.callback_url });
      return json({ redirect_url: `https://connect.composio.dev/link/${id}`, connected_account_id: id }, 201);
    }
    if ((m = path.match(/^\/connected_accounts\/(ca_\w+)$/))) {
      const a = accounts.get(m[1]);
      return a ? json(a) : err(404, 'Connected account not found');
    }
    if (method === 'GET' && (m = path.match(/^\/tools\/(\w+)$/))) {
      const tk = m[1].split('_')[0].toLowerCase();
      return json({ slug: m[1], name: m[1], toolkit: { slug: tk, name: tk }, input_parameters: { type: 'object', properties: {} }, no_auth: false });
    }
    if (method === 'POST' && (m = path.match(/^\/tools\/execute\/(\w+)$/))) {
      executed.push({ slug: m[1], body });
      if (s.refuse && m[1] === s.refuse) return json({ successful: false, data: {}, error: 'Page token expired', log_id: 'l' });
      return json({ successful: true, data: s.result(m[1]), error: null, log_id: 'l' });
    }
    return err(404, `fake: ${method} ${path}`);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, executed, accounts, s };
}

let t: T;
let fake: ReturnType<typeof fakeComposio>;

async function connect(toolkit: string) {
  const r = await t.api.post(`/api/social/composio/connect/${toolkit}`, {});
  expect(r.status, JSON.stringify(r.data)).toBe(200);
  const ca = r.data.url.split('/').pop();
  const cb = new URL(fake.accounts.get(ca).callback);
  const back = await t.api.get(`${cb.pathname}${cb.search}&status=success&connected_account_id=${ca}`);
  expect(back.status).toBe(302);
  return new URL(back.headers.get('location') ?? '', 'http://x');
}

async function until<V>(fn: () => V, ok: (v: V) => boolean) {
  for (let i = 0; i < 200; i++) {
    const v = fn();
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  return fn();
}

const composioChannel = async () => (await t.api.get('/api/social')).data.channels.find((c: any) => c.identifier === 'facebook');

beforeAll(async () => {
  retry.ms = 1;
  t = await startTestApp();
  await t.setup();
  fake = fakeComposio();
  t.app.services.composioFetch = fake.fetch;
});
afterAll(() => t.close());

describe('drivers (pure)', () => {
  it('find ids and lists wherever Composio nests them', () => {
    expect(findKey({ data: { response_data: { id: 'x1' } } }, ['id'])).toBe('x1');
    expect(findKey({ a: 1 }, ['id'])).toBeUndefined();
    expect(findList({ data: { data: [{ id: 'a' }, { id: 'b' }] } }, 'id')).toHaveLength(2);
    expect(SOCIAL_DRIVERS.instagram.needsImage).toBe(true);
    expect(SOCIAL_DRIVERS.linkedin.maxImages).toBe(0);
  });
});

describe('Social Planner through Composio', () => {
  it('stays "not set up" without Postiz and without a Composio key', async () => {
    const r = await t.api.get('/api/social');
    expect(r.data).toMatchObject({ configured: false, channels: [], composio: null });
  });

  it('offers LinkedIn, Facebook and Instagram once a Composio key is set', async () => {
    expect((await t.api.put('/api/agency/composio', { api_key: KEY })).status).toBe(200);
    const r = await t.api.get('/api/social');
    expect(r.data.configured).toBe(true);
    expect(r.data.composio.connectable.map((c: any) => c.toolkit).sort()).toEqual(['facebook', 'instagram', 'linkedin']);
    expect((await t.api.post('/api/social/composio/connect/slack', {})).status).toBe(400);
  });

  it('connects a Facebook account, comes back to the planner and lists the page as a channel', async () => {
    const back = await connect('facebook');
    expect(back.pathname).toBe('/app/social');
    expect(back.searchParams.get('composio')).toBe('ok');
    const ch = await composioChannel();
    expect(ch).toMatchObject({ name: 'Bäckerei Sonne', via: 'composio', picture: 'https://img.example/p1.png', disabled: false });
    expect(ch.id).toMatch(/^cx:/);
  });

  it('publishes a post now, checks the limits first, schedules and deletes', async () => {
    const ch = await composioChannel();
    const tooLong = await t.api.post('/api/social/posts', { integration_ids: [ch.id], content: 'x'.repeat(63_001), type: 'now' });
    expect(tooLong.status).toBe(400);

    const now = await t.api.post('/api/social/posts', { integration_ids: [ch.id], content: 'Frische Brötchen ab 7 Uhr', type: 'now' });
    expect(now.status, JSON.stringify(now.data)).toBe(200);
    const row = await until(
      () => t.app.db.get("SELECT * FROM social_composio_posts WHERE content = 'Frische Brötchen ab 7 Uhr'"),
      (r) => r?.state === 'PUBLISHED',
    );
    expect(row).toMatchObject({ state: 'PUBLISHED', release_url: 'https://www.facebook.com/p1_99' });
    expect(fake.executed.find((x) => x.slug === 'FACEBOOK_CREATE_POST')?.body.arguments).toMatchObject({ page_id: 'p1', message: 'Frische Brötchen ab 7 Uhr' });
    // already out: deleting it is done on the platform
    expect((await t.api.del(`/api/social/posts/${row.id}`)).status).toBe(400);

    const later = new Date(Date.now() + 86_400_000).toISOString();
    expect((await t.api.post('/api/social/posts', { integration_ids: [ch.id], content: 'Morgen: Kuchen', type: 'schedule', date: later })).status).toBe(200);
    const list = await t.api.get(`/api/social/posts?from=${new Date(Date.now() - 3_600_000).toISOString()}&to=${new Date(Date.now() + 2 * 86_400_000).toISOString()}`);
    const planned = list.data.find((p: any) => p.content === 'Morgen: Kuchen');
    expect(planned).toMatchObject({ state: 'QUEUE', via: 'composio', integration: { name: 'Bäckerei Sonne' } });
    expect((await t.api.del(`/api/social/posts/${planned.id}`)).status).toBe(200);
    expect(t.app.db.get('SELECT 1 FROM social_composio_posts WHERE id = ?', planned.id)).toBeUndefined();
  });

  it('a refusal becomes an error with the reason; "Publish now" sends it again', async () => {
    const ch = await composioChannel();
    fake.s.refuse = 'FACEBOOK_CREATE_POST';
    await t.api.post('/api/social/posts', { integration_ids: [ch.id], content: 'Heute geschlossen', type: 'now' });
    const row = await until(
      () => t.app.db.get("SELECT * FROM social_composio_posts WHERE content = 'Heute geschlossen'"),
      (r) => r?.state === 'ERROR',
    );
    expect(row.error).toBe('Page token expired');
    fake.s.refuse = '';
    expect((await t.api.post(`/api/social/posts/${row.id}/publish`, {})).status).toBe(200);
    const again = await until(
      () => t.app.db.get('SELECT * FROM social_composio_posts WHERE id = ?', row.id),
      (r) => r?.state === 'PUBLISHED',
    );
    expect(again.state).toBe('PUBLISHED');
  });

  it('Instagram needs an image (the message follows the app language)', async () => {
    await connect('instagram');
    const ch = (await t.api.get('/api/social')).data.channels.find((c: any) => c.identifier === 'instagram');
    expect(ch).toMatchObject({ name: '@baeckerei' });
    const r = await t.api.post('/api/social/posts', { integration_ids: [ch.id], content: 'Ohne Bild', type: 'now' }, { 'x-pghl-lang': 'en' });
    expect(r.status).toBe(400);
    expect(r.data.error).toBe('Instagram needs an image');
  });
});
