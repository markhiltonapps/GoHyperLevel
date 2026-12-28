import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/**
 * Social Planner through Post for Me (docs/social-planner.md#channels-through-post-for-me): one sign-in per platform,
 * no developer apps. A fake Post for Me API answers everything – nothing reaches the real service or a real account.
 * Path: agency key → connect link tagged with the sub-account → accounts show as channels (only this sub-account's) →
 * post now / schedule / draft → results become Published or Error → delete, publish now, refused cases.
 */

type T = Awaited<ReturnType<typeof startTestApp>>;
const KEY = 'pfm_test_key_0001';

function fakePostForMe() {
  const accounts: any[] = [];
  const posts: any[] = [];
  const results: any[] = [];
  const calls: { method: string; path: string; query: URLSearchParams; body: any; auth: string }[] = [];
  let n = 0;
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  const page = (list: any[], q: URLSearchParams) => {
    const off = Number(q.get('offset') ?? 0);
    const lim = Number(q.get('limit') ?? 50);
    return json({ data: list.slice(off, off + lim), meta: { total: list.length, offset: off, limit: lim, next: off + lim < list.length ? 'more' : null } });
  };
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    const auth = String((init.headers as any)?.authorization ?? '');
    const path = url.pathname.replace(/^\/v1/, '');
    calls.push({ method, path, query: url.searchParams, body, auth });
    if (url.host !== 'api.postforme.dev') return json({ message: 'wrong host' }, 500);
    if (auth !== `Bearer ${KEY}`) return json({ message: 'Unauthorized', statusCode: 401 }, 401);
    let m: RegExpMatchArray | null;
    if (method === 'POST' && path === '/social-accounts/auth-url') return json({ url: `https://connect.fake/${body.platform}?ext=${body.external_id}`, platform: body.platform });
    if (method === 'GET' && path === '/social-accounts') {
      const ext = url.searchParams.getAll('external_id');
      return page(accounts.filter((a) => !ext.length || ext.includes(a.external_id)), url.searchParams);
    }
    if (method === 'DELETE' && (m = path.match(/^\/social-accounts\/([^/]+)$/))) {
      const a = accounts.find((x) => x.id === m![1]);
      if (!a) return json({ message: 'Not found', statusCode: 404 }, 404);
      accounts.splice(accounts.indexOf(a), 1);
      return json({ success: true });
    }
    if (method === 'GET' && path === '/social-posts') {
      const ids = url.searchParams.getAll('social_account_id');
      return page(posts.filter((p) => p.social_accounts.some((a: any) => ids.includes(a.id))), url.searchParams);
    }
    if (method === 'POST' && path === '/social-posts') {
      const accs = body.social_accounts.map((id: string) => accounts.find((a) => a.id === id));
      if (accs.some((a: any) => !a)) return json({ message: ['social_accounts must exist'], statusCode: 400 }, 400);
      const p = { id: `sp_${++n}`, external_id: null, caption: body.caption, status: body.isDraft ? 'draft' : body.scheduled_at ? 'scheduled' : 'processing', scheduled_at: body.scheduled_at ?? null, platform_configurations: body.platform_configurations ?? null, account_configurations: null, media: body.media ?? [], social_accounts: accs, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      posts.push(p);
      return json(p);
    }
    if ((m = path.match(/^\/social-posts\/([^/]+)$/))) {
      const p = posts.find((x) => x.id === m![1]);
      if (!p) return json({ message: 'Post not found', statusCode: 404 }, 404);
      if (method === 'GET') return json(p);
      if (method === 'DELETE') {
        posts.splice(posts.indexOf(p), 1);
        return json({ success: true });
      }
      if (method === 'PUT') {
        Object.assign(p, { caption: body.caption, media: body.media ?? [], scheduled_at: body.scheduled_at ?? null, status: body.isDraft ? 'draft' : body.scheduled_at ? 'scheduled' : 'processing' });
        return json(p);
      }
    }
    if (method === 'GET' && path === '/social-post-results') {
      const ids = url.searchParams.getAll('social_account_id');
      return page(results.filter((r) => ids.includes(r.social_account_id)), url.searchParams);
    }
    return json({ message: `fake: ${method} ${path}`, statusCode: 404 }, 404);
  }) as unknown as typeof globalThis.fetch;
  /** Post for Me processed a post: success with a link, or a refusal. */
  const process = (postId: string, ok: boolean, error = 'Media is too large') => {
    const p = posts.find((x) => x.id === postId)!;
    p.status = 'processed';
    results.push({ id: `spr_${++n}`, post_id: p.id, social_account_id: p.social_accounts[0].id, success: ok, error: ok ? null : error, details: {}, platform_data: ok ? { id: 'remote1', url: `https://social.example/${p.id}` } : {}, media: [] });
  };
  const addAccount = (a: Partial<any> & { platform: string; external_id: string }) => {
    const acc = { id: `spc_${++n}`, username: 'baeckerei', user_id: 'u1', profile_photo_url: 'https://img.example/a.png', access_token: '', refresh_token: '', access_token_expires_at: null, refresh_token_expires_at: null, status: 'connected', metadata: {}, ...a };
    accounts.push(acc);
    return acc;
  };
  return { fetch, calls, accounts, posts, results, process, addAccount };
}

let t: T;
let fake: ReturnType<typeof fakePostForMe>;
let loc = '';
let other = '';

const social = async () => (await t.api.get('/api/social?refresh=1')).data;
const channel = async (platform: string) => (await social()).channels.find((c: any) => c.via === 'postforme' && c.identifier === platform);
const list = async () => (await t.api.get(`/api/social/posts?refresh=1&from=${new Date(Date.now() - 864e5).toISOString()}&to=${new Date(Date.now() + 20 * 864e5).toISOString()}`)).data as any[];

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  loc = t.api.location;
  other = (await t.api.post('/api/locations', { name: 'Zweite Firma' })).data.id;
  fake = fakePostForMe();
  t.app.services.postformeFetch = fake.fetch;
});
afterAll(() => t.close());

describe('Social Planner through Post for Me', () => {
  it('stays "not set up" without a key and refuses a wrong key', async () => {
    expect((await social()).configured).toBe(false);
    expect((await t.api.post('/api/social/postforme/connect/x', {})).status).toBe(409);
    const bad = await t.api.put('/api/agency/postforme', { api_key: 'wrong_key' });
    expect(bad.status).toBe(502);
    expect((await t.api.get('/api/agency/postforme')).data.key_set).toBe(false);
  });

  it('saves the key sealed, shows the redirect address and offers eight platforms', async () => {
    const r = await t.api.put('/api/agency/postforme', { api_key: KEY });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data).toMatchObject({ key_set: true, source: 'agency', hint: '…0001' });
    expect(r.data.callback_url).toMatch(/\/postforme\/callback$/);
    // Stored sealed, never in plain text.
    expect(JSON.stringify(t.app.db.get(`SELECT value FROM agency_settings WHERE key = 'postforme'`))).not.toContain(KEY);
    const s = await social();
    expect(s.configured).toBe(true);
    expect(s.postforme.connectable.map((c: any) => c.platform).sort()).toEqual(['bluesky', 'facebook', 'instagram', 'linkedin', 'threads', 'tiktok', 'x', 'youtube']);
  });

  it('the sign-in link is tagged with the sub-account; the way back lands in the planner', async () => {
    const r = await t.api.post('/api/social/postforme/connect/linkedin', {});
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.url).toBe(`https://connect.fake/linkedin?ext=${loc}`);
    const call = fake.calls.filter((c) => c.path === '/social-accounts/auth-url').pop()!;
    expect(call.body).toMatchObject({ platform: 'linkedin', external_id: loc, platform_data: { linkedin: { connection_type: 'organization' } } });
    expect((await t.api.post('/api/social/postforme/connect/myspace', {})).status).toBe(400);

    const ok = await t.api.raw('/postforme/callback?provider=linkedin&projectId=p1&isSuccess=true&accountIds=spc_1', { redirect: 'manual' });
    expect(ok.status).toBe(302);
    expect(ok.headers.get('location')).toBe('/app/social?postforme=ok&app=linkedin');
    const taken = await t.api.raw('/postforme/callback?provider=x&isSuccess=false&accountIds=&error=External+Id+already+exists+for+account+acc_9', { redirect: 'manual' });
    expect(taken.headers.get('location')).toBe('/app/social?postforme=error&app=x&msg=taken');
  });

  it("lists only this sub-account's accounts as channels, several per platform", async () => {
    fake.addAccount({ platform: 'linkedin', external_id: loc, username: 'Firma Eins', metadata: { display_name: 'Firma Eins' } });
    fake.addAccount({ platform: 'linkedin', external_id: loc, username: 'Profil Zwei', metadata: { display_name: 'Profil Zwei' } });
    fake.addAccount({ platform: 'x', external_id: loc, username: 'baeckerei_x' });
    fake.addAccount({ platform: 'youtube', external_id: loc, username: 'baeckereitv', metadata: { display_name: 'Bäckerei TV' } });
    fake.addAccount({ platform: 'instagram', external_id: loc, username: 'baeckerei_ig' });
    fake.addAccount({ platform: 'x', external_id: other, username: 'fremd_x' });
    const s = await social();
    const pf = s.channels.filter((c: any) => c.via === 'postforme');
    expect(pf.map((c: any) => c.name).sort()).toEqual(['@baeckerei_ig', '@baeckerei_x', 'Bäckerei TV', 'Firma Eins', 'Profil Zwei']);
    expect(pf.find((c: any) => c.identifier === 'youtube')).toMatchObject({ supported: false, video: true, limit: 5000 });
    expect(pf.find((c: any) => c.identifier === 'x')).toMatchObject({ limit: 280, supported: true });
    // The other sub-account's X account is not offered, and cannot be posted to.
    const foreign = fake.accounts.find((a) => a.external_id === other)!;
    const r = await t.api.post('/api/social/posts', { integration_ids: [`pf:${foreign.id}`], content: 'Hallo', type: 'now' });
    expect(r.status).toBe(400);
    expect(fake.posts).toHaveLength(0);
  });

  it('posts now and schedules: one Post for Me post per account, images by link', async () => {
    const x = await channel('x');
    const li = (await social()).channels.find((c: any) => c.name === 'Profil Zwei');
    const img = (await t.api.post('/api/uploads', { name: 'brot.png', data: `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64')}` })).data;
    const now = await t.api.post('/api/social/posts', { integration_ids: [x.id, li.id], content: 'Frisches Brot #brot', type: 'now', upload_ids: [img.id] });
    expect(now.status, JSON.stringify(now.data)).toBe(200);
    const made = fake.posts.filter((p) => p.caption === 'Frisches Brot #brot');
    expect(made).toHaveLength(2);
    expect(made.map((p) => p.social_accounts[0].id).sort()).toEqual([x.id.slice(3), li.id.slice(3)].sort());
    expect(made[0]).toMatchObject({ scheduled_at: null, status: 'processing' });
    expect(made[0].media[0].url).toMatch(/\/uploads\//);

    const at = new Date(Date.now() + 3 * 864e5).toISOString();
    const sch = await t.api.post('/api/social/posts', { integration_ids: [x.id], content: 'Morgen frisch', type: 'schedule', date: at });
    expect(sch.status).toBe(200);
    expect(fake.posts.find((p) => p.caption === 'Morgen frisch')).toMatchObject({ status: 'scheduled', scheduled_at: at });

    // Published / failed results show in the planner.
    fake.process(made[0].id, true);
    fake.process(made[1].id, false, 'Image aspect ratio not supported');
    const rows = await list();
    const pub = rows.find((p) => p.id === `pf:${made[0].id}`);
    const err = rows.find((p) => p.id === `pf:${made[1].id}`);
    expect(pub).toMatchObject({ state: 'PUBLISHED', releaseURL: `https://social.example/${made[0].id}`, via: 'postforme' });
    expect(err).toMatchObject({ state: 'ERROR', error: 'Image aspect ratio not supported' });
    expect(rows.find((p) => p.content === 'Morgen frisch')).toMatchObject({ state: 'QUEUE', publishDate: at });
  });

  it('checks limits before anything is posted: X length, YouTube needs a video, Instagram needs media, no threads', async () => {
    const before = fake.posts.length;
    const x = await channel('x');
    const yt = await channel('youtube');
    const ig = await channel('instagram');
    const long = await t.api.post('/api/social/posts', { integration_ids: [x.id], content: 'y'.repeat(281), type: 'now' });
    expect(long.status).toBe(400);
    const noVideo = await t.api.post('/api/social/posts', { integration_ids: [yt.id], content: 'Ohne Video', type: 'now' }, { 'x-pghl-lang': 'en' });
    expect(noVideo.data.error).toBe('YouTube needs a video');
    const noMedia = await t.api.post('/api/social/posts', { integration_ids: [ig.id], content: 'Ohne Bild', type: 'now' }, { 'x-pghl-lang': 'en' });
    expect(noMedia.data.error).toBe('Instagram needs an image or a video');
    await expect(t.app.services.socialPost(loc, { integrationIds: [x.id], content: 'Teil eins', thread: ['Teil zwei'], type: 'now' })).rejects.toThrow(/mehrteilige/);
    expect(fake.posts.length).toBe(before);
  });

  it('a Library video goes to YouTube with its title and hashtags as tags', async () => {
    const yt = await channel('youtube');
    const lib = await t.api.post('/api/library-files', { name: 'Ofenfrisch.mp4', data: Buffer.alloc(64).toString('base64') });
    const r = await t.api.post('/api/social/posts', { integration_ids: [yt.id], content: 'Video #frisch #brot', type: 'now', library_video_id: lib.data.id ?? lib.data.file?.id });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    const p = fake.posts.find((x) => x.caption === 'Video #frisch #brot')!;
    expect(p.media[0].url).toMatch(/\/library-files\/.+Ofenfrisch\.mp4$/);
    expect(p.platform_configurations).toEqual({ youtube: { title: 'Ofenfrisch', tags: ['frisch', 'brot'] } });
  });

  it('drafts publish on request; a failed post goes out again; published posts cannot be deleted here', async () => {
    const x = await channel('x');
    await t.api.post('/api/social/posts', { integration_ids: [x.id], content: 'Entwurf', type: 'draft' });
    const draft = fake.posts.find((p) => p.caption === 'Entwurf')!;
    expect(draft.status).toBe('draft');
    expect((await t.api.post(`/api/social/posts/pf:${draft.id}/publish`, {})).status).toBe(200);
    expect(draft).toMatchObject({ status: 'processing', scheduled_at: null });

    const failed = fake.posts.find((p) => p.caption === 'Frisches Brot #brot' && p.status === 'processed' && fake.results.some((r) => r.post_id === p.id && !r.success))!;
    expect((await t.api.post(`/api/social/posts/pf:${failed.id}/publish`, {})).status).toBe(200);
    expect(fake.posts.some((p) => p.id === failed.id)).toBe(false);
    expect(fake.posts.filter((p) => p.caption === 'Frisches Brot #brot' && p.status === 'processing')).toHaveLength(1);

    const published = fake.posts.find((p) => fake.results.some((r) => r.post_id === p.id && r.success))!;
    const del = await t.api.del(`/api/social/posts/pf:${published.id}`);
    expect(del.status).toBe(400);
    const scheduled = fake.posts.find((p) => p.caption === 'Morgen frisch')!;
    expect((await t.api.del(`/api/social/posts/pf:${scheduled.id}`)).status).toBe(200);
    expect(fake.posts.some((p) => p.id === scheduled.id)).toBe(false);
  });

  it('another sub-account cannot see or delete these posts', async () => {
    const mine = fake.posts[0];
    t.api.setLocation(other);
    try {
      expect((await t.api.del(`/api/social/posts/pf:${mine.id}`)).status).toBe(404);
      expect((await list()).some((p) => p.id === `pf:${mine.id}`)).toBe(false);
      expect((await social()).channels.map((c: any) => c.name)).toEqual(['@fremd_x']);
    } finally {
      t.api.setLocation(loc);
    }
  });

  it('removes an account (only one of this sub-account)', async () => {
    const zwei = fake.accounts.find((a) => a.username === 'Profil Zwei')!;
    const foreign = fake.accounts.find((a) => a.external_id === other)!;
    expect((await t.api.del(`/api/social/channels/pf:${foreign.id}`)).status).toBe(404);
    expect(fake.accounts).toContain(foreign);
    const r = await t.api.del(`/api/social/channels/pf:${zwei.id}`);
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.removed).toEqual(['Profil Zwei']);
    expect(fake.accounts).not.toContain(zwei);
    expect((await social()).channels.some((c: any) => c.name === 'Profil Zwei')).toBe(false);
  });

  it('removing the key hides the channels again', async () => {
    expect((await t.api.del('/api/agency/postforme')).data.key_set).toBe(false);
    expect((await social()).channels.filter((c: any) => c.via === 'postforme')).toHaveLength(0);
  });
});
