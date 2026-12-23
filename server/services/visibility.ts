/**
 * Visibility (Sichtbarkeit): how easily a business is found – a local rank grid on Google Maps, the Google rating and the
 * health of its website, folded into one score with the next moves. Pure functions (no app imports), tested in
 * tests/visibility.test.ts; the module (server/modules/visibility.ts) calls Google and stores the scans.
 *
 * The rank grid asks Places Text Search the same question ("electrician near me") from points on a square grid around
 * the business (`locationBias`), and records where the business shows up in the first 20 results – roughly what someone
 * standing there would see. Google personalises real results, so the grid is a good comparison over time, not a promise.
 */

export interface GridPoint {
  lat: number;
  lng: number;
  /** 1–20, or 0 = not in the first 20 results */
  rank: number;
}

export interface Leader {
  place_id: string;
  name: string;
  me: boolean;
  /** share of grid points where the place is in the top 3, 0–100 */
  top3: number;
  /** average position over the points where it appears (null: nowhere) */
  avg: number | null;
  rating: number | null;
  reviews: number | null;
}

export interface ScanStats {
  /** average position, counting "not found" as 21 (null without points) */
  avg: number | null;
  top3: number;
  top10: number;
  found: number;
}

export const GRID_SIZES = [3, 5, 7] as const;
export const NOT_FOUND = 21;
export const MAX_KEYWORDS = 5;

/** A square grid of size × size points, `spacingKm` apart, centred on the business (row by row from the north-west). */
export function gridPoints(center: { lat: number; lng: number }, size: number, spacingKm: number): { lat: number; lng: number }[] {
  const n = (GRID_SIZES as readonly number[]).includes(size) ? size : 5;
  const half = (n - 1) / 2;
  const dLat = spacingKm / 111.32;
  const dLng = spacingKm / (111.32 * Math.max(0.01, Math.cos((center.lat * Math.PI) / 180)));
  const out: { lat: number; lng: number }[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      out.push({ lat: round6(center.lat + (half - r) * dLat), lng: round6(center.lng + (c - half) * dLng) });
    }
  }
  return out;
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;
const pct = (part: number, all: number) => (all ? Math.round((part / all) * 100) : 0);

export function scanStats(points: readonly GridPoint[]): ScanStats {
  if (!points.length) return { avg: null, top3: 0, top10: 0, found: 0 };
  const ranks = points.map((p) => (p.rank >= 1 && p.rank <= 20 ? p.rank : NOT_FOUND));
  return {
    avg: Math.round((ranks.reduce((a, b) => a + b, 0) / ranks.length) * 10) / 10,
    top3: pct(ranks.filter((r) => r <= 3).length, ranks.length),
    top10: pct(ranks.filter((r) => r <= 10).length, ranks.length),
    found: pct(ranks.filter((r) => r <= 20).length, ranks.length),
  };
}

/**
 * Who leads the area: from each point's result list (place ids in order), the places most often in the top 3. The business
 * itself is always in the list. `limit` others.
 */
export function leadersOf(results: readonly (readonly string[])[], me: string, limit = 5): { place_id: string; me: boolean; top3: number; avg: number | null }[] {
  const stats = new Map<string, { top3: number; sum: number; seen: number }>();
  for (const list of results) {
    list.slice(0, 20).forEach((id, i) => {
      const s = stats.get(id) ?? { top3: 0, sum: 0, seen: 0 };
      if (i < 3) s.top3++;
      s.sum += i + 1;
      s.seen++;
      stats.set(id, s);
    });
  }
  const row = (id: string) => {
    const s = stats.get(id);
    return { place_id: id, me: id === me, top3: pct(s?.top3 ?? 0, results.length), avg: s?.seen ? Math.round((s.sum / s.seen) * 10) / 10 : null };
  };
  const byRank = (a: { top3: number; avg: number | null }, b: { top3: number; avg: number | null }) => b.top3 - a.top3 || (a.avg ?? 99) - (b.avg ?? 99);
  const others = [...stats.keys()]
    .filter((id) => id !== me)
    .map(row)
    .filter((r) => r.top3 > 0)
    .sort(byRank)
    .slice(0, limit);
  return [...others, row(me)].sort(byRank);
}

/** Rating and number of reviews as 0–100: a good rating counts most, volume up to 100 reviews the rest. */
export function reviewScore(rating: number | null | undefined, total: number | null | undefined): number | null {
  if (rating == null || !Number.isFinite(rating)) return null;
  const r = Math.max(0, Math.min(1, (rating - 3) / 2));
  const v = Math.max(0, Math.min(1, (total ?? 0) / 100));
  return Math.round(r * 60 + v * 40);
}

/** The maps part: being in the top 3 matters most, the top 10 still helps. */
export const mapsScore = (s: ScanStats) => Math.round(s.top3 * 0.65 + s.top10 * 0.35);

/** One number from the parts that exist (maps 50 %, reviews 25 %, website 25 %, reweighted when a part is missing). */
export function overallScore(parts: { maps: number | null; reviews: number | null; website: number | null }): number | null {
  const w: [number | null, number][] = [
    [parts.maps, 0.5],
    [parts.reviews, 0.25],
    [parts.website, 0.25],
  ];
  const have = w.filter(([v]) => v != null) as [number, number][];
  if (!have.length) return null;
  const sum = have.reduce((a, [, k]) => a + k, 0);
  return Math.round(have.reduce((a, [v, k]) => a + v * k, 0) / sum);
}

export type MoveId = 'add-searches' | 'run-scan' | 'rescan' | 'reviews' | 'profile-keywords' | 'website-check' | 'website-fix' | 'connect-google' | 'add-website';
export interface Move {
  id: MoveId;
  impact: 'high' | 'medium';
  /** a tab of the page (searches, maps, website), an action it runs (scan, website-check) or an app route (settings/…, reviews) */
  action: string;
  /** a number the text needs */
  n?: number;
  keyword?: string;
}

/** The next moves, most useful first – every number on the page comes with something to do about it. */
export function nextMoves(i: {
  configured: boolean;
  keywords: readonly string[];
  scans: readonly { keyword: string; stats: ScanStats; created_at: string }[];
  rating: number | null;
  total: number | null;
  website: { score: number; errors: number } | null;
  websiteUrl: string;
  now?: number;
}): Move[] {
  const out: Move[] = [];
  if (!i.configured) out.push({ id: 'connect-google', impact: 'high', action: 'settings/reviews' });
  if (!i.keywords.length) out.push({ id: 'add-searches', impact: 'high', action: 'searches' });
  const now = i.now ?? Date.now();
  const unscanned = i.keywords.filter((k) => !i.scans.some((s) => s.keyword === k));
  if (i.configured && unscanned.length) out.push({ id: 'run-scan', impact: 'high', action: 'scan', keyword: unscanned[0] });
  const weak = [...i.scans].sort((a, b) => a.stats.top3 - b.stats.top3)[0];
  if (weak && weak.stats.top3 < 50) out.push({ id: 'profile-keywords', impact: 'high', action: 'maps', keyword: weak.keyword, n: weak.stats.top3 });
  if (i.configured && (i.rating == null || i.rating < 4.6 || (i.total ?? 0) < 50)) out.push({ id: 'reviews', impact: i.rating != null && i.rating < 4.2 ? 'high' : 'medium', action: 'reviews', n: i.total ?? 0 });
  if (!i.websiteUrl) out.push({ id: 'add-website', impact: 'medium', action: 'searches' });
  else if (!i.website) out.push({ id: 'website-check', impact: 'medium', action: 'website-check' });
  if (i.website && i.website.errors > 0) out.push({ id: 'website-fix', impact: i.website.score < 60 ? 'high' : 'medium', action: 'website', n: i.website.errors });
  const oldest = i.scans.reduce((m, s) => Math.min(m, Date.parse(s.created_at) || now), now);
  if (i.scans.length && now - oldest > 30 * 864e5) out.push({ id: 'rescan', impact: 'medium', action: 'scan' });
  return out.slice(0, 5);
}

/** Search words as the owner typed them: trimmed, deduplicated (case-insensitive), at most five of up to 80 characters. */
export function cleanKeywords(v: unknown): string[] {
  const list: unknown[] = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\n|,/) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const k = String(raw ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    if (!k || seen.has(k.toLowerCase())) continue;
    seen.add(k.toLowerCase());
    out.push(k);
    if (out.length >= MAX_KEYWORDS) break;
  }
  return out;
}

/**
 * The sample report shown before a business is set up, clearly labelled as made up: a fictitious electrician with a grid
 * that is strong near the shop and weaker towards the edges, four fictitious competitors and a website check.
 */
export function sampleReport() {
  const center = { lat: 39.7392, lng: -104.9903 };
  const size = 7;
  const pts = gridPoints(center, size, 1.6);
  const half = (size - 1) / 2;
  const points: GridPoint[] = pts.map((p, idx) => {
    const r = Math.floor(idx / size) - half;
    const c = (idx % size) - half;
    const d = Math.sqrt(r * r + c * c);
    const wobble = ((idx * 7) % 5) - 2;
    const rank = Math.max(1, Math.round(1 + d * 2.6 + wobble * 0.8 + (c > 1 ? 2 : 0)));
    return { ...p, rank: rank > 20 ? 0 : rank };
  });
  const stats = scanStats(points);
  const steps = 7;
  const history = Array.from({ length: steps }, (_, i) => ({
    date: new Date(Date.UTC(2026, 0, 5) + i * 14 * 864e5).toISOString(),
    top3: Math.max(5, stats.top3 - (steps - 1 - i) * 3),
    avg: stats.avg == null ? null : Math.round((stats.avg + (steps - 1 - i) * 0.6) * 10) / 10,
  }));
  const leaders: Leader[] = [
    { place_id: 's1', name: 'Northside Electric', me: false, top3: 41, avg: 3.4, rating: 4.7, reviews: 318 },
    { place_id: 'me', name: 'Bright Spark Electric', me: true, top3: stats.top3, avg: stats.avg, rating: 4.6, reviews: 142 },
    { place_id: 's2', name: 'Volt & Co.', me: false, top3: 22, avg: 6.1, rating: 4.4, reviews: 97 },
    { place_id: 's3', name: 'Brightline Electrical', me: false, top3: 12, avg: 8.9, rating: 4.8, reviews: 61 },
    { place_id: 's4', name: 'Current Pros', me: false, top3: 6, avg: 11.2, rating: 4.2, reviews: 38 },
  ].sort((a, b) => b.top3 - a.top3);
  const website = {
    url: 'https://example.com',
    score: 74,
    errors: 2,
    warnings: 2,
    checked_at: '2026-03-26T09:00:00.000Z',
    // the check's own texts (services/site-seo.ts), so they show in the app's language like a real check
    issues: [
      { level: 'error', message: 'Keine Meta-Beschreibung.', hint: 'Unter SEO 1–2 Sätze (50–160 Zeichen) eintragen – sie erscheinen in den Suchergebnissen.' },
      { level: 'error', message: 'Die Seite läuft ohne HTTPS.', hint: 'Ein SSL-Zertifikat einrichten (meist kostenlos über den Hoster) – Browser warnen sonst vor der Seite.' },
      { level: 'warning', message: '6 von 14 Bildern ohne Alternativtext.', hint: 'Im Bild-Block einen kurzen beschreibenden Alternativtext eintragen – gut für Google-Bildersuche und Barrierefreiheit.' },
      { level: 'warning', message: 'Die Seite lädt langsam (3.8 s bis zur Antwort).', hint: 'Hosting, Bildgrößen und Plugins prüfen – unter 1 s ist gut.' },
    ],
  };
  const scan = { id: 'sample', keyword: 'electrician near me', size, spacing_km: 1.6, center, points, stats, leaders, created_at: '2026-03-26T09:00:00.000Z', history };
  const rating = 4.6;
  const total = 142;
  const parts = { maps: mapsScore(stats), reviews: reviewScore(rating, total), website: website.score };
  const moves: Move[] = [
    { id: 'profile-keywords', impact: 'high', action: 'maps', keyword: 'electrician near me', n: stats.top3 },
    { id: 'reviews', impact: 'medium', action: 'reviews', n: total },
    { id: 'website-fix', impact: 'medium', action: 'website', n: 2 },
  ];
  return {
    sample: true as const,
    configured: false,
    business: { name: 'Bright Spark Electric', address: 'Sample address, Denver, CO', rating, total },
    settings: { keywords: ['electrician near me', 'emergency electrician', 'ev charger installation'], grid_size: size, spacing_km: 1.6, website: 'https://example.com' },
    scans: [scan],
    website,
    parts,
    score: overallScore(parts),
    moves,
  };
}
