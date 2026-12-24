import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { client, type Call } from './security-fixtures.js';

/**
 * The team's meeting backgrounds (docs/team-chat.md#backgrounds): pictures everyone in a sub-account can put behind them in a
 * video call. The blur and cut-out happen in the browser; the server only keeps the pictures, per sub-account.
 */

let t: Awaited<ReturnType<typeof startTestApp>>;
let maria: Call;
let otto: Call;

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  const loc = t.api.location;
  const other = (await t.api.post('/api/locations', { name: 'Andere Firma' })).data.id;
  const mk = async (email: string, name: string, locations: string[]) => {
    expect((await t.api.post('/api/users', { email, name, password: 'geheim-12345', role: 'member', locations, permissions: ['teamchat'] })).status).toBe(200);
    const c = client(t.base, { 'x-pghl': '1', 'x-location-id': locations[0] });
    expect((await c('POST', '/api/auth/login', { email, password: 'geheim-12345' })).status).toBe(200);
    return c;
  };
  maria = await mk('maria@example.com', 'Maria Muster', [loc]);
  otto = await mk('otto@example.com', 'Otto Anders', [other]);
});
afterAll(() => t.close());

describe('meeting backgrounds', () => {
  it('keeps the team’s pictures per sub-account; only the uploader or an admin deletes one', async () => {
    const up = await maria('POST', '/api/team-chat/backgrounds', { name: 'Logo wall.png', data: PNG });
    expect(up.status).toBe(200);
    expect(up.data).toMatchObject({ name: 'Logo wall', by: 'Maria Muster', mine: true, can_delete: true });
    expect(up.data.url).toMatch(/^\/api\/team-chat\/backgrounds\/[\w-]+\/file\?locationId=/);

    // the admin (same sub-account) sees it and may delete it; it is not theirs
    const list = await t.api.get('/api/team-chat/backgrounds');
    expect(list.data.items).toEqual([expect.objectContaining({ id: up.data.id, mine: false, can_delete: true })]);
    // the picture itself, as a plain <img> would load it (location in the address)
    const file = await fetch(t.base + up.data.url, { headers: { cookie: maria.cookie() } });
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(file.headers.get('content-security-policy')).toContain('sandbox');

    // another sub-account sees nothing and cannot reach it
    expect((await otto('GET', '/api/team-chat/backgrounds')).data.items).toEqual([]);
    expect((await otto('DELETE', `/api/team-chat/backgrounds/${up.data.id}`)).status).toBe(404);

    // the admin uploads one; Maria may not delete it
    const mine = await t.api.post('/api/team-chat/backgrounds', { name: 'Office', data: PNG });
    expect((await maria('DELETE', `/api/team-chat/backgrounds/${mine.data.id}`)).status).toBe(403);
    expect((await maria('GET', '/api/team-chat/backgrounds')).data.items.map((b: any) => [b.name, b.can_delete])).toEqual([
      ['Office', false],
      ['Logo wall', true],
    ]);
    expect((await maria('DELETE', `/api/team-chat/backgrounds/${up.data.id}`)).status).toBe(200);
    expect((await fetch(t.base + up.data.url, { headers: { cookie: maria.cookie() } })).status).toBe(404);
  });

  it('takes only real JPEG, PNG or WebP pictures', async () => {
    expect((await maria('POST', '/api/team-chat/backgrounds', { name: 'x', data: 'data:image/svg+xml;base64,PHN2Zy8+' })).status).toBe(400);
    expect((await maria('POST', '/api/team-chat/backgrounds', { name: 'x', data: 'data:image/png;base64,' + Buffer.from('<html>').toString('base64') })).status).toBe(400);
    expect((await maria('POST', '/api/team-chat/backgrounds', { name: 'x', data: 'not a picture' })).status).toBe(400);
    // a "video" that is really a web page
    expect((await maria('POST', '/api/team-chat/backgrounds', { name: 'x', data: 'data:video/mp4;base64,' + Buffer.from('<html><script>').toString('base64') })).status).toBe(400);
  });

  it('takes moving backgrounds: a short MP4 loop (streamed in parts) or an animated GIF', async () => {
    // the start of an MP4 file: a box called ftyp
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypisom'), Buffer.alloc(4000, 1)]);
    const up = await maria('POST', '/api/team-chat/backgrounds', { name: 'office loop.mp4', data: 'data:video/mp4;base64,' + mp4.toString('base64') });
    expect(up.status).toBe(200);
    expect(up.data).toMatchObject({ name: 'office loop', motion: 'video' });
    const whole = await fetch(t.base + up.data.url, { headers: { cookie: maria.cookie() } });
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('video/mp4');
    expect(whole.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await whole.arrayBuffer()).equals(mp4)).toBe(true);
    const part = await fetch(t.base + up.data.url, { headers: { cookie: maria.cookie(), range: 'bytes=0-99' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 0-99/${mp4.length}`);
    expect((await part.arrayBuffer()).byteLength).toBe(100);

    const gif = await maria('POST', '/api/team-chat/backgrounds', { name: 'waves.gif', data: 'data:image/gif;base64,' + Buffer.from('GIF89a' + 'x'.repeat(40)).toString('base64') });
    expect(gif.data).toMatchObject({ name: 'waves', motion: 'gif' });
    expect((await maria('GET', '/api/team-chat/backgrounds')).data.items.find((b: any) => b.name === 'waves').motion).toBe('gif');
  });
});

describe('built-in meeting backgrounds (photos and moving scenes)', () => {
  it('has the file and the tile picture for every photo and moving scene, small enough to load fast', async () => {
    const { existsSync, statSync } = await import('node:fs');
    const { PRESETS } = await import('../web/src/meet/presets');
    const files = PRESETS.filter((p) => p.file);
    expect(files.filter((p) => !p.motion).length).toBeGreaterThanOrEqual(8);
    expect(files.filter((p) => p.motion === 'video').length).toBeGreaterThanOrEqual(4);
    for (const p of files) {
      const main = `web/public/meet-bg/${p.id}.${p.motion ? 'mp4' : 'jpg'}`;
      for (const f of [main, `web/public/meet-bg/${p.id}-thumb.jpg`]) expect(existsSync(f), f).toBe(true);
      expect(statSync(main).size, main).toBeLessThan(p.motion ? 1_500_000 : 400_000);
    }
    // the simple drawn ones stay, so a background chosen before keeps working
    for (const id of ['soft', 'ocean', 'lights', 'study', 'slate']) expect(PRESETS.find((p) => p.id === id)?.draw).toBeTypeOf('function');
  });

  it('labels every moving background in the picker, in words', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('web/src/meet/BackgroundPicker.tsx', 'utf8');
    expect(src).toContain("t('Bewegt')");
    expect(src).toContain("t('Mit Bewegung')");
    const { PRESETS } = await import('../web/src/meet/presets');
    for (const p of PRESETS.filter((x) => x.file)) expect(src.includes(`'${p.id}':`) || src.includes(`\n    ${p.id}:`), `name for ${p.id}`).toBe(true);
  });
});
