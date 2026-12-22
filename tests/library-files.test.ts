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
