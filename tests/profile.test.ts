import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { client, type Call } from './security-fixtures.js';

/**
 * Your own profile (docs/settings.md#profile): everyone changes their own name and profile picture; the picture shows to the
 * team and, during a meeting, to the people in it (guests too) – nobody else.
 */

let t: Awaited<ReturnType<typeof startTestApp>>;
let maria: Call;

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  const loc = t.api.location;
  expect((await t.api.post('/api/users', { email: 'maria@example.com', name: 'Maria Muster', password: 'geheim-12345', role: 'member', locations: [loc], permissions: ['teamchat'] })).status).toBe(200);
  maria = client(t.base, { 'x-pghl': '1', 'x-location-id': loc });
  expect((await maria('POST', '/api/auth/login', { email: 'maria@example.com', password: 'geheim-12345' })).status).toBe(200);
});
afterAll(() => t.close());

describe('profile', () => {
  it('changes your own name – also on your earlier Team-chat messages', async () => {
    const ch = (await maria('POST', '/api/team-chat/channels', { name: 'profil-test', kind: 'public' })).data;
    expect((await maria('POST', `/api/team-chat/channels/${ch.id}/messages`, { body: 'Hallo' })).status).toBe(200);

    expect((await maria('PUT', '/api/me/profile', { name: 'x' })).status).toBe(400);
    const r = await maria('PUT', '/api/me/profile', { name: '  Maria   Schmidt ' });
    expect(r.status).toBe(200);
    expect(r.data.name).toBe('Maria Schmidt');
    expect((await maria('GET', '/api/me')).data.user.name).toBe('Maria Schmidt');

    const msgs = (await maria('GET', `/api/team-chat/channels/${ch.id}/messages`)).data;
    const list = (msgs.messages ?? msgs.items ?? msgs) as any[];
    expect(list.filter((m) => m.kind === 'user').map((m) => m.author.name)).toEqual(['Maria Schmidt']);
  });

  it('keeps a picture per person, served only to signed-in people, replaced and removed', async () => {
    expect((await maria('GET', '/api/me')).data.user.avatar_url).toBeNull();
    // only real pictures
    expect((await maria('POST', '/api/me/avatar', { data: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })).status).toBe(400);
    expect((await maria('POST', '/api/me/avatar', { data: 'data:image/png;base64,' + Buffer.from('<html>').toString('base64') })).status).toBe(400);

    const up = await maria('POST', '/api/me/avatar', { data: PNG });
    expect(up.status).toBe(200);
    const me = (await maria('GET', '/api/me')).data.user;
    expect(me.avatar_url).toBe(up.data.avatar_url);
    expect(me.avatar_url).toMatch(new RegExp(`^/api/avatars/${me.id}\\?v=`));

    // the team sees who has one, and the picture itself
    expect((await t.api.get('/api/avatars')).data.items).toEqual({ [me.id]: expect.any(String) });
    const file = await fetch(t.base + me.avatar_url, { headers: { cookie: maria.cookie() } });
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(file.headers.get('content-security-policy')).toContain('sandbox');
    expect(file.headers.get('cache-control')).toContain('immutable');
    // not without signing in, and not through a meeting she is not in
    expect((await fetch(t.base + me.avatar_url)).status).toBe(401);
    expect((await fetch(`${t.base}/api/public/meet/avatar/nope/${me.id}`)).status).toBe(404);

    // a new picture gets a new address; removing goes back to the initials
    const again = await maria('POST', '/api/me/avatar', { data: PNG });
    expect(again.data.avatar_url).not.toBe(up.data.avatar_url);
    expect((await maria('DELETE', '/api/me/avatar')).data.avatar_url).toBeNull();
    expect((await maria('GET', '/api/me')).data.user.avatar_url).toBeNull();
    expect((await t.api.get('/api/avatars')).data.items).toEqual({});
    expect((await fetch(t.base + again.data.avatar_url, { headers: { cookie: maria.cookie() } })).status).toBe(404);
  });

  it('keeps a company name and a logo; only real pictures, only for signed-in people or the meeting', async () => {
    expect((await maria('GET', '/api/me')).data.user).toMatchObject({ company: '', company_logo_url: null });
    // company alone, without touching the name
    const r = await maria('PUT', '/api/me/profile', { company: '  Acme   Studios ' });
    expect(r.status).toBe(200);
    expect(r.data.company).toBe('Acme Studios');
    expect((await maria('GET', '/api/me')).data.user).toMatchObject({ company: 'Acme Studios', name: 'Maria Schmidt' });
    expect((await maria('PUT', '/api/me/profile', { company: 'x'.repeat(61) })).status).toBe(400);

    expect((await maria('POST', '/api/me/company-logo', { data: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })).status).toBe(400);
    const up = await maria('POST', '/api/me/company-logo', { data: PNG });
    expect(up.status).toBe(200);
    const me = (await maria('GET', '/api/me')).data.user;
    expect(me.company_logo_url).toBe(up.data.company_logo_url);
    expect(me.company_logo_url).toMatch(new RegExp(`^/api/company-logos/${me.id}\\?v=`));
    const file = await fetch(t.base + me.company_logo_url, { headers: { cookie: maria.cookie() } });
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(file.headers.get('content-security-policy')).toContain('sandbox');
    expect((await fetch(t.base + me.company_logo_url)).status).toBe(401);
    expect((await fetch(`${t.base}/api/public/meet/logo/nope/${me.id}`)).status).toBe(404);

    // empty company removes it; removing the logo
    expect((await maria('PUT', '/api/me/profile', { company: '' })).data.company).toBe('');
    expect((await maria('DELETE', '/api/me/company-logo')).data.company_logo_url).toBeNull();
    expect((await maria('GET', '/api/me')).data.user).toMatchObject({ company: '', company_logo_url: null });
    expect((await fetch(t.base + up.data.company_logo_url, { headers: { cookie: maria.cookie() } })).status).toBe(404);
  });
});
