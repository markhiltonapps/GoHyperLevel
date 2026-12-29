import { createReadStream, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Module } from '../core/app.js';
import { HttpError, bad, notFound, type Ctx } from '../core/http.js';
import { grants } from '../core/permissions.js';
import { id as newId, now, token } from '../core/util.js';
import { bytesOf } from './office.js';
import { safeFetch } from '../services/net.js';

/**
 * Library → Files: a file store that takes any type (audio, video, HTML, ZIP, old Office formats …) per sub-account.
 * Word, Excel, PowerPoint and PDF still go to Office (editable, with versions); everything else lands here.
 *
 * Each file gets an unguessable link (/library-files/<token>/<name>) so it can be used in websites and e-mails. Safety:
 * only types a browser shows without running code (images, audio, video, PDF, plain text) are served inline; everything
 * else – HTML, SVG, scripts, unknown – is a download (application/octet-stream, attachment). Every answer carries
 * nosniff and a sandbox CSP, so nothing can run on the app's origin. Range requests let video and audio seek.
 * docs/library.md.
 */

const MB = 1024 * 1024;
const envMb = (value: string | undefined, def: number) => {
  const n = Number(value);
  return Math.round((Number.isFinite(n) && n > 0 ? n : def) * MB);
};
/** Largest single file (PGHL_LIBRARY_MAX_MB, default 100 MB). */
export const libraryMaxFile = () => envMb(process.env.PGHL_LIBRARY_MAX_MB, 100);
/** Storage per sub-account (PGHL_LIBRARY_QUOTA_MB, default 5 GB). */
export const libraryQuota = () => envMb(process.env.PGHL_LIBRARY_QUOTA_MB, 5120);

const TYPES: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac', weba: 'audio/webm',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg', avi: 'video/x-msvideo', mkv: 'video/x-matroska',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', heic: 'image/heic', bmp: 'image/bmp', ico: 'image/x-icon', tif: 'image/tiff', tiff: 'image/tiff',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', md: 'text/markdown', html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', xml: 'application/xml',
  zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed', gz: 'application/gzip',
  doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint', rtf: 'application/rtf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', odp: 'application/vnd.oasis.opendocument.presentation',
  key: 'application/vnd.apple.keynote', pages: 'application/vnd.apple.pages', numbers: 'application/vnd.apple.numbers', epub: 'application/epub+zip', ics: 'text/calendar', vcf: 'text/vcard',
};
/** Shown in the browser; everything else is only downloaded. */
const INLINE = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/x-icon',
  'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg', 'audio/aac', 'audio/flac', 'audio/webm',
  'video/mp4', 'video/webm', 'video/quicktime', 'video/ogg', 'application/pdf', 'text/plain',
]);

const extOf = (name: string) => {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(name);
  return m ? m[1].toLowerCase() : '';
};
export const mimeOf = (name: string) => TYPES[extOf(name)] ?? 'application/octet-stream';
const kindOf = (mime: string) =>
  mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : mime.startsWith('video/') ? 'video' : mime === 'application/pdf' ? 'pdf' : mime.startsWith('text/') || /word|excel|powerpoint|opendocument|officedocument|rtf|keynote|pages|numbers|epub/.test(mime) ? 'document' : 'other';
/** A display name: no folders, no control characters, at most 200 characters. */
const cleanName = (raw: unknown) =>
  String(raw ?? '')
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 200);

type Row = { id: string; location_id: string; name: string; mime: string; size: number; file: string; token: string; created_by: string | null; created_by_name: string; created_at: string };

export const libraryFilesModule: Module = {
  name: 'library-files',
  migrations: [
    [
      '001-init',
      `
      CREATE TABLE library_files (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, file TEXT NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE,
        created_by TEXT, created_by_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
      );
      CREATE INDEX library_files_location ON library_files(location_id, created_at);
      `,
    ],
    [
      // Folders for the "Dateien" tab: one level, per sub-account. A file's place is kept by its key ('l-<id>' for this store,
      // 'o-<id>' for Office files), so Word/Excel/PowerPoint can sit in folders without Office knowing about them.
      '002-folders',
      `
      CREATE TABLE library_folders (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        name TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX library_folders_location ON library_folders(location_id, name);
      CREATE TABLE library_placement (
        location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        item_key TEXT NOT NULL, folder_id TEXT NOT NULL REFERENCES library_folders(id) ON DELETE CASCADE,
        PRIMARY KEY (location_id, item_key)
      );
      `,
    ],
    [
      // "Import a file list": which source path became which file, so running the same list again skips what is already here.
      '003-import-map',
      `
      CREATE TABLE library_import_map (
        location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        source_path TEXT NOT NULL, file_id TEXT NOT NULL, created_at TEXT NOT NULL,
        PRIMARY KEY (location_id, source_path)
      );
      `,
    ],
  ],
  register(app) {
    const { db, router } = app;
    const dir = join(app.config.dataDir, 'library');
    const PATH = /^\/api\/library-files$/;

    // Uploads come as raw bytes (application/octet-stream) up to the file limit, or as JSON with base64 (API clients).
    const prevLimit = app.services.rawBodyLimit;
    app.services.rawBodyLimit = (method: string, path: string, req: any, cookies: Record<string, string>): number | undefined =>
      method === 'POST' && PATH.test(path) && String(req.headers['content-type'] ?? '').startsWith('application/octet-stream') && (cookies.pghl_session || req.headers.authorization)
        ? libraryMaxFile() + 1024
        : prevLimit?.(method, path, req, cookies);
    app.services.bodyLimits = [
      ...(app.services.bodyLimits ?? []),
      { match: (m: string, p: string, req: any) => m === 'POST' && PATH.test(p) && String(req.headers['content-type'] ?? '').includes('json'), bytes: Math.ceil(libraryMaxFile() * 1.4) + 64 * 1024 },
    ];

    const used = (locId: string) => db.get<{ n: number }>('SELECT COALESCE(SUM(size), 0) AS n FROM library_files WHERE location_id = ?', locId)?.n ?? 0;
    const out = (r: Row) => ({
      id: r.id,
      name: r.name,
      mime: r.mime,
      kind: kindOf(r.mime),
      size: r.size,
      created_by: r.created_by,
      created_by_name: r.created_by_name,
      created_at: r.created_at,
      url: `${app.baseUrl()}/library-files/${r.token}/${encodeURIComponent(r.name)}`,
    });
    const get = (ctx: Ctx) => {
      const r = db.get<Row>('SELECT * FROM library_files WHERE id = ? AND location_id = ?', ctx.params.id, ctx.locationId);
      if (!r) throw notFound();
      return r;
    };
    const mayChange = (ctx: Ctx, r: Row) => !!ctx.user && (ctx.user.id === r.created_by || ctx.user.role === 'admin' || ctx.user.permissions === null || grants(ctx.user.permissions, 'settings'));
    const DENIED = 'Umbenennen oder Löschen darf nur, wer die Datei hochgeladen hat, oder wer Zugriff auf die Einstellungen hat.';

    router.get('/api/library-files', 'location', (ctx) => ({
      files: db.all<Row>('SELECT * FROM library_files WHERE location_id = ? ORDER BY created_at DESC LIMIT 2000', ctx.locationId).map(out),
      used: used(ctx.locationId),
      quota: libraryQuota(),
      max_file: libraryMaxFile(),
    }));

    router.post('/api/library-files', 'location', (ctx) => {
      const buf = bytesOf(ctx);
      if (!buf || !buf.length) throw bad('Die Datei ist leer.');
      const name = cleanName(ctx.query.get('name') ?? ctx.body?.name);
      if (!name) throw bad('Dateiname fehlt.');
      if (buf.length > libraryMaxFile()) throw new HttpError(413, 'Die Datei ist zu groß.');
      if (used(ctx.locationId) + buf.length > libraryQuota()) throw new HttpError(413, 'Der Speicher der Bibliothek ist voll – lösche Dateien, die du nicht mehr brauchst.');
      mkdirSync(dir, { recursive: true });
      // The stored name never comes from the client: a random id plus the extension, if it is a plain one.
      const ext = extOf(name);
      const file = `${newId(24)}${ext ? `.${ext}` : ''}`;
      writeFileSync(join(dir, file), buf);
      const row: Row = { id: newId(), location_id: ctx.locationId, name, mime: mimeOf(name), size: buf.length, file, token: token(18), created_by: ctx.user?.id ?? null, created_by_name: ctx.user?.name ?? '', created_at: now() };
      db.insert('library_files', row);
      return out(row);
    });

    router.patch('/api/library-files/:id', 'location', (ctx) => {
      const r = get(ctx);
      if (!mayChange(ctx, r)) throw new HttpError(403, DENIED);
      const name = cleanName(ctx.body?.name);
      if (!name) throw bad('Dateiname fehlt.');
      // The type stays the one of the upload: renaming "song.mp3" to "song.html" does not make it a web page.
      db.run('UPDATE library_files SET name = ? WHERE id = ?', name, r.id);
      return out({ ...r, name });
    });

    router.delete('/api/library-files/:id', 'location', (ctx) => {
      const r = get(ctx);
      if (!mayChange(ctx, r)) throw new HttpError(403, DENIED);
      db.run('DELETE FROM library_files WHERE id = ?', r.id);
      db.run('DELETE FROM library_placement WHERE location_id = ? AND item_key = ?', ctx.locationId, `l-${r.id}`);
      rmSync(join(dir, r.file), { force: true });
      return { ok: true };
    });

    // --- folders ---------------------------------------------------------------------------------------------------------
    const FOLDER_MAX = 200;
    const folderName = (raw: unknown) => {
      const n = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
      if (!n) throw bad('Ordnername fehlt.');
      return n;
    };
    const folderOf = (ctx: Ctx, id: unknown) => {
      const f = db.get<{ id: string; name: string }>('SELECT id, name FROM library_folders WHERE id = ? AND location_id = ?', String(id ?? ''), ctx.locationId);
      if (!f) throw notFound('Ordner nicht gefunden.');
      return f;
    };
    /** Only keys of files of this sub-account: 'l-<id>' (this store) or 'o-<id>' (Office). */
    const realKeys = (ctx: Ctx, raw: unknown): string[] => {
      if (!Array.isArray(raw)) throw bad('keys fehlt.');
      const keys = [...new Set(raw.map(String))].slice(0, 500);
      return keys.filter((k) => {
        const m = /^([lo])-([A-Za-z0-9_-]{1,64})$/.exec(k);
        if (!m) return false;
        const table = m[1] === 'l' ? 'library_files' : 'office_files';
        return !!db.get(`SELECT 1 FROM ${table} WHERE id = ? AND location_id = ?`, m[2], ctx.locationId);
      });
    };
    const listFolders = (locId: string) => ({
      folders: db.all<{ id: string; name: string; created_at: string; count: number }>(
        'SELECT f.id, f.name, f.created_at, (SELECT COUNT(*) FROM library_placement p WHERE p.folder_id = f.id) AS count FROM library_folders f WHERE f.location_id = ? ORDER BY f.name COLLATE NOCASE',
        locId,
      ),
      placement: Object.fromEntries(db.all<{ item_key: string; folder_id: string }>('SELECT item_key, folder_id FROM library_placement WHERE location_id = ?', locId).map((r) => [r.item_key, r.folder_id])),
    });

    router.get('/api/library-folders', 'location', (ctx) => listFolders(ctx.locationId));

    router.post('/api/library-folders', 'location', (ctx) => {
      const name = folderName(ctx.body?.name);
      if ((db.get<{ n: number }>('SELECT COUNT(*) AS n FROM library_folders WHERE location_id = ?', ctx.locationId)?.n ?? 0) >= FOLDER_MAX) throw bad('Zu viele Ordner.');
      if (db.get('SELECT 1 FROM library_folders WHERE location_id = ? AND name = ? COLLATE NOCASE', ctx.locationId, name)) throw bad('Einen Ordner mit diesem Namen gibt es schon.');
      const row = { id: newId(), location_id: ctx.locationId, name, created_at: now() };
      db.insert('library_folders', row);
      return { id: row.id, name, created_at: row.created_at, count: 0 };
    });

    router.patch('/api/library-folders/:id', 'location', (ctx) => {
      const f = folderOf(ctx, ctx.params.id);
      const name = folderName(ctx.body?.name);
      if (db.get('SELECT 1 FROM library_folders WHERE location_id = ? AND name = ? COLLATE NOCASE AND id <> ?', ctx.locationId, name, f.id)) throw bad('Einen Ordner mit diesem Namen gibt es schon.');
      db.run('UPDATE library_folders SET name = ? WHERE id = ?', name, f.id);
      return { ok: true };
    });

    // Deleting a folder never deletes files: they go back to "Alle Dateien".
    router.delete('/api/library-folders/:id', 'location', (ctx) => {
      const f = folderOf(ctx, ctx.params.id);
      db.tx(() => {
        db.run('DELETE FROM library_placement WHERE folder_id = ?', f.id);
        db.run('DELETE FROM library_folders WHERE id = ?', f.id);
      });
      return { ok: true };
    });

    /** Merge a folder into another: its files move over, then the emptied folder goes. Files are never deleted. */
    router.post('/api/library-folders/:id/merge', 'location', (ctx) => {
      const from = folderOf(ctx, ctx.params.id);
      const into = folderOf(ctx, ctx.body?.into);
      if (from.id === into.id) throw bad('Einen Ordner kann man nicht mit sich selbst zusammenführen.');
      let moved = 0;
      db.tx(() => {
        moved = db.run('UPDATE library_placement SET folder_id = ? WHERE folder_id = ? AND location_id = ?', into.id, from.id, ctx.locationId).changes;
        db.run('DELETE FROM library_folders WHERE id = ?', from.id);
      });
      return { moved, into: into.id, ...listFolders(ctx.locationId) };
    });

    /** Move files into a folder (`folder` = '' takes them out of every folder). */
    router.put('/api/library-folders/place', 'location', (ctx) => {
      const folder = String(ctx.body?.folder ?? '');
      const target = folder ? folderOf(ctx, folder).id : '';
      const keys = realKeys(ctx, ctx.body?.keys);
      db.tx(() => {
        for (const k of keys) {
          if (target) db.run('INSERT INTO library_placement (location_id, item_key, folder_id) VALUES (?, ?, ?) ON CONFLICT(location_id, item_key) DO UPDATE SET folder_id = excluded.folder_id', ctx.locationId, k, target);
          else db.run('DELETE FROM library_placement WHERE location_id = ? AND item_key = ?', ctx.locationId, k);
        }
      });
      return { moved: keys.length, ...listFolders(ctx.locationId) };
    });

    // --- import a file list ----------------------------------------------------------------------------------------------
    // Moving a whole library from another system: the person uploads a file list (JSON: path + download link per file,
    // e.g. from a previous platform's library export) and the server fetches the files one by one into this store, each
    // into a folder named after its path. Download links are short-lived signed links, so nothing else is needed; private
    // addresses are refused (safeFetch). Runs in the background, one list per sub-account at a time. docs/library.md#import.
    type ImportItem = { path: string; url: string; size: number };
    type ImportJob = { running: boolean; total: number; done: number; imported: number; skipped: number; failed: number; bytes: number; errors: { path: string; error: string }[]; started_at: string; finished_at: string | null };
    const jobs = new Map<string, ImportJob>();
    const IMPORT_MAX = 5000;
    const UUIDISH = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|.*--[0-9a-f]{6,}|\d{4}-\d{2}-\d{2}[_T].*)$/i;
    const segClean = (seg: string) => seg.replace(/[\u0000-\u001f\u007f"]/g, '').trim();
    /**
     * Path → folder (the first level only, so "Social posts/Neddy cutouts" doesn't become a second, near-identical folder)
     * and display name (the deeper meaningful levels go before the name). A slug like "new-year" reads "New year".
     */
    const placeOf = (path: string) => {
      const parts = path.split('/').map(segClean).filter(Boolean);
      const name = parts.pop() ?? '';
      const keep = parts.filter((p, i) => i === 0 || !UUIDISH.test(p));
      const top = keep[0] ?? '';
      const folder = (/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(top) ? (top.charAt(0).toUpperCase() + top.slice(1)).replace(/[-_]/g, ' ') : top).slice(0, 80);
      const deeper = keep.slice(1);
      return { folder, name: cleanName(deeper.length ? `${deeper.join(' – ')} – ${name}` : name) };
    };
    const mayImport = (ctx: Ctx) => !!ctx.user && (ctx.user.role === 'admin' || ctx.user.permissions === null || grants(ctx.user.permissions, 'settings'));
    /** Folders compare without case, spaces, dashes and underscores: "realtor-qr" goes into an existing "Realtor QR". */
    const folderKey = (name: string) => name.toLowerCase().replace(/[\s_-]+/g, '');
    const folderFor = (locId: string, name: string, cache: Map<string, string>) => {
      if (!name) return '';
      const hit = cache.get(folderKey(name));
      if (hit !== undefined) return hit;
      let f = db.all<{ id: string; name: string }>('SELECT id, name FROM library_folders WHERE location_id = ?', locId).find((x) => folderKey(x.name) === folderKey(name))?.id ?? '';
      if (!f && (db.get<{ n: number }>('SELECT COUNT(*) AS n FROM library_folders WHERE location_id = ?', locId)?.n ?? 0) < FOLDER_MAX) {
        f = newId();
        db.insert('library_folders', { id: f, location_id: locId, name, created_at: now() });
      }
      cache.set(folderKey(name), f);
      return f;
    };
    const fetchFile = (url: string): Promise<{ status: number; bytes?(): Promise<Buffer> }> =>
      (app.services.libraryImportFetch as ((u: string) => Promise<{ status: number; bytes?(): Promise<Buffer> }>) | undefined)?.(url) ?? safeFetch(url, { timeoutMs: 120_000, maxBytes: libraryMaxFile() });

    const runImport = async (locId: string, user: { id: string | null; name: string }, items: ImportItem[], job: ImportJob) => {
      const cache = new Map<string, string>();
      for (const it of items) {
        try {
          if (db.get('SELECT 1 FROM library_import_map WHERE location_id = ? AND source_path = ?', locId, it.path)) {
            job.skipped++;
            continue;
          }
          const { folder, name } = placeOf(it.path);
          if (!name) throw new Error('Dateiname fehlt');
          const r = await fetchFile(it.url);
          if (r.status < 200 || r.status >= 300 || !r.bytes) throw new Error(r.status === 403 || r.status === 410 ? 'Download-Link abgelaufen' : `HTTP ${r.status}`);
          const buf = await r.bytes();
          if (!buf.length) throw new Error('Datei ist leer');
          if (used(locId) + buf.length > libraryQuota()) throw new Error('Speicher der Bibliothek ist voll');
          mkdirSync(dir, { recursive: true });
          const ext = extOf(name);
          const file = `${newId(24)}${ext ? `.${ext}` : ''}`;
          writeFileSync(join(dir, file), buf);
          const row: Row = { id: newId(), location_id: locId, name, mime: mimeOf(name), size: buf.length, file, token: token(18), created_by: user.id, created_by_name: user.name, created_at: now() };
          db.tx(() => {
            db.insert('library_files', row);
            db.insert('library_import_map', { location_id: locId, source_path: it.path, file_id: row.id, created_at: now() });
            const f = folderFor(locId, folder, cache);
            if (f) db.run('INSERT INTO library_placement (location_id, item_key, folder_id) VALUES (?, ?, ?) ON CONFLICT(location_id, item_key) DO UPDATE SET folder_id = excluded.folder_id', locId, `l-${row.id}`, f);
          });
          job.imported++;
          job.bytes += buf.length;
        } catch (e) {
          job.failed++;
          if (job.errors.length < 50) job.errors.push({ path: it.path, error: e instanceof Error ? e.message : String(e) });
        } finally {
          job.done++;
        }
      }
      job.running = false;
      job.finished_at = now();
    };

    router.get('/api/library-files/import', 'location', (ctx) => ({ job: jobs.get(ctx.locationId) ?? null }));

    router.post('/api/library-files/import', 'location', (ctx) => {
      if (!mayImport(ctx)) throw new HttpError(403, 'Eine Dateiliste importieren darf nur, wer Zugriff auf die Einstellungen hat.');
      if (jobs.get(ctx.locationId)?.running) throw new HttpError(409, 'Ein Import läuft schon – warte, bis er fertig ist.');
      const raw = Array.isArray(ctx.body?.items) ? ctx.body.items : null;
      if (!raw || !raw.length) throw bad('Die Liste enthält keine Dateien.');
      if (raw.length > IMPORT_MAX) throw bad(`Höchstens ${IMPORT_MAX} Dateien pro Liste.`);
      const seen = new Set<string>();
      const items: ImportItem[] = [];
      for (const it of raw) {
        const path = String(it?.path ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/^\/+/, '').trim().slice(0, 1000);
        const url = String(it?.url ?? '').trim();
        if (!path || seen.has(path)) continue;
        if (!/^https:\/\//i.test(url)) throw bad('Jede Datei braucht einen https-Download-Link.');
        seen.add(path);
        items.push({ path, url, size: Math.max(0, Number(it?.size) || 0) });
      }
      const fresh = items.filter((it) => !db.get('SELECT 1 FROM library_import_map WHERE location_id = ? AND source_path = ?', ctx.locationId, it.path));
      const need = fresh.reduce((n, it) => n + it.size, 0);
      if (used(ctx.locationId) + need > libraryQuota()) throw new HttpError(413, 'Die Dateien passen nicht in den Speicher der Bibliothek – lösche Dateien oder importiere eine kürzere Liste.');
      const job: ImportJob = { running: true, total: items.length, done: 0, imported: 0, skipped: 0, failed: 0, bytes: 0, errors: [], started_at: now(), finished_at: null };
      jobs.set(ctx.locationId, job);
      const done = runImport(ctx.locationId, { id: ctx.user?.id ?? null, name: ctx.user?.name ?? '' }, items, job);
      app.services.libraryImportDone = done; // tests wait on it
      return { job };
    });

    router.get('/library-files/:token/:name', 'public', (ctx) => {
      const r = db.get<Row>('SELECT * FROM library_files WHERE token = ?', ctx.params.token);
      const path = r && join(dir, r.file);
      if (!r || !path || !existsSync(path)) throw notFound();
      const size = statSync(path).size;
      const inline = INLINE.has(r.mime);
      const ascii = r.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
      const headers: Record<string, string> = {
        'content-type': inline ? r.mime : 'application/octet-stream',
        'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(r.name)}`,
        'x-content-type-options': 'nosniff',
        'content-security-policy': "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'",
        'cross-origin-resource-policy': 'cross-origin',
        'cache-control': 'public, max-age=86400',
        'accept-ranges': 'bytes',
      };
      // Video and audio players ask for parts of the file (seeking).
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(ctx.req.headers.range ?? ''));
      if (m && size > 0 && (m[1] || m[2])) {
        let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
        let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        if (start >= size || start > end) return { __raw: true, status: 416, headers: { 'content-range': `bytes */${size}` }, body: '' };
        start = Math.max(0, start);
        end = Math.max(start, end);
        return { __raw: true, status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) }, body: createReadStream(path, { start, end }) };
      }
      return { __raw: true, status: 200, headers: { ...headers, 'content-length': String(size) }, body: createReadStream(path) };
    });
  },
};
