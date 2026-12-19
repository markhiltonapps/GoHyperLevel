import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** An admin changes a login e-mail under Settings → Team, their own included (e.g. the placeholder of the first setup). */

let t: Awaited<ReturnType<typeof startTestApp>>;
let me: any;
beforeAll(async () => {
  t = await startTestApp();
  me = await t.setup();
});
afterAll(async () => t.close());

describe('changing a login e-mail', () => {
  it('changes the own e-mail, which then signs in', async () => {
    const r = await t.api.patch(`/api/users/${me.user.id}`, { email: 'Owner@Example.org' });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.email).toBe('owner@example.org');
    t.api.clearCookie();
    expect((await t.api.post('/api/auth/login', { email: 'owner@example.org', password: 'geheim123' })).status).toBe(200);
  });

  it('refuses an address in use or not an address', async () => {
    const other = (await t.api.post('/api/users', { email: 'mia@example.org', name: 'Mia', password: 'geheim12345', role: 'member' })).data;
    expect((await t.api.patch(`/api/users/${other.id}`, { email: 'owner@example.org' })).status).toBe(400);
    expect((await t.api.patch(`/api/users/${other.id}`, { email: 'nope' })).status).toBe(400);
  });
});
