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
  const stored: { key: string; type: string; size: number }[] = [];
  const s = {
    refuse: '',
    quota: '',
    tiktokLevels: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'],
    result: (slug: string, body: any): any => {
      const a = body?.arguments ?? {};
      if (slug === 'FACEBOOK_LIST_MANAGED_PAGES') return { data: [{ id: 'p1', name: 'Bäckerei Sonne', picture: { data: { url: 'https://img.example/p1.png' } } }] };
      if (slug === 'INSTAGRAM_GET_USER_INFO') return { id: 'ig1', username: 'baeckerei' };
      if (slug === 'FACEBOOK_CREATE_POST') return { id: 'p1_99' };
      // Two LinkedIn logins: the person depends on the connected account the call names.
      if (slug === 'LINKEDIN_GET_MY_INFO') return body.connected_account_id === accountsByToolkit('linkedin')[0] ? { sub: 'pA', name: 'Profil Eins' } : { sub: 'pB', name: 'Profil Zwei' };
      if (slug === 'LINKEDIN_GET_COMPANY_INFO') {
        if (body.connected_account_id !== accountsByToolkit('linkedin')[0]) throw Object.assign(new Error('no org'), { refuse: true });
        if (a.start === 0) return { response_data: { id: 'urn:li:organization:11', localizedName: 'Firma Eins' } };
        if (a.start === 1) return { response_data: { id: 'urn:li:organization:22', localizedName: 'Firma Zwei' } };
        throw Object.assign(new Error('no more'), { refuse: true });
      }
      if (slug === 'LINKEDIN_CREATE_LINKED_IN_POST') return { headers: { 'x-restli-id': 'urn:li:share:777' } };
      if (slug === 'TWITTER_USER_LOOKUP_ME') return { data: { id: '42', username: 'baeckerei_x', name: 'Bäckerei' } };
      if (slug === 'TWITTER_UPLOAD_MEDIA') return { data: { id: '9001', media_key: '3_9001' } };
      if (slug === 'TWITTER_CREATION_OF_A_POST') return { data: { id: String(100 + executed.filter((x) => x.slug === slug).length), text: a.text } };
      if (slug === 'THREADS_GET_MY_PROFILE') return { id: 't1', username: 'baeckerei_t' };
      if (slug === 'THREADS_CREATE_POST') return { id: 'tp1', permalink: 'https://www.threads.net/@baeckerei_t/post/abc' };
      if (slug === 'YOUTUBE_LIST_CHANNELS') return { items: [{ kind: 'youtube#channel', id: 'UC1', snippet: { title: 'Bäckerei TV', thumbnails: { default: { url: 'https://yt.example/c.png' } } } }] };
      if (slug === 'YOUTUBE_UPLOAD_VIDEO') return { response_data: { id: 'vid123' } };
      if (slug === 'TIKTOK_GET_USER_STATS') return { data: { user: { open_id: 'oid1', display_name: 'Bäckerei', username: 'baeckerei_tt' } } };
      if (slug === 'TIKTOK_QUERY_CREATOR_INFO') return { data: { privacy_level_options: s.tiktokLevels } };
      if (slug === 'TIKTOK_UPLOAD_VIDEO') return { publish_id: 'v_pub_1' };
      return {};
    },
  };
  const accountsByToolkit = (tk: string) => [...accounts.values()].filter((x) => x.toolkit.slug === tk).map((x) => x.id);
  let n = 0;
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  const err = (status: number, message: string) => json({ error: { message, code: status, slug: 'x', status } }, status);
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    // The presigned storage URL Composio hands out for files.
    if (url.host === 'storage.fake') {
      const b = init.body as Uint8Array;
      stored.push({ key: url.pathname.slice(1), type: String((init.headers as any)?.['content-type'] ?? ''), size: b?.length ?? 0 });
      return new Response('', { status: 200 });
    }
    const path = url.pathname.replace('/api/v3.1', '');
    const method = String(init.method ?? 'GET').toUpperCase();
    const body = init.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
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
      if (method === 'DELETE' && a) accounts.delete(m[1]);
      return a ? json(a) : err(404, 'Connected account not found');
    }
    if (method === 'GET' && (m = path.match(/^\/tools\/(\w+)$/))) {
      const tk = m[1].split('_')[0].toLowerCase();
      return json({ slug: m[1], name: m[1], toolkit: { slug: tk, name: tk }, input_parameters: { type: 'object', properties: {} }, no_auth: false });
    }
    if (method === 'POST' && path === '/files/upload/request') {
      const key = `projects/p1/requests/${body.toolkit_slug}/${body.tool_slug}/${body.filename}`;
      return json({ id: `rf_${++n}`, key, new_presigned_url: `https://storage.fake/${key}?sig=1`, type: 'new', metadata: { storage_backend: 's3' } });
    }
    if (method === 'POST' && (m = path.match(/^\/tools\/execute\/(\w+)$/))) {
      executed.push({ slug: m[1], body });
      if (s.refuse && m[1] === s.refuse) return json({ successful: false, data: {}, error: 'Page token expired', log_id: 'l' });
      if (s.quota && m[1] === s.quota) return json({ successful: false, data: {}, error: '{"error": {"code": 403, "errors": [{"domain": "youtube.quota", "reason": "quotaExceeded"}]}}', log_id: 'l' });
      try {
        return json({ successful: true, data: s.result(m[1], body), error: null, log_id: 'l' });
      } catch (e) {
        return json({ successful: false, data: {}, error: (e as Error).message, log_id: 'l' });
      }
    }
    return err(404, `fake: ${method} ${path}`);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, executed, accounts, stored, s, accountsByToolkit };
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
  // Our own media (uploads, Library videos) as the publisher fetches them.
  t.app.services.socialMediaFetch = (async (u: string) => new Response(new Uint8Array(/\.mp4/.test(String(u)) ? 2048 : 512), { status: 200, headers: { 'content-type': /\.mp4/.test(String(u)) ? 'video/mp4' : 'image/png' } })) as unknown as typeof fetch;
});
afterAll(() => t.close());

describe('drivers (pure)', () => {
  it('find ids and lists wherever Composio nests them', () => {
    expect(findKey({ data: { response_data: { id: 'x1' } } }, ['id'])).toBe('x1');
    expect(findKey({ a: 1 }, ['id'])).toBeUndefined();
    expect(findList({ data: { data: [{ id: 'a' }, { id: 'b' }] } }, 'id')).toHaveLength(2);
    expect(SOCIAL_DRIVERS.instagram.needsImage).toBe(true);
    expect(SOCIAL_DRIVERS.linkedin.maxImages).toBe(4);
    expect(Object.keys(SOCIAL_DRIVERS).sort()).toEqual(['facebook', 'instagram', 'linkedin', 'threads', 'tiktok', 'twitter', 'youtube']);
    expect(SOCIAL_DRIVERS.youtube.needsVideo && SOCIAL_DRIVERS.tiktok.needsVideo).toBe(true);
  });
});

describe('Social Planner through Composio', () => {
  it('stays "not set up" without Postiz and without a Composio key', async () => {
    const r = await t.api.get('/api/social');
    expect(r.data).toMatchObject({ configured: false, channels: [], composio: null });
  });

  it('offers all seven platforms once a Composio key is set', async () => {
    expect((await t.api.put('/api/agency/composio', { api_key: KEY })).status).toBe(200);
    const r = await t.api.get('/api/social');
    expect(r.data.configured).toBe(true);
    expect(r.data.composio.connectable.map((c: any) => c.toolkit).sort()).toEqual(['facebook', 'instagram', 'linkedin', 'threads', 'tiktok', 'twitter', 'youtube']);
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

  const chans = async () => (await t.api.get('/api/social?fresh=1')).data.channels as any[];
  const published = (content: string) => until(() => t.app.db.get('SELECT * FROM social_composio_posts WHERE content = ?', content), (r) => r?.state === 'PUBLISHED' || r?.state === 'ERROR');
  const uploadImage = async () => (await t.api.post('/api/uploads', { name: 'brot.png', data: `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64')}` })).data;

  it('connects two LinkedIn accounts: every profile and every company page is its own channel', async () => {
    await connect('linkedin');
    await connect('linkedin');
    const li = (await chans()).filter((c) => c.identifier === 'linkedin');
    expect(li.map((c) => c.name).sort()).toEqual(['Firma Eins', 'Firma Zwei', 'Profil Eins', 'Profil Zwei']);
    expect(new Set(li.map((c) => c.id.split(':')[1])).size).toBe(2);
    // Each account's lookup ran as that account.
    const me = fake.executed.filter((x) => x.slug === 'LINKEDIN_GET_MY_INFO').map((x) => x.body.connected_account_id);
    expect(new Set(me)).toEqual(new Set(fake.accountsByToolkit('linkedin')));
  });

  it('posts with images to the second LinkedIn account, as that account', async () => {
    const two = (await chans()).find((c) => c.name === 'Profil Zwei');
    const img = await uploadImage();
    expect(img.id, JSON.stringify(img)).toBeTruthy();
    const r = await t.api.post('/api/social/posts', { integration_ids: [two.id], content: 'Neues Brot mit Bild', type: 'now', upload_ids: [img.id] });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    const row = await published('Neues Brot mit Bild');
    expect(row, row?.error).toMatchObject({ state: 'PUBLISHED', release_url: 'https://www.linkedin.com/feed/update/urn:li:share:777/' });
    const call = fake.executed.filter((x) => x.slug === 'LINKEDIN_CREATE_LINKED_IN_POST').pop()!;
    expect(call.body.connected_account_id).toBe(fake.accountsByToolkit('linkedin')[1]);
    expect(call.body.arguments).toMatchObject({ author: 'urn:li:person:pB', commentary: 'Neues Brot mit Bild', images: [{ name: expect.stringMatching(/\.png$/), mimetype: 'image/png', s3key: expect.stringContaining('LINKEDIN_CREATE_LINKED_IN_POST') }] });
    expect(fake.stored.some((f) => f.key === call.body.arguments.images[0].s3key && f.size === 512)).toBe(true);
  });

  it('X: images become media ids, a thread answers part by part', async () => {
    await connect('twitter');
    const x = (await chans()).find((c) => c.identifier === 'x');
    expect(x).toMatchObject({ name: '@baeckerei_x', limit: 280 });
    expect((await t.api.post('/api/social/posts', { integration_ids: [x.id], content: 'y'.repeat(281), type: 'now' })).status).toBe(400);
    const img = await uploadImage();
    await t.app.services.socialPost(t.api.location, { integrationIds: [x.id], content: 'Teil eins', thread: ['Teil zwei'], type: 'now', uploadIds: [img.id] });
    const row = await published('Teil eins');
    expect(row.state, row.error).toBe('PUBLISHED');
    const posts = fake.executed.filter((p) => p.slug === 'TWITTER_CREATION_OF_A_POST').slice(-2);
    expect(posts[0].body.arguments).toMatchObject({ text: 'Teil eins', media_media_ids: ['9001'] });
    expect(posts[1].body.arguments).toMatchObject({ text: 'Teil zwei', reply_in_reply_to_tweet_id: row.remote_id });
    expect(row.release_url).toBe(`https://x.com/i/web/status/${row.remote_id}`);
  });

  it('YouTube and TikTok need a video; a Library video goes up as a file', async () => {
    await connect('youtube');
    await connect('tiktok');
    await connect('threads');
    const all = await chans();
    const yt = all.find((c) => c.identifier === 'youtube');
    const tt = all.find((c) => c.identifier === 'tiktok');
    const th = all.find((c) => c.identifier === 'threads');
    expect(yt).toMatchObject({ name: 'Bäckerei TV', video: true, supported: false });
    expect(tt).toMatchObject({ name: '@baeckerei_tt', video: true, supported: false });
    const noVideo = await t.api.post('/api/social/posts', { integration_ids: [yt.id], content: 'Ohne Video', type: 'now' }, { 'x-pghl-lang': 'en' });
    expect(noVideo.status).toBe(400);
    expect(noVideo.data.error).toBe('YouTube needs a video');

    const lib = await t.api.post('/api/library-files', { name: 'Ofenfrisch.mp4', data: Buffer.alloc(64).toString('base64') });
    expect(lib.status, JSON.stringify(lib.data)).toBe(200);
    const libId = lib.data.id ?? lib.data.file?.id;
    // Facebook pages take no video here: refused before anything is posted.
    const fb = all.find((c) => c.identifier === 'facebook');
    expect((await t.api.post('/api/social/posts', { integration_ids: [yt.id, fb.id], content: 'Video #frisch #brot', type: 'now', library_video_id: libId })).status).toBe(400);

    fake.s.tiktokLevels = ['SELF_ONLY'];
    const r = await t.api.post('/api/social/posts', { integration_ids: [yt.id, tt.id, th.id], content: 'Video #frisch #brot', type: 'now', library_video_id: libId });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    const rows = await until(
      () => t.app.db.all("SELECT * FROM social_composio_posts WHERE content = 'Video #frisch #brot'"),
      (l) => l.length === 3 && l.every((x: any) => x.state === 'PUBLISHED' || x.state === 'ERROR'),
    );
    const by = (tk: string) => rows.find((x: any) => x.toolkit === tk);
    expect(by('youtube'), by('youtube')?.error).toMatchObject({ state: 'PUBLISHED', release_url: 'https://youtu.be/vid123' });
    const up = fake.executed.filter((x) => x.slug === 'YOUTUBE_UPLOAD_VIDEO').pop()!.body.arguments;
    expect(up).toMatchObject({ title: 'Ofenfrisch', description: 'Video #frisch #brot', tags: ['frisch', 'brot'], privacyStatus: 'public', videoFilePath: { mimetype: 'video/mp4', s3key: expect.stringContaining('YOUTUBE_UPLOAD_VIDEO') } });
    // TikTok allowed only "only me": published that way, with a note.
    expect(by('tiktok')).toMatchObject({ state: 'PUBLISHED', remote_id: 'v_pub_1' });
    expect(by('tiktok').error).toContain('nur für dich sichtbar');
    expect(fake.executed.filter((x) => x.slug === 'TIKTOK_UPLOAD_VIDEO').pop()!.body.arguments).toMatchObject({ privacy_level: 'SELF_ONLY', publish: true, caption: 'Video #frisch #brot' });
    // Threads takes the video by its public link.
    expect(by('threads')).toMatchObject({ state: 'PUBLISHED', release_url: 'https://www.threads.net/@baeckerei_t/post/abc' });
    expect(fake.executed.filter((x) => x.slug === 'THREADS_CREATE_POST').pop()!.body.arguments).toMatchObject({ media_type: 'VIDEO', video_url: expect.stringContaining('/library-files/'), user_id: 't1' });
  });
  it('the same LinkedIn profile signed in twice shows once; removing it disconnects both sign-ins and their scheduled posts', async () => {
    await connect('linkedin'); // a third sign-in that reaches "Profil Zwei" again
    const li = (await chans()).filter((c) => c.identifier === 'linkedin');
    expect(li.map((c) => c.name).sort()).toEqual(['Firma Eins', 'Firma Zwei', 'Profil Eins', 'Profil Zwei']);
    const zwei = li.find((c) => c.name === 'Profil Zwei');
    const twins = fake.accountsByToolkit('linkedin').slice(1);
    expect(twins).toHaveLength(2);
    const later = new Date(Date.now() + 86400_000).toISOString();
    expect((await t.api.post('/api/social/posts', { integration_ids: [zwei.id], content: 'Morgen frisch', type: 'schedule', date: later })).status).toBe(200);

    const r = await t.api.del(`/api/social/channels/${encodeURIComponent(zwei.id)}`);
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.removed).toEqual(['Profil Zwei']);
    // Both sign-ins are gone at Composio and here; the other account stays.
    for (const ca of twins) expect(fake.accounts.has(ca)).toBe(false);
    expect((await chans()).filter((c) => c.identifier === 'linkedin').map((c) => c.name).sort()).toEqual(['Firma Eins', 'Firma Zwei', 'Profil Eins']);
    expect(t.app.db.get("SELECT COUNT(*) AS n FROM social_composio_posts WHERE content = 'Morgen frisch'").n).toBe(0);
    // Published posts stay in the history.
    expect(t.app.db.get("SELECT COUNT(*) AS n FROM social_composio_posts WHERE state = 'PUBLISHED' AND toolkit = 'linkedin'").n).toBeGreaterThan(0);
    // An unknown channel is not found; a Postiz channel is removed in Postiz.
    expect((await t.api.del('/api/social/channels/cx%3Anope%3Ax')).status).toBe(404);
    expect((await t.api.del('/api/social/channels/abc123')).status).toBe(400);
  });
  it('a sign-in whose platform is over its daily quota shows with a warning, cannot be posted to and can be removed', async () => {
    fake.s.quota = 'YOUTUBE_LIST_CHANNELS';
    try {
      await connect('youtube');
      const yt = (await chans()).filter((c) => c.identifier === 'youtube');
      const waiting = yt.find((c) => c.problem);
      expect(waiting).toMatchObject({ problem: 'quota', disabled: true, name: expect.stringMatching(/^youtube$/i) });
      expect(yt.some((c) => c.name === 'Bäckerei TV' && !c.problem)).toBe(true);
      const tries = fake.executed.filter((x) => x.slug === 'YOUTUBE_LIST_CHANNELS').length;
      // Ordinary page loads don't ask again right away.
      await t.api.get('/api/social');
      expect(fake.executed.filter((x) => x.slug === 'YOUTUBE_LIST_CHANNELS').length).toBe(tries);
      expect((await t.api.post('/api/social/posts', { integration_ids: [waiting.id], content: 'Hallo', type: 'now', library_video_id: 'x' })).status).toBe(400);
      const r = await t.api.del(`/api/social/channels/${encodeURIComponent(waiting.id)}`);
      expect(r.status, JSON.stringify(r.data)).toBe(200);
      expect(r.data.removed).toEqual(['Youtube']);
      const after = (await chans()).filter((c) => c.identifier === 'youtube');
      expect(after.map((c) => c.name)).toEqual(['Bäckerei TV']);
    } finally {
      fake.s.quota = '';
    }
  });
});
