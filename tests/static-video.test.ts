import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serveStatic } from '../server/core/static';

/**
 * The built-in moving meeting backgrounds (web/public/meet-bg/*.mp4) come from the static file server: as video/mp4 and in
 * parts on request (Safari plays a <video> only from a server that answers byte ranges).
 */
let server: Server;
let base = '';
const bytes = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));

beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), 'static-video-'));
  mkdirSync(join(root, 'meet-bg'));
  writeFileSync(join(root, 'meet-bg', 'loop.mp4'), bytes);
  writeFileSync(join(root, 'index.html'), '<h1>app</h1>');
  server = createServer((req, res) => void serveStatic(req, res, { root, path: new URL(req.url!, 'http://x').pathname, htmlHeaders: () => ({}) }));
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => server.close());

describe('static videos', () => {
  it('sends an mp4 as video/mp4 and says it can send parts', async () => {
    const r = await fetch(`${base}/meet-bg/loop.mp4`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('video/mp4');
    expect(r.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await r.arrayBuffer()).equals(bytes)).toBe(true);
  });

  it('answers a byte range with 206 and exactly those bytes', async () => {
    const r = await fetch(`${base}/meet-bg/loop.mp4`, { headers: { range: 'bytes=0-1' } });
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toBe('bytes 0-1/1000');
    expect([...Buffer.from(await r.arrayBuffer())]).toEqual([0, 1]);
    const tail = await fetch(`${base}/meet-bg/loop.mp4`, { headers: { range: 'bytes=-10' } });
    expect(tail.status).toBe(206);
    expect(tail.headers.get('content-range')).toBe('bytes 990-999/1000');
    const open = await fetch(`${base}/meet-bg/loop.mp4`, { headers: { range: 'bytes=500-' } });
    expect((await open.arrayBuffer()).byteLength).toBe(500);
  });

  it('refuses a range past the end', async () => {
    const r = await fetch(`${base}/meet-bg/loop.mp4`, { headers: { range: 'bytes=5000-6000' } });
    expect(r.status).toBe(416);
    expect(r.headers.get('content-range')).toBe('bytes */1000');
  });
});
