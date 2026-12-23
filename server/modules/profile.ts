import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Module } from '../core/app.js';
import type { Db } from '../core/db.js';
import { contentMatches } from '../core/files.js';
import { bad, HttpError, notFound, str, type RawResult } from '../core/http.js';
import { findSiteLogo, siteUrl } from '../services/site-logo.js';

/**
 * Your own profile (docs/settings.md#profile): the name everyone sees and a profile picture. The picture shows instead of the
 * initials in the Team chat, in meetings (when the camera is off), in task lists and next to your name in the menu.
 * Company name and company logo show on your name bar in meetings (docs/team-chat.md#look).
 *
 *   PUT    /api/me/profile        user – {name?, company?} your name (also on your earlier Team-chat messages), your company
 *   POST   /api/me/company-logo   user – {data} the logo as data URL (PNG keeps a transparent background; ≤ 1 MB)
 *   DELETE /api/me/company-logo   user – no logo
 *   GET    /api/company-logos/:id user – the logo (?v=version)
 *   POST   /api/me/avatar         user – {data} a picture as data URL (JPEG, PNG or WebP, ≤ 1 MB; the app sends 320×320)
 *   DELETE /api/me/avatar         user – back to the initials
 *   GET    /api/avatars           user – {items: {userId: version}} who has a picture (the app loads it once)
 *   GET    /api/avatars/:id       user – the picture (?v=version: cached for a long time)
 *
 * Meeting guests have no login; they see pictures through the meeting (modules/teamchat-meet.ts, /api/public/meet/avatar/…).
 */

export const AVATAR_BYTES = 1024 * 1024;
const dirOf = (dataDir: string) => join(dataDir, 'avatars');

const logoDirOf = (dataDir: string) => join(dataDir, 'company-logos');

/** A picture file a person keeps in their row (column `col`, folder `dir`): path, type and version, or null. */
function fileOf(db: Db, dir: string, col: 'avatar' | 'company_logo', userId: string | null | undefined): { path: string; mime: string; v: string } | null {
  if (!userId) return null;
  const row = db.get<Record<string, string | null>>(`SELECT ${col} AS f FROM users WHERE id = ?`, userId);
  const f = row?.f;
  if (!f) return null;
  const path = join(dir, f);
  if (!existsSync(path)) return null;
  const ext = f.split('.').pop();
  return { path, mime: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg', v: f.replace(/^.*-|\.\w+$/g, '') };
}

/** The file and version of a person's picture, or null. Also used by the meeting rooms. */
export const avatarOf = (db: Db, dataDir: string, userId: string | null | undefined) => fileOf(db, dirOf(dataDir), 'avatar', userId);
/** The file and version of a person's company logo, or null. Also used by the meeting rooms. */
export const companyLogoOf = (db: Db, dataDir: string, userId: string | null | undefined) => fileOf(db, logoDirOf(dataDir), 'company_logo', userId);
/** A person's company name ('' when none). */
export const companyOf = (db: Db, userId: string | null | undefined) => (userId ? (db.get<{ company: string | null }>('SELECT company FROM users WHERE id = ?', userId)?.company ?? '') : '');

export const avatarResponse = (a: { path: string; mime: string }, cache: string): RawResult => ({
  __raw: true,
  status: 200,
  headers: { 'content-type': a.mime, 'cache-control': cache, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" },
  body: readFileSync(a.path),
});

export const profileModule: Module = {
  name: 'profile',
  migrations: [
    ['001-avatar', `ALTER TABLE users ADD COLUMN avatar TEXT;`],
    ['002-company', `ALTER TABLE users ADD COLUMN company TEXT; ALTER TABLE users ADD COLUMN company_logo TEXT;`],
  ],
  register(app) {
    const { router, db } = app;
    const dir = dirOf(app.config.dataDir);
    const urlOf = (userId: string) => {
      const a = avatarOf(db, app.config.dataDir, userId);
      return a ? `/api/avatars/${userId}?v=${a.v}` : null;
    };
    const logoDir = logoDirOf(app.config.dataDir);
    const logoUrlOf = (userId: string) => {
      const a = companyLogoOf(db, app.config.dataDir, userId);
      return a ? `/api/company-logos/${userId}?v=${a.v}` : null;
    };
    // /api/me carries the picture, company and logo, so the menu and the profile card show them right away
    app.services.meFields = [...(app.services.meFields ?? []), (user: { id: string }) => ({ avatar_url: urlOf(user.id), company: companyOf(db, user.id), company_logo_url: logoUrlOf(user.id) })];
    app.services.avatarUrl = urlOf;

    router.put('/api/me/profile', 'user', (ctx) => {
      const u = ctx.user!;
      let company: string | undefined;
      if (ctx.body?.company !== undefined) {
        company = str(ctx.body.company, 'Firma', { max: 60 }).replace(/\s+/g, ' ').trim();
        db.run('UPDATE users SET company = ? WHERE id = ?', company || null, u.id);
        if (ctx.body?.name === undefined) return { name: u.name, company };
      }
      const name = str(ctx.body?.name, 'Name', { required: true, max: 80 }).replace(/\s+/g, ' ').trim();
      if (name.length < 2) throw bad('Bitte gib deinen Namen ein (mindestens 2 Zeichen).');
      if (name === u.name) return { name, company };
      db.run('UPDATE users SET name = ? WHERE id = ?', name, u.id);
      // the Team chat shows the author's name on each message: the earlier ones follow
      if (db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'teamchat_messages'")?.n)
        db.run("UPDATE teamchat_messages SET author_name = ? WHERE author_id = ? AND kind = 'user'", name, u.id);
      app.services.audit?.({ ctx, action: 'me.profile.name', summary: `${u.name} → ${name}` });
      return { name, company };
    });

    app.services.bodyLimits = [...(app.services.bodyLimits ?? []), { match: (method: string, path: string) => method === 'POST' && (path === '/api/me/avatar' || path === '/api/me/company-logo'), bytes: 2 * 1024 * 1024 }];
    /** A picture sent as data URL, checked: JPEG, PNG or WebP whose bytes match, ≤ 1 MB. */
    const pictureOf = (data: unknown) => {
      const m = String(data ?? '').match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
      if (!m) throw bad('Erlaubt sind Bilder als JPG, PNG oder WebP.');
      const buf = Buffer.from(m[2], 'base64');
      if (!buf.length || !contentMatches(m[1], buf)) throw bad('Dateiinhalt passt nicht zum Dateityp');
      if (buf.length > AVATAR_BYTES) throw bad('Bild größer als 1 MB');
      return { buf, ext: m[1] === 'image/jpeg' ? 'jpg' : m[1].slice(6) };
    };

    router.post('/api/me/company-logo', 'user', (ctx) => {
      const u = ctx.user!;
      const { buf, ext } = pictureOf(ctx.body?.data);
      mkdirSync(logoDir, { recursive: true });
      const old = db.get<{ company_logo: string | null }>('SELECT company_logo FROM users WHERE id = ?', u.id)?.company_logo;
      const file = `${u.id}-${Date.now().toString(36)}.${ext}`;
      writeFileSync(join(logoDir, file), buf);
      db.run('UPDATE users SET company_logo = ? WHERE id = ?', file, u.id);
      if (old && existsSync(join(logoDir, old))) unlinkSync(join(logoDir, old));
      app.services.audit?.({ ctx, action: 'me.profile.logo', summary: u.email });
      return { company_logo_url: logoUrlOf(u.id) };
    });
    // "Fill in from website": the logo found on the company's site, for the browser to fit and upload above (nothing stored here)
    const looked = new Map<string, number[]>();
    router.post('/api/me/company-logo/from-site', 'user', async (ctx) => {
      const u = ctx.user!;
      const now = Date.now();
      const recent = (looked.get(u.id) ?? []).filter((t) => now - t < 60_000);
      if (recent.length >= 10) throw new HttpError(429, 'Zu viele Versuche – bitte in einer Minute noch einmal.');
      looked.set(u.id, [...recent, now]);
      if (!siteUrl(ctx.body?.url)) throw bad('Bitte gib eine Web-Adresse ein, z. B. muster-gmbh.de');
      const logo = await findSiteLogo(ctx.body?.url);
      if (!logo) throw notFound('Auf dieser Website wurde kein Logo gefunden – lade es bitte selbst hoch.');
      return logo;
    });
    router.delete('/api/me/company-logo', 'user', (ctx) => {
      const u = ctx.user!;
      const old = db.get<{ company_logo: string | null }>('SELECT company_logo FROM users WHERE id = ?', u.id)?.company_logo;
      db.run('UPDATE users SET company_logo = NULL WHERE id = ?', u.id);
      if (old && existsSync(join(logoDir, old))) unlinkSync(join(logoDir, old));
      return { company_logo_url: null };
    });
    router.get('/api/company-logos/:id', 'user', (ctx): RawResult => {
      const a = companyLogoOf(db, app.config.dataDir, ctx.params.id);
      if (!a) throw notFound('Kein Logo');
      return avatarResponse(a, ctx.query.get('v') === a.v ? 'private, max-age=31536000, immutable' : 'private, no-cache');
    });
    router.post('/api/me/avatar', 'user', (ctx) => {
      const u = ctx.user!;
      const { buf, ext } = pictureOf(ctx.body?.data);
      mkdirSync(dir, { recursive: true });
      const old = db.get<{ avatar: string | null }>('SELECT avatar FROM users WHERE id = ?', u.id)?.avatar;
      const file = `${u.id}-${Date.now().toString(36)}.${ext}`;
      writeFileSync(join(dir, file), buf);
      db.run('UPDATE users SET avatar = ? WHERE id = ?', file, u.id);
      if (old && existsSync(join(dir, old))) unlinkSync(join(dir, old));
      app.services.audit?.({ ctx, action: 'me.profile.avatar', summary: u.email });
      return { avatar_url: urlOf(u.id) };
    });
    router.delete('/api/me/avatar', 'user', (ctx) => {
      const u = ctx.user!;
      const old = db.get<{ avatar: string | null }>('SELECT avatar FROM users WHERE id = ?', u.id)?.avatar;
      db.run('UPDATE users SET avatar = NULL WHERE id = ?', u.id);
      if (old && existsSync(join(dir, old))) unlinkSync(join(dir, old));
      return { avatar_url: null };
    });

    router.get('/api/avatars', 'user', () => {
      const items: Record<string, string> = {};
      for (const r of db.all<{ id: string; avatar: string }>('SELECT id, avatar FROM users WHERE avatar IS NOT NULL')) items[r.id] = r.avatar.replace(/^.*-|\.\w+$/g, '');
      return { items };
    });
    router.get('/api/avatars/:id', 'user', (ctx): RawResult => {
      const a = avatarOf(db, app.config.dataDir, ctx.params.id);
      if (!a) throw notFound('Kein Profilbild');
      // the address carries the version (?v=), so a new picture is a new address
      return avatarResponse(a, ctx.query.get('v') === a.v ? 'private, max-age=31536000, immutable' : 'private, no-cache');
    });
  },
};
