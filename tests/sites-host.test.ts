import { request } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

// The websites-only address (PGHL_SITES_URL): demo sites without a domain of their own run there without the sandbox,
// so the chat window's microphone works in place – and nobody can sign in or reach the app there.
let t: Awaited<ReturnType<typeof startTestApp>>;
const SITES = 'https://sites.example.net';

beforeAll(async () => {
  t = await startTestApp({ sitesUrl: SITES });
  await t.setup();
});
afterAll(async () => {
  await t.close();
});

/** fetch() can't set Host, so ask with plain http. */
function hget(path: string, host: string, opts: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  return new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
    const u = new URL(t.base);
    const req = request({ host: u.hostname, port: u.port, path, method: opts.method ?? 'GET', headers: { host, ...opts.headers } }, (res) => {
      let s = '';
      res.on('data', (c) => (s += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: s, headers: res.headers }));
    });
    req.on('error', reject);
    req.end(opts.body);
  });
}

describe('websites-only address', () => {
  it('serves sites there without the sandbox, and sends visitors of /p/ on the app address there', async () => {
    const f = (await t.api.post('/api/funnels', { name: 'Demo Praxis', template: 'leadmagnet' })).data;
    // the app shows the site's address on the websites-only host
    const listed = (await t.api.get('/api/funnels')).data.find((x: any) => x.id === f.id);
    expect(listed.url).toBe(`${SITES}/p/${f.slug}`);

    const page = await hget(`/p/${f.slug}`, 'sites.example.net');
    expect(page.status).toBe(200);
    expect(page.body).toContain('<html');
    expect(String(page.headers['content-security-policy'] ?? '')).not.toContain('sandbox');

    // on the app's address the page moves to the websites-only address (path and query kept)
    const moved = await t.api.get(`/p/${f.slug}/danke?utm_source=x`);
    expect(moved.status).toBe(302);
    expect(moved.headers.get('location')).toBe(`${SITES}/p/${f.slug}/danke?utm_source=x`);

    // the chat window's pieces are there
    expect((await hget('/a2ui-renderer.js', 'sites.example.net')).body).not.toContain('<!doctype html');
  });

  it('has no logins and no app there: the session is ignored and other paths answer 404', async () => {
    const cookie = t.api.cookie;
    expect(cookie).toContain('pghl_session');
    for (const path of ['/', '/app', '/api/me', '/api/funnels', '/mcp', '/hooks/stripe']) {
      const r = await hget(path, 'sites.example.net', { headers: { cookie, 'x-pghl': '1' } });
      expect(r.status, path).toBe(404);
    }
    const login = await hget('/api/auth/login', 'sites.example.net', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-pghl': '1' },
      body: JSON.stringify({ email: 'chef@example.com', password: 'geheim123' }),
    });
    expect(login.status).toBe(404);
    expect(login.headers['set-cookie']).toBeUndefined();
    // the app itself still works on its own address
    expect((await t.api.get('/api/me')).status).toBe(200);
  });

  it('keeps drafts and sites with their own domain where they are', async () => {
    const draft = (await t.api.post('/api/funnels', { name: 'Entwurf', template: 'leadmagnet' })).data;
    t.app.services.siteAiDrafts.mark(t.api.location, draft.id, null);
    // the team previews the draft on the app's address (sandboxed); its link points there too
    const preview = await t.api.get(`/p/${draft.slug}`);
    expect(preview.status).toBe(200);
    expect(preview.headers.get('content-security-policy')).toContain('sandbox');
    expect((await t.api.get('/api/funnels')).data.find((x: any) => x.id === draft.id).url).toBe(`http://localhost/p/${draft.slug}`);
    // nobody sees it on the websites-only address
    expect((await hget(`/p/${draft.slug}`, 'sites.example.net')).status).toBe(404);

    const own = (await t.api.post('/api/funnels', { name: 'Eigene Domain', template: 'leadmagnet' })).data;
    await t.api.patch(`/api/funnels/${own.id}`, { domain: 'meine-praxis.de' });
    expect((await t.api.get(`/p/${own.slug}`)).status).toBe(200);
  });
});
