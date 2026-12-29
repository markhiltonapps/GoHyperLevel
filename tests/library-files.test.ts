import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { mimeOf } from '../server/modules/library-files.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
let loc = '';
const raw = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) => fetch(t.base + path, { ...init, headers: { cookie: t.api.cookie, 'x-pghl': '1', 'x-location-id': loc, ...(init.headers ?? {}) } });
const upload = (name: string, body: Buffer | string) => raw(`/api/library-files?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body });
const pathOf = (url: string) => new URL(url).pathname;

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  loc = t.api.location;
  await t.api.post('/api/users', { email: 'member@example.com', name: 'Member', password: 'geheim123', role: 'member', locations: [loc], permissions: ['contacts'] });
});
afterAll(() => t.close());

describe('library files', () => {
  it('knows common types by extension', () => {
    expect(mimeOf('song.MP3')).toBe('audio/mpeg');
    expect(mimeOf('clip.mp4')).toBe('video/mp4');
    expect(mimeOf('page.html')).toBe('text/html');
    expect(mimeOf('old.doc')).toBe('application/msword');
    expect(mimeOf('noext')).toBe('application/octet-stream');
  });

  it('stores any type and lists it with the storage used', async () => {
    const mp3 = Buffer.alloc(3000, 7);
    const r = await upload('Intro song.mp3', mp3);
    expect(r.status).toBe(200);
    const f = await r.json();
    expect(f).toMatchObject({ name: 'Intro song.mp3', mime: 'audio/mpeg', kind: 'audio', size: 3000 });
    expect(f.url).toMatch(/\/library-files\/[\w-]+\/Intro%20song\.mp3$/);
    const list = (await t.api.get('/api/library-files')).data;
    expect(list.files.map((x: any) => x.name)).toContain('Intro song.mp3');
    expect(list.used).toBe(3000);
    expect(list.max_file).toBeGreaterThan(50 * 1024 * 1024);
    // The public link plays inline and can seek.
    const full = await fetch(t.base + pathOf(f.url));
    expect(full.headers.get('content-type')).toBe('audio/mpeg');
    expect(full.headers.get('content-disposition')).toMatch(/^inline/);
    expect((await full.arrayBuffer()).byteLength).toBe(3000);
    const part = await fetch(t.base + pathOf(f.url), { headers: { range: 'bytes=100-199' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 100-199/3000');
    expect((await part.arrayBuffer()).byteLength).toBe(100);
  });

  it('never serves HTML (or anything unknown) as a page on the app', async () => {
    const f = await (await upload('landing.html', '<script>alert(1)</script><h1>Hi</h1>')).json();
    expect(f.kind).toBe('document');
    const r = await fetch(t.base + pathOf(f.url));
    expect(r.headers.get('content-type')).toBe('application/octet-stream');
    expect(r.headers.get('content-disposition')).toMatch(/^attachment; filename="landing\.html"/);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('content-security-policy')).toMatch(/^sandbox/);
    const svg = await (await upload('logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')).json();
    expect((await fetch(t.base + pathOf(svg.url))).headers.get('content-type')).toBe('application/octet-stream');
  });

  it('keeps names clean and refuses empty files', async () => {
    const f = await (await upload('../../etc/passwd.txt', 'x')).json();
    expect(f.name).toBe('passwd.txt');
    expect((await upload('empty.mp4', Buffer.alloc(0))).status).toBe(400);
    expect((await raw('/api/library-files', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: 'x' })).status).toBe(400);
  });

  it('renaming keeps the type; only the uploader or settings people may change a file', async () => {
    const f = await (await upload('track.mp3', Buffer.alloc(10, 1))).json();
    const ren = await t.api.patch(`/api/library-files/${f.id}`, { name: 'track.html' });
    expect(ren.data).toMatchObject({ name: 'track.html', mime: 'audio/mpeg' });
    t.api.clearCookie();
    expect((await t.api.post('/api/auth/login', { email: 'member@example.com', password: 'geheim123' })).status).toBe(200);
    expect((await t.api.get('/api/library-files')).data.files.length).toBeGreaterThan(0);
    expect((await t.api.del(`/api/library-files/${f.id}`)).status).toBe(403);
    const mine = await (await upload('mine.zip', Buffer.alloc(5, 2))).json();
    expect((await t.api.del(`/api/library-files/${mine.id}`)).status).toBe(200);
    expect((await fetch(t.base + pathOf(mine.url))).status).toBe(404);
  });
});

describe('library folders', () => {
  it('puts library and Office files into folders, and deleting a folder keeps the files', async () => {
    const f = await (await upload('flyer.png', Buffer.alloc(40, 1))).json();
    // an Office file of this sub-account (written directly: the Office area is not needed to file it)
    const doc = { id: 'offdoc1' };
    t.app.db.run("INSERT INTO office_files (id, location_id, kind, name, size, version, created_at, updated_at) VALUES (?, ?, 'docx', 'Offer', 0, 0, ?, ?)", doc.id, loc, new Date().toISOString(), new Date().toISOString());
    const folder = (await t.api.post('/api/library-folders', { name: 'Marketing' })).data;
    expect(folder).toMatchObject({ name: 'Marketing', count: 0 });
    // the same name twice (any case) is refused
    expect((await t.api.post('/api/library-folders', { name: 'marketing' })).status).toBe(400);
    // unknown keys and files of other sub-accounts are skipped
    const placed = (await t.api.put('/api/library-folders/place', { keys: [`l-${f.id}`, `o-${doc.id}`, 'l-nope', 'x-bad', '../etc'], folder: folder.id })).data;
    expect(placed.moved).toBe(2);
    expect(placed.placement).toEqual({ [`l-${f.id}`]: folder.id, [`o-${doc.id}`]: folder.id });
    expect(placed.folders.find((x: any) => x.id === folder.id).count).toBe(2);
    // out of the folder again
    await t.api.put('/api/library-folders/place', { keys: [`o-${doc.id}`], folder: '' });
    expect((await t.api.get('/api/library-folders')).data.placement).toEqual({ [`l-${f.id}`]: folder.id });
    expect((await t.api.patch(`/api/library-folders/${folder.id}`, { name: 'Ads' })).status).toBe(200);
    expect((await t.api.del(`/api/library-folders/${folder.id}`)).status).toBe(200);
    const after = (await t.api.get('/api/library-folders')).data;
    expect(after).toEqual({ folders: [], placement: {} });
    expect((await t.api.get('/api/library-files')).data.files.map((x: any) => x.id)).toContain(f.id);
    // a folder of another id is not found
    expect((await t.api.put('/api/library-folders/place', { keys: [`l-${f.id}`], folder: 'nope' })).status).toBe(404);
  });

  it('merges one folder into another without losing a file', async () => {
    const a = await (await upload('post-a.png', Buffer.alloc(40, 2))).json();
    const b = await (await upload('post-b.png', Buffer.alloc(40, 3))).json();
    const posts = (await t.api.post('/api/library-folders', { name: 'Social posts' })).data;
    const images = (await t.api.post('/api/library-folders', { name: 'Social Post Images' })).data;
    await t.api.put('/api/library-folders/place', { keys: [`l-${a.id}`], folder: posts.id });
    await t.api.put('/api/library-folders/place', { keys: [`l-${b.id}`], folder: images.id });
    expect((await t.api.post(`/api/library-folders/${images.id}/merge`, { into: images.id })).status).toBe(400);
    expect((await t.api.post(`/api/library-folders/${images.id}/merge`, { into: 'nope' })).status).toBe(404);
    const r = (await t.api.post(`/api/library-folders/${images.id}/merge`, { into: posts.id })).data;
    expect(r.moved).toBe(1);
    expect(r.folders.map((x: any) => [x.name, x.count])).toEqual([['Social posts', 2]]);
    expect(r.placement).toEqual({ [`l-${a.id}`]: posts.id, [`l-${b.id}`]: posts.id });
    await t.api.del(`/api/library-folders/${posts.id}`);
  });
});

describe('library import from a file list', () => {
  it('fetches every file into folders named after its path, skips what is already here, and is for settings people only', async () => {
    t.api.clearCookie();
    expect((await t.api.post('/api/auth/login', { email: 'chef@example.com', password: 'geheim123' })).status).toBe(200);
    const fetched: string[] = [];
    t.app.services.libraryImportFetch = async (url: string) => {
      fetched.push(url);
      if (url.includes('expired')) return { status: 403 };
      return { status: 200, bytes: async () => Buffer.from(`bytes of ${url}`) };
    };
    const items = [
      { path: 'Brand/logo.png', url: 'https://files.example.com/a?sig=1', size: 30 },
      { path: '"Videos/Intro.mp4', url: 'https://files.example.com/b?sig=1', size: 30 },
      { path: 'Assistant/0ad36624-b509-4459-9e56-ed37323eb024/notes.md', url: 'https://files.example.com/c?sig=1', size: 30 },
      { path: 'Assistant/Task Outputs/reddit-trends--1a2b3c4d/2026-07-18_0700--9f8e7d6c/report.md', url: 'https://files.example.com/d?sig=1', size: 30 },
      { path: 'Projects/Acme/Designs/Final/hero.jpg', url: 'https://files.example.com/e?sig=1', size: 30 },
      { path: 'Contracts/old.md', url: 'https://files.example.com/expired', size: 30 },
      { path: 'Brand/logo.png', url: 'https://files.example.com/a?sig=1', size: 30 },
    ];
    // plain http links and empty lists are refused
    expect((await t.api.post('/api/library-files/import', { items: [{ path: 'x.png', url: 'http://files.example.com/x' }] })).status).toBe(400);
    expect((await t.api.post('/api/library-files/import', { items: [] })).status).toBe(400);
    const r = await t.api.post('/api/library-files/import', { items });
    expect(r.status).toBe(200);
    expect(r.data.job).toMatchObject({ running: true, total: 6 });
    await t.app.services.libraryImportDone;
    const job = (await t.api.get('/api/library-files/import')).data.job;
    expect(job).toMatchObject({ running: false, total: 6, done: 6, imported: 5, failed: 1, skipped: 0 });
    expect(job.errors).toEqual([{ path: 'Contracts/old.md', error: 'Download-Link abgelaufen' }]);

    const files = (await t.api.get('/api/library-files')).data.files;
    const fl = (await t.api.get('/api/library-folders')).data;
    const folderOfName = (name: string) => fl.folders.find((f: any) => f.id === fl.placement[`l-${files.find((x: any) => x.name === name)?.id}`])?.name;
    expect(folderOfName('logo.png')).toBe('Brand');
    expect(folderOfName('Intro.mp4')).toBe('Videos');
    expect(folderOfName('notes.md')).toBe('Assistant');
    // one folder level only: deeper levels go before the name instead of making near-identical folders
    expect(folderOfName('Task Outputs – report.md')).toBe('Assistant');
    expect(folderOfName('Acme – Designs – Final – hero.jpg')).toBe('Projects');
    expect(fl.folders.map((f: any) => f.name).sort()).toEqual(['Assistant', 'Brand', 'Projects', 'Videos']);
    const logo = files.find((x: any) => x.name === 'logo.png');
    expect(logo.mime).toBe('image/png');
    expect(await (await fetch(t.base + pathOf(logo.url))).text()).toBe('bytes of https://files.example.com/a?sig=1');

    // the same list again only fetches what failed before
    fetched.length = 0;
    await t.api.post('/api/library-files/import', { items });
    await t.app.services.libraryImportDone;
    expect((await t.api.get('/api/library-files/import')).data.job).toMatchObject({ imported: 0, skipped: 5, failed: 1 });
    expect(fetched).toEqual(['https://files.example.com/expired']);

    // a member without settings access may not import
    t.api.clearCookie();
    await t.api.post('/api/auth/login', { email: 'member@example.com', password: 'geheim123' });
    expect((await t.api.post('/api/library-files/import', { items: items.slice(0, 1) })).status).toBe(403);
    t.api.clearCookie();
    await t.api.post('/api/auth/login', { email: 'chef@example.com', password: 'geheim123' });
  });

  it('reuses a folder that only differs in case or dashes, and makes slugs readable', async () => {
    const items = [
      { path: 'videos/clip.mp4', url: 'https://files.example.com/v?sig=1', size: 30 },
      { path: 'new-year/ad.mp4', url: 'https://files.example.com/n?sig=1', size: 30 },
      { path: 'Social posts/Neddy cutouts/neddy.png', url: 'https://files.example.com/s?sig=1', size: 30 },
    ];
    await t.api.post('/api/library-files/import', { items });
    await t.app.services.libraryImportDone;
    const files = (await t.api.get('/api/library-files')).data.files;
    const fl = (await t.api.get('/api/library-folders')).data;
    const folderOfName = (name: string) => fl.folders.find((f: any) => f.id === fl.placement[`l-${files.find((x: any) => x.name === name)?.id}`])?.name;
    expect(folderOfName('clip.mp4')).toBe('Videos');
    expect(folderOfName('ad.mp4')).toBe('New year');
    expect(folderOfName('Neddy cutouts – neddy.png')).toBe('Social posts');
    expect(fl.folders.filter((f: any) => /videos/i.test(f.name))).toHaveLength(1);
  });
});
