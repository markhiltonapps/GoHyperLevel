import type { App, Module } from '../core/app.js';
import { HttpError, bad, type Ctx } from '../core/http.js';
import { openSecret } from '../core/secrets.js';
import { id, now } from '../core/util.js';
import { errorText } from '../i18n/errors-en.js';
import { errorTextEs } from '../i18n/errors-es.js';
import { installContentLang } from '../i18n/content-lang.js';
import { safeFetch } from '../services/net.js';
import { checkSeo, externalSeoIssues, seoScore } from '../services/site-seo.js';
import {
  GRID_SIZES,
  cleanKeywords,
  gridPoints,
  leadersOf,
  mapsScore,
  nextMoves,
  overallScore,
  reviewScore,
  sampleReport,
  scanStats,
  type GridPoint,
  type Leader,
  type ScanStats,
} from '../services/visibility.js';

/**
 * Sichtbarkeit (docs/visibility.md): one score for how easily a sub-account's business is found, from a local rank grid on
 * Google Maps, its Google rating and its website check, with the next moves. Google is reached with the Places API key and
 * Place ID saved for Google reviews (modules/google-reviews.ts, Settings → Reviews) – nothing new to sign up for. A grid
 * search only asks for place ids (the Places "IDs only" request); names and ratings are read for the few leaders only.
 * Until a business is set up the page shows a sample report, clearly labelled as made up (services/visibility.ts).
 */

const PLACES = 'https://places.googleapis.com/v1';
const PARALLEL = 6;

const fetcher = (app: App): typeof fetch => app.services.googleFetch ?? fetch;

async function google(app: App, key: string, path: string, mask: string, body?: unknown) {
  let r: Response;
  try {
    r = await fetcher(app)(`${PLACES}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': mask, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new HttpError(502, `Google nicht erreichbar: ${(e as Error).message}`);
  }
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, `Google: ${j?.error?.message || `Fehler ${r.status}`}`);
  return j;
}

/** Runs `fn` over `items`, `n` at a time, keeping the order. */
async function pool<T, R>(items: readonly T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/** The website check's texts are German (services/site-seo.ts); they are shown in the language of the web app, like error texts. */
const translatorFor = (ctx: Ctx): ((s: string) => string) => {
  const lang = String(ctx.req.headers['x-pghl-lang'] ?? '') || (installContentLang() === 'en' ? 'en' : '');
  return lang === 'en' ? errorText : lang === 'es' ? errorTextEs : (s) => s;
};

const parse = <T>(s: unknown, fallback: T): T => {
  try {
    return typeof s === 'string' && s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};

export const visibilityModule: Module = {
  name: 'visibility',
  migrations: [
    [
      '001-init',
      `
      CREATE TABLE vis_settings (
        location_id TEXT PRIMARY KEY REFERENCES locations(id) ON DELETE CASCADE,
        keywords TEXT NOT NULL DEFAULT '[]', grid_size INTEGER NOT NULL DEFAULT 5, spacing_km REAL NOT NULL DEFAULT 1.5,
        website TEXT NOT NULL DEFAULT '', center_lat REAL, center_lng REAL, center_place TEXT NOT NULL DEFAULT '',
        website_check TEXT, updated_at TEXT NOT NULL
      );
      CREATE TABLE vis_scans (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE, keyword TEXT NOT NULL,
        grid_size INTEGER NOT NULL, spacing_km REAL NOT NULL, center_lat REAL NOT NULL, center_lng REAL NOT NULL,
        points TEXT NOT NULL, leaders TEXT NOT NULL, avg REAL, top3 INTEGER NOT NULL, top10 INTEGER NOT NULL, found INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX vis_scans_loc ON vis_scans(location_id, keyword, created_at);
      `,
    ],
  ],
  register(app) {
    const { db, router } = app;

    const place = (loc: string) => db.get('SELECT api_key, place_id, place_name, place_address, rating, total FROM google_places WHERE location_id = ?', loc) as any;
    const configuredPlace = (loc: string) => {
      const p = place(loc);
      return p?.api_key && p.place_id ? p : null;
    };
    const companyWebsite = (loc: string) => String(((app.services.legalTexts?.profile?.(loc) ?? {}) as Record<string, string>).website ?? '');
    const settingsRow = (loc: string) => {
      let s = db.get('SELECT * FROM vis_settings WHERE location_id = ?', loc) as any;
      if (!s) {
        db.insert('vis_settings', { location_id: loc, website: companyWebsite(loc), updated_at: now() });
        s = db.get('SELECT * FROM vis_settings WHERE location_id = ?', loc);
      }
      return s;
    };
    const settingsOut = (s: any) => ({ keywords: parse<string[]>(s.keywords, []), grid_size: s.grid_size as number, spacing_km: s.spacing_km as number, website: s.website as string });

    const scanOut = (r: any) => {
      const stats: ScanStats = { avg: r.avg, top3: r.top3, top10: r.top10, found: r.found };
      return { id: r.id as string, keyword: r.keyword as string, size: r.grid_size as number, spacing_km: r.spacing_km as number, center: { lat: r.center_lat as number, lng: r.center_lng as number }, points: parse<GridPoint[]>(r.points, []), leaders: parse<Leader[]>(r.leaders, []), stats, created_at: r.created_at as string };
    };

    const report = (loc: string, ctx: Ctx) => {
      const tr = translatorFor(ctx);
      const p = configuredPlace(loc);
      const s = settingsRow(loc);
      const settings = settingsOut(s);
      if (!p) {
        // nothing set up yet: the sample report, with the real settings once there are any (the Searches tab saves them)
        const sample = sampleReport();
        const website = { ...sample.website, issues: sample.website.issues.map((i) => ({ ...i, message: tr(i.message), hint: tr(i.hint) })) };
        return { ...sample, website, settings: settings.keywords.length || settings.website ? settings : sample.settings };
      }
      const scans = settings.keywords
        .map((k) => {
          const rows = db.all('SELECT * FROM vis_scans WHERE location_id = ? AND keyword = ? ORDER BY created_at DESC LIMIT 12', loc, k) as any[];
          if (!rows.length) return null;
          return { ...scanOut(rows[0]), history: rows.reverse().map((r) => ({ date: r.created_at as string, top3: r.top3 as number, avg: r.avg as number | null })) };
        })
        .filter((x): x is NonNullable<typeof x> => !!x);
      const stored = parse<{ url: string; score: number; errors: number; warnings: number; checked_at: string; issues: { level: string; message: string; hint: string }[] } | null>(s.website_check, null);
      const website = stored && { ...stored, issues: stored.issues.map((i) => ({ ...i, message: tr(i.message), hint: tr(i.hint) })) };
      const maps = scans.length ? Math.round(scans.reduce((a, x) => a + mapsScore(x.stats), 0) / scans.length) : null;
      const parts = { maps, reviews: reviewScore(p.rating, p.total), website: website?.score ?? null };
      return {
        sample: false,
        configured: true,
        business: { name: p.place_name as string, address: p.place_address as string, rating: p.rating as number | null, total: p.total as number | null },
        settings,
        scans,
        website,
        parts,
        // no score from reviews and website alone: the map is half of it and the part people notice first
        score: maps == null ? null : overallScore(parts),
        moves: nextMoves({ configured: true, keywords: settings.keywords, scans, rating: p.rating, total: p.total, website, websiteUrl: settings.website }),
      };
    };

    router.get('/api/visibility', 'location', (ctx) => report(ctx.locationId, ctx));

    router.put('/api/visibility/settings', 'location', (ctx) => {
      const b = ctx.body ?? {};
      const s = settingsRow(ctx.locationId);
      const size = (GRID_SIZES as readonly number[]).includes(Number(b.grid_size)) ? Number(b.grid_size) : s.grid_size;
      const spacing = Number(b.spacing_km);
      let website = typeof b.website === 'string' ? b.website.trim().slice(0, 300) : s.website;
      if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
      if (website) {
        try {
          new URL(website);
        } catch {
          throw bad('Ungültige Website-Adresse');
        }
      }
      db.run(
        'UPDATE vis_settings SET keywords = ?, grid_size = ?, spacing_km = ?, website = ?, website_check = CASE WHEN website = ? THEN website_check ELSE NULL END, updated_at = ? WHERE location_id = ?',
        JSON.stringify(b.keywords !== undefined ? cleanKeywords(b.keywords) : parse<string[]>(s.keywords, [])),
        size,
        Number.isFinite(spacing) && spacing >= 0.3 && spacing <= 10 ? Math.round(spacing * 10) / 10 : s.spacing_km,
        website,
        website,
        now(),
        ctx.locationId,
      );
      return report(ctx.locationId, ctx);
    });

    /** Where the business is: read once from the Place ID (and again when the Place ID changes). */
    const centerOf = async (loc: string, p: any, s: any) => {
      if (s.center_lat != null && s.center_lng != null && s.center_place === p.place_id) return { lat: s.center_lat as number, lng: s.center_lng as number };
      const j = await google(app, openSecret(app, p.api_key), `/places/${encodeURIComponent(p.place_id)}`, 'location');
      const lat = Number(j?.location?.latitude);
      const lng = Number(j?.location?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw bad('Google kennt für diesen Eintrag keinen Standort');
      db.run('UPDATE vis_settings SET center_lat = ?, center_lng = ?, center_place = ? WHERE location_id = ?', lat, lng, p.place_id, loc);
      return { lat, lng };
    };

    const scan = async (loc: string, keyword: string) => {
      const p = configuredPlace(loc);
      if (!p) throw bad('Erst Google einrichten: API-Schlüssel und Place ID unter Einstellungen → Bewertungen');
      const s = settingsRow(loc);
      const key = openSecret(app, p.api_key);
      const center = await centerOf(loc, p, s);
      const pts = gridPoints(center, s.grid_size, s.spacing_km);
      const radius = Math.max(500, Math.min(50_000, Math.round(s.spacing_km * 1000)));
      const lists = await pool(pts, PARALLEL, async (pt) => {
        const j = await google(app, key, '/places:searchText', 'places.id', { textQuery: keyword, pageSize: 20, locationBias: { circle: { center: { latitude: pt.lat, longitude: pt.lng }, radius } } });
        return (Array.isArray(j?.places) ? j.places : []).map((x: any) => String(x?.id ?? '')).filter(Boolean) as string[];
      });
      const points: GridPoint[] = pts.map((pt, i) => {
        const at = lists[i].indexOf(p.place_id);
        return { ...pt, rank: at >= 0 && at < 20 ? at + 1 : 0 };
      });
      const stats = scanStats(points);
      // names and ratings for the leaders (a handful of detail requests; the business itself is known)
      const leaders: Leader[] = await pool(leadersOf(lists, p.place_id, 5), PARALLEL, async (l) => {
        if (l.me) return { ...l, name: p.place_name || '–', rating: p.rating ?? null, reviews: p.total ?? null };
        const d: any = await google(app, key, `/places/${encodeURIComponent(l.place_id)}`, 'displayName,rating,userRatingCount').catch(() => ({}));
        return { ...l, name: String(d?.displayName?.text ?? '–'), rating: typeof d?.rating === 'number' ? d.rating : null, reviews: typeof d?.userRatingCount === 'number' ? d.userRatingCount : null };
      });
      db.insert('vis_scans', {
        id: id(),
        location_id: loc,
        keyword,
        grid_size: s.grid_size,
        spacing_km: s.spacing_km,
        center_lat: center.lat,
        center_lng: center.lng,
        points: JSON.stringify(points),
        leaders: JSON.stringify(leaders),
        avg: stats.avg,
        top3: stats.top3,
        top10: stats.top10,
        found: stats.found,
        created_at: now(),
      });
    };

    /** Scans one search (or every tracked one). One scan per sub-account at a time. */
    const running = new Set<string>();
    router.post('/api/visibility/scan', 'location', async (ctx) => {
      const loc = ctx.locationId;
      const keywords = parse<string[]>(settingsRow(loc).keywords, []);
      const wanted = typeof ctx.body?.keyword === 'string' && ctx.body.keyword ? [String(ctx.body.keyword)] : keywords;
      if (!wanted.length) throw bad('Erst eine Suche hinzufügen, zum Beispiel „Elektriker in der Nähe“');
      if (wanted.some((k) => !keywords.includes(k))) throw bad('Diese Suche wird nicht verfolgt');
      if (running.has(loc)) throw new HttpError(409, 'Läuft schon – gleich fertig');
      running.add(loc);
      try {
        for (const k of wanted) await scan(loc, k);
      } finally {
        running.delete(loc);
      }
      return report(loc, ctx);
    });

    /** Checks the business website like the SEO check (fetched safely) and keeps the result for the score. */
    router.post('/api/visibility/website-check', 'location', async (ctx) => {
      const loc = ctx.locationId;
      const url = String(settingsRow(loc).website ?? '');
      if (!url) throw bad('Erst die Website-Adresse eintragen');
      const started = Date.now();
      let res;
      try {
        res = await safeFetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; NeatoOS-Visibility)', accept: 'text/html' }, timeoutMs: 12_000, maxBytes: 3 * 1024 * 1024 });
      } catch (e) {
        throw bad(`Seite nicht erreichbar: ${(e as Error).message}`);
      }
      const html = await res.text();
      const { issues } = checkSeo(html, { host: new URL(url).hostname });
      const all = [...externalSeoIssues(html, { url, status: res.status, ms: Date.now() - started, bytes: Buffer.byteLength(html) }), ...issues];
      const order = { error: 0, warning: 1, info: 2 } as const;
      all.sort((a, b) => order[a.level] - order[b.level]);
      const check = { url, score: seoScore(all), errors: all.filter((i) => i.level === 'error').length, warnings: all.filter((i) => i.level === 'warning').length, checked_at: now(), issues: all.slice(0, 20) };
      db.run('UPDATE vis_settings SET website_check = ?, updated_at = ? WHERE location_id = ?', JSON.stringify(check), now(), loc);
      return report(loc, ctx);
    });
  },
};
