import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { cleanKeywords, gridPoints, leadersOf, nextMoves, overallScore, reviewScore, sampleReport, scanStats } from '../server/services/visibility.js';

describe('visibility helpers', () => {
  it('lays a square grid around the business, north-west first', () => {
    const pts = gridPoints({ lat: 40, lng: -105 }, 5, 1.5);
    expect(pts).toHaveLength(25);
    expect(pts[12]).toEqual({ lat: 40, lng: -105 });
    expect(pts[0].lat).toBeGreaterThan(40);
    expect(pts[0].lng).toBeLessThan(-105);
    expect(Math.abs(pts[13].lat - 40)).toBeLessThan(1e-6);
    expect(gridPoints({ lat: 0, lng: 0 }, 4, 1)).toHaveLength(25); // unknown size → 5
  });

  it('counts not-found points as position 21', () => {
    const s = scanStats([1, 2, 5, 0].map((rank) => ({ lat: 0, lng: 0, rank })));
    expect(s).toEqual({ avg: 7.3, top3: 50, top10: 75, found: 75 });
    expect(scanStats([])).toEqual({ avg: null, top3: 0, top10: 0, found: 0 });
  });

  it('ranks the area leaders and always includes the business', () => {
    const lists = [
      ['a', 'b', 'me'],
      ['a', 'me', 'c'],
      ['a', 'b', 'c', 'me'],
    ];
    const l = leadersOf(lists, 'me', 2);
    expect(l[0]).toMatchObject({ place_id: 'a', top3: 100, avg: 1 });
    expect(l.find((x) => x.me)).toMatchObject({ top3: 67 });
    expect(l).toHaveLength(3);
  });

  it('folds the parts into one score, reweighting missing ones', () => {
    expect(overallScore({ maps: null, reviews: null, website: null })).toBeNull();
    expect(overallScore({ maps: 80, reviews: 40, website: 60 })).toBe(65);
    expect(overallScore({ maps: null, reviews: 40, website: 60 })).toBe(50);
    expect(reviewScore(5, 200)).toBe(100);
    expect(reviewScore(3, 0)).toBe(0);
    expect(reviewScore(null, 10)).toBeNull();
  });

  it('suggests the next moves, most useful first', () => {
    const none = nextMoves({ configured: false, keywords: [], scans: [], rating: null, total: null, website: null, websiteUrl: '' });
    expect(none.map((m) => m.id)).toEqual(['connect-google', 'add-searches', 'add-website']);
    const weak = nextMoves({ configured: true, keywords: ['plumber', 'drains'], scans: [{ keyword: 'plumber', stats: { avg: 9, top3: 20, top10: 60, found: 90 }, created_at: new Date().toISOString() }], rating: 4.1, total: 12, website: { score: 50, errors: 3 }, websiteUrl: 'https://x.test' });
    expect(weak.map((m) => m.id)).toEqual(['run-scan', 'profile-keywords', 'reviews', 'website-fix']);
    expect(weak[0].keyword).toBe('drains');
  });

  it('cleans the tracked searches', () => {
    expect(cleanKeywords(' plumber  near me \nPlumber near me,drains,,a,b,c,d')).toEqual(['plumber near me', 'drains', 'a', 'b', 'c']);
  });

  it('labels the sample report as made up', () => {
    const s = sampleReport();
    expect(s.sample).toBe(true);
    expect(s.scans[0].points).toHaveLength(49);
    expect(s.score).toBeGreaterThan(0);
  });
});

const KEY = 'AIzaSyTestKey_0123456789abcdefghijklmno';
const ME = 'ChIJme';
const calls: { url: string; body: any; mask: string }[] = [];
const fakeGoogle = (async (input: any, init: any = {}) => {
  const url = String(input);
  const body = init.body ? JSON.parse(init.body) : undefined;
  calls.push({ url, body, mask: init.headers?.['X-Goog-FieldMask'] });
  const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
  if (url.endsWith('/places:searchText')) {
    // north of the business we are 2nd, elsewhere 1st, far south not found
    const lat = body.locationBias.circle.center.latitude;
    const ids = lat > 40.01 ? ['ChIJrival', ME] : lat < 39.99 ? ['ChIJrival', 'ChIJother'] : [ME, 'ChIJrival'];
    return json({ places: ids.map((id) => ({ id })) });
  }
  if (url.endsWith(`/places/${ME}`)) return json({ location: { latitude: 40, longitude: -105 } });
  if (url.endsWith('/places/ChIJrival')) return json({ displayName: { text: 'Rival Plumbing' }, rating: 4.8, userRatingCount: 300 });
  if (url.endsWith('/places/ChIJother')) return json({ displayName: { text: 'Other Co' }, rating: 4.1, userRatingCount: 20 });
  return new Response('{}', { status: 404 });
}) as unknown as typeof fetch;

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  t.app.services.googleFetch = fakeGoogle;
});
afterAll(async () => {
  await t.close();
});

describe('visibility api', () => {
  it('shows the sample report until Google is connected', async () => {
    const r = await t.api.get('/api/visibility');
    expect(r.status).toBe(200);
    expect(r.data.sample).toBe(true);
    expect((await t.api.post('/api/visibility/scan', {})).status).toBe(400);
  });

  it('scans the grid with id-only searches and stores the result', async () => {
    const { sealSecret } = await import('../server/core/secrets.js');
    t.app.db.run("INSERT INTO google_places (location_id, api_key, place_id, place_name, rating, total, updated_at) VALUES (?, ?, ?, 'Me Plumbing', 4.5, 40, datetime('now'))", t.api.location, sealSecret(t.app, KEY), ME);
    const put = await t.api.put('/api/visibility/settings', { keywords: 'plumber near me\nplumber near me', grid_size: 3, spacing_km: 2 });
    expect(put.data.settings).toMatchObject({ keywords: ['plumber near me'], grid_size: 3, spacing_km: 2 });
    calls.length = 0;
    const r = await t.api.post('/api/visibility/scan', { keyword: 'plumber near me' });
    expect(r.status).toBe(200);
    expect(r.data.sample).toBe(false);
    const searches = calls.filter((c) => c.url.endsWith('/places:searchText'));
    expect(searches).toHaveLength(9);
    expect(searches.every((c) => c.mask === 'places.id' && c.body.textQuery === 'plumber near me')).toBe(true);
    const scan = r.data.scans[0];
    expect(scan.points.map((p: any) => p.rank)).toEqual([2, 2, 2, 1, 1, 1, 0, 0, 0]);
    expect(scan.stats).toMatchObject({ top3: 67, top10: 67 });
    expect(scan.leaders[0]).toMatchObject({ name: 'Rival Plumbing', top3: 100 });
    expect(scan.leaders.find((l: any) => l.me)).toMatchObject({ name: 'Me Plumbing' });
    expect(r.data.score).toBeGreaterThan(0);
    expect((await t.api.post('/api/visibility/scan', { keyword: 'not tracked' })).status).toBe(400);
  });
});
