import type { Module } from '../core/app.js';
import { HttpError, bad } from '../core/http.js';
import { id, now } from '../core/util.js';
import type { ComposioApi, Connection } from './composio.js';
import { SOCIAL_DRIVERS, type DriverCtx, type SocialDriver, type SocialTarget } from '../services/social-composio.js';

/**
 * Social Planner channels through Composio: a sub-account's social apps connected under Apps → Composio (or from the
 * planner's "Connect channel") become planner channels, one per posting target (a LinkedIn profile or company page,
 * a Facebook page …). Composio has no scheduler, so the posts live here (`social_composio_posts`) and the tick
 * publishes them when they are due, through Composio's tools. See docs/social-planner.md#composio.
 *
 * Channel ids look like `cx:<connection id>:<target id>` (the target id may contain colons, e.g. a LinkedIn URN).
 * Several accounts of one platform (four LinkedIn logins …) are several connections; every call names its connection.
 */

const TARGET_TTL_MS = 6 * 3600_000;
const MAX_ATTEMPTS = 3;
const RETRY_MS = 5 * 60_000;
/** Largest file handed to a platform: images 10 MB, videos 512 MB. */
const MAX_IMAGE = 10 * 1024 * 1024;
const MAX_VIDEO = 512 * 1024 * 1024;
const MIME_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };

export interface ComposioChannel {
  id: string;
  name: string;
  identifier: string;
  picture: string;
  profile: string | null;
  disabled: boolean;
  supported: boolean;
  video: boolean;
  limit: number | null;
  label: string;
  via: 'composio';
  /** Signed in, but the platform did not say which profile or page it is yet: `quota` = its daily API allowance is used up. */
  problem?: 'quota' | 'unavailable';
}

export interface ComposioPostInput {
  channelIds: string[];
  content: string;
  thread: string[];
  images: string[];
  /** One public video URL (then no images). */
  video?: string;
  title?: string;
  type: 'now' | 'schedule' | 'draft';
  date: string;
  groupId: string;
  source: string;
  userId: string | null;
}

export interface SocialComposioApi {
  available(loc: string): boolean;
  channels(loc: string, fresh?: boolean): Promise<ComposioChannel[]>;
  connectable(): { toolkit: string; label: string }[];
  isChannel(channelId: string): boolean;
  /** Throws when a post cannot go to one of the channels (too long, image missing, app disconnected …). */
  check(loc: string, input: ComposioPostInput): void;
  /** Validates and stores the posts (one per channel); due ones are published right away in the background. */
  create(loc: string, input: ComposioPostInput): string[];
  posts(loc: string, from: string, to: string): any[];
  /** Deletes a post that is not published yet; false when the id is not a Composio post of this sub-account. */
  remove(loc: string, postId: string): boolean;
  publishNow(loc: string, postId: string): boolean;
  publishDue(): Promise<number>;
  /**
   * Removes a channel: disconnects the sign-in behind it – and every other sign-in of the same account (the same profile
   * connected twice) – at Composio. All channels of those sign-ins go; their scheduled posts and drafts are deleted.
   * Returns the names of the channels removed, or null when the id is not a channel of this sub-account.
   */
  removeChannel(loc: string, channelId: string): Promise<string[] | null>;
}

export const parseChannelId = (cid: string): { connectionId: string; targetId: string } | null => {
  const m = /^cx:([^:]+):(.+)$/.exec(cid);
  return m ? { connectionId: m[1], targetId: m[2] } : null;
};

export const socialComposioModule: Module = {
  name: 'social-composio',
  migrations: [
    [
      '001-init',
      `
      CREATE TABLE social_composio_targets (
        connection_id TEXT NOT NULL, target_id TEXT NOT NULL, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        name TEXT NOT NULL DEFAULT '', picture TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT '', refreshed_at TEXT NOT NULL,
        PRIMARY KEY (connection_id, target_id)
      );
      CREATE TABLE social_composio_posts (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE, group_id TEXT NOT NULL,
        channel_id TEXT NOT NULL, connection_id TEXT NOT NULL, target_id TEXT NOT NULL, toolkit TEXT NOT NULL,
        channel_name TEXT NOT NULL DEFAULT '', content TEXT NOT NULL, thread TEXT NOT NULL DEFAULT '[]', images TEXT NOT NULL DEFAULT '[]',
        state TEXT NOT NULL, publish_at TEXT NOT NULL, release_url TEXT, remote_id TEXT, error TEXT NOT NULL DEFAULT '',
        attempts INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL DEFAULT '', user_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX social_composio_posts_due ON social_composio_posts (state, publish_at);
      CREATE INDEX social_composio_posts_loc ON social_composio_posts (location_id, publish_at);
      `,
    ],
  ],
  register(app) {
    const { db } = app;
    const composio = () => app.services.composio as ComposioApi | undefined;

    const socialConnections = (loc: string): Connection[] => {
      const c = composio();
      const info = c?.keyInfo(loc);
      if (!c || !info) return [];
      const rows = db.all(
        `SELECT * FROM composio_connections WHERE location_id = ? AND scope = ? AND status IN ('active', 'expired', 'error') ORDER BY created_at DESC`,
        loc,
        info.scope,
      ) as Connection[];
      // Every connected account counts (several LinkedIn logins …); each call names its connection.
      return rows.filter((r) => SOCIAL_DRIVERS[r.toolkit]);
    };

    /** Runs one Composio tool as this connection; the app's own refusal becomes an error. */
    const exec = (loc: string, conn: Connection) => async (tool: string, args: Record<string, unknown>) => {
      const r = await composio()!.execute(loc, tool, args, { source: 'ui', connectionId: conn.id });
      if (!r.successful) throw new HttpError(502, r.error || 'Die App hat die Aktion abgelehnt.');
      return r.data;
    };

    /** Fetches one of the sub-account's own media URLs and hands it to Composio for `tool`'s file argument. */
    const fileFor = (loc: string, toolkit: string) => async (tool: string, url: string) => {
      const doFetch = (app.services.socialMediaFetch as typeof fetch | undefined) ?? fetch;
      const res = await doFetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new HttpError(502, `Die Datei ließ sich nicht laden (HTTP ${res.status})`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'datei').slice(0, 120);
      const ext = name.split('.').pop()?.toLowerCase() ?? '';
      const mimetype = (res.headers.get('content-type') ?? '').split(';')[0].trim() || MIME_BY_EXT[ext] || 'application/octet-stream';
      if (bytes.length > (mimetype.startsWith('video/') ? MAX_VIDEO : MAX_IMAGE)) throw new HttpError(400, 'Die Datei ist zu groß für die Plattform');
      return composio()!.uploadFile(loc, toolkit, tool, { filename: name, mimetype, bytes });
    };
    /** `images` holds a list of image URLs, or `{video, title}` for a video post. */
    const mediaOf = (r: any): { images: string[]; video?: string; title?: string } => {
      const v = JSON.parse(r.images || '[]');
      return Array.isArray(v) ? { images: v } : { images: [], video: String(v.video ?? ''), title: String(v.title ?? '') || undefined };
    };
    const ctxFor = (loc: string, conn: Connection): DriverCtx => ({ exec: exec(loc, conn), file: fileFor(loc, conn.toolkit) });

    // Lookups that failed lately, per connection: shown on the channel, and not retried on every page load.
    const failures = new Map<string, { at: number; quota: boolean }>();
    const targetsOf = async (loc: string, conn: Connection, fresh: boolean): Promise<SocialTarget[]> => {
      const stored = db.all('SELECT * FROM social_composio_targets WHERE connection_id = ? ORDER BY name', conn.id);
      const old = !stored.length || stored.some((t) => Date.parse(t.refreshed_at) < Date.now() - TARGET_TTL_MS);
      const failed = failures.get(conn.id);
      const backoff = !!failed && Date.now() - failed.at < 10 * 60_000;
      if (conn.status === 'active' && (fresh || (old && !backoff))) {
        try {
          const found = (await SOCIAL_DRIVERS[conn.toolkit].targets(exec(loc, conn))).slice(0, 50);
          db.run('DELETE FROM social_composio_targets WHERE connection_id = ?', conn.id);
          for (const t of found)
            db.run(
              'INSERT OR REPLACE INTO social_composio_targets (connection_id, target_id, location_id, name, picture, kind, refreshed_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
              conn.id,
              t.id,
              loc,
              t.name.slice(0, 200),
              (t.picture ?? '').slice(0, 1000),
              t.kind ?? '',
              now(),
            );
          failures.delete(conn.id);
          return found;
        } catch (e) {
          // Keep what we knew; the channel shows up again once the app answers.
          const msg = (e as Error).message;
          failures.set(conn.id, { at: Date.now(), quota: /quota|rate.?limit|too many requests/i.test(msg) });
          console.warn(`[social-composio] ${conn.toolkit}: targets: ${msg.replace(/\s+/g, ' ').slice(0, 300)}`);
        }
      }
      return stored.map((t) => ({
        id: t.target_id,
        name: t.name,
        picture: t.picture,
        kind: t.kind,
      }));
    };

    const labelOf = (d: SocialDriver, kind?: string) => (kind && d.kinds?.[kind]) || d.label;
    const channelOut = (conn: Connection, d: SocialDriver, t: SocialTarget): ComposioChannel => ({
      id: `cx:${conn.id}:${t.id}`,
      name: t.name || conn.toolkit_name || d.label,
      identifier: d.icon,
      picture: t.picture || conn.logo || '',
      profile: null,
      disabled: conn.status !== 'active',
      supported: !d.needsVideo,
      video: d.video,
      limit: d.limit,
      label: labelOf(d, t.kind),
      via: 'composio',
    });

    const channels = async (loc: string, fresh = false): Promise<ComposioChannel[]> => {
      const out: ComposioChannel[] = [];
      // The same profile or page signed in twice shows once (the newest sign-in; connections come newest first).
      const seen = new Set<string>();
      for (const conn of socialConnections(loc)) {
        const d = SOCIAL_DRIVERS[conn.toolkit];
        const found = await targetsOf(loc, conn, fresh);
        if (!found.length) {
          // Signed in, but the platform has not named the profile yet: show it with the reason instead of hiding it.
          if (seen.has(`${conn.toolkit}:-`)) continue;
          seen.add(`${conn.toolkit}:-`);
          out.push({ ...channelOut(conn, d, { id: '-', name: '' }), disabled: true, supported: false, video: false, problem: failures.get(conn.id)?.quota ? 'quota' : 'unavailable' });
          continue;
        }
        for (const t of found) {
          const key = `${conn.toolkit}:${t.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push(channelOut(conn, d, t));
        }
      }
      return out;
    };

    const postOut = (r: any) => {
      const d = SOCIAL_DRIVERS[r.toolkit];
      const thread = JSON.parse(r.thread || '[]') as string[];
      return {
        id: r.id,
        content: thread.length ? [r.content, ...thread].join('\n\n') : r.content,
        publishDate: r.publish_at,
        state: r.state === 'PUBLISHING' ? 'QUEUE' : r.state,
        releaseURL: r.release_url,
        group: r.group_id,
        error: r.error || undefined,
        via: 'composio',
        integration: {
          id: r.channel_id,
          name: r.channel_name,
          picture: '',
          providerIdentifier: d?.icon ?? r.toolkit,
        },
      };
    };

    // --- publishing ----------------------------------------------------------------------------
    let running = false;
    const publishOne = async (r: any) => {
      const d = SOCIAL_DRIVERS[r.toolkit];
      const conn = db.get('SELECT * FROM composio_connections WHERE id = ?', r.connection_id) as Connection | undefined;
      const fail = (msg: string, retry: boolean) => {
        const attempts = Number(r.attempts) + 1;
        if (retry && attempts < MAX_ATTEMPTS)
          db.run(
            `UPDATE social_composio_posts SET state = 'QUEUE', attempts = ?, error = ?, publish_at = ?, updated_at = ? WHERE id = ?`,
            attempts,
            msg.slice(0, 500),
            new Date(Date.now() + RETRY_MS).toISOString(),
            now(),
            r.id,
          );
        else db.run(`UPDATE social_composio_posts SET state = 'ERROR', attempts = ?, error = ?, updated_at = ? WHERE id = ?`, attempts, msg.slice(0, 500), now(), r.id);
      };
      if (!d) return fail('Diese Plattform wird über Composio nicht mehr unterstützt', false);
      if (!conn || conn.status !== 'active') return fail('Die App ist nicht mehr verbunden – unter Apps → Composio neu verbinden', false);
      // Claim it first, so a slow app and the next tick do not post twice.
      const claimed = db.run(`UPDATE social_composio_posts SET state = 'PUBLISHING', updated_at = ? WHERE id = ? AND state = 'QUEUE'`, now(), r.id);
      if (!claimed.changes) return;
      try {
        const media = mediaOf(r);
        const res = await d.publish(ctxFor(r.location_id, conn), r.target_id, {
          text: r.content,
          thread: JSON.parse(r.thread || '[]'),
          ...media,
        });
        // A note (e.g. TikTok posted it as "only me") stays visible with the published post.
        db.run(`UPDATE social_composio_posts SET state = 'PUBLISHED', remote_id = ?, release_url = ?, error = ?, updated_at = ? WHERE id = ?`, res.id ?? null, res.url ?? null, (res.note ?? '').slice(0, 500), now(), r.id);
      } catch (e) {
        const status = e instanceof HttpError ? e.status : 0;
        // Only failures before the app took the post are retried (rate limit, busy); otherwise it might go out twice.
        fail((e as Error).message, status === 429 || status === 503);
      }
    };
    const publishDue = async (): Promise<number> => {
      if (running) return 0;
      running = true;
      try {
        // A post stuck in PUBLISHING (server restart mid-call) is not retried blindly: it is flagged instead.
        db.run(
          `UPDATE social_composio_posts SET state = 'ERROR', error = 'Unklar, ob der Post veröffentlicht wurde – bitte auf der Plattform nachsehen', updated_at = ? WHERE state = 'PUBLISHING' AND updated_at < ?`,
          now(),
          new Date(Date.now() - 15 * 60_000).toISOString(),
        );
        const due = db.all(`SELECT * FROM social_composio_posts WHERE state = 'QUEUE' AND publish_at <= ? ORDER BY publish_at LIMIT 20`, now());
        for (const r of due) await publishOne(r);
        return due.length;
      } finally {
        running = false;
      }
    };
    app.onTick(async () => void (await publishDue()));

    const validate = (loc: string, input: ComposioPostInput) =>
      input.channelIds.map((cid) => {
        const p = parseChannelId(cid);
        const conn = p ? (db.get('SELECT * FROM composio_connections WHERE id = ? AND location_id = ?', p.connectionId, loc) as Connection | undefined) : undefined;
        const d = conn ? SOCIAL_DRIVERS[conn.toolkit] : undefined;
        const target = p && conn ? db.get('SELECT * FROM social_composio_targets WHERE connection_id = ? AND target_id = ?', conn.id, p.targetId) : undefined;
        if (!p || !conn || !d || !target) throw bad('Kanal gehört nicht zu diesem Sub-Account');
        const label = labelOf(d, target.kind);
        if (conn.status !== 'active') throw bad(`${target.name || label}: die App ist nicht mehr verbunden – unter Apps → Composio neu verbinden`);
        if (input.content.length > d.limit) throw bad(`Zu lang für ${label}: ${input.content.length} von max. ${d.limit} Zeichen`);
        if (input.thread.length && !d.thread) throw bad(`${label}: mehrteilige Posts gehen hier nicht – bitte als einzelnen Post`);
        if (input.video) {
          if (!d.video) throw bad(`${label}: Videos gehen hier noch nicht – bitte einen anderen Kanal wählen`);
        } else {
          if (d.needsVideo) throw bad(`${label} braucht ein Video`);
          if (d.needsImage && !input.images.length) throw bad(`${label} braucht ein Bild`);
          if (input.images.length > d.maxImages) throw bad(d.maxImages ? `${label}: höchstens ${d.maxImages} Bilder` : `${label}: Bilder gehen hier noch nicht – bitte ohne Bild posten`);
        }
        return { p, conn, target };
      });

    async function removeChannel(loc: string, channelId: string): Promise<string[] | null> {
      const ref = parseChannelId(channelId);
      const conns = socialConnections(loc);
      const conn = ref && conns.find((c) => c.id === ref.connectionId);
      if (!ref || !conn) return null;
      // This sign-in and every other sign-in of the same toolkit that reaches the same profile or page.
      // A channel still waiting for its profile (`-`) stands for every sign-in of that platform without one.
      const twins =
        ref.targetId === '-'
          ? conns.filter((c) => !db.get('SELECT 1 FROM social_composio_targets WHERE connection_id = ?', c.id)).map((c) => c.id)
          : db.all('SELECT DISTINCT connection_id FROM social_composio_targets WHERE location_id = ? AND target_id = ?', loc, ref.targetId).map((r: any) => r.connection_id as string);
      const gone = conns.filter((c) => c.id === conn.id || (c.toolkit === conn.toolkit && twins.includes(c.id)));
      const names = new Set<string>();
      for (const c of gone) {
        const rows = db.all('SELECT name FROM social_composio_targets WHERE connection_id = ?', c.id);
        if (!rows.length) names.add(c.toolkit_name || SOCIAL_DRIVERS[c.toolkit]?.label || c.toolkit);
        for (const t of rows) names.add(t.name || c.toolkit_name || c.toolkit);
        await composio()!.disconnect(loc, c.id);
        db.run('DELETE FROM social_composio_targets WHERE connection_id = ?', c.id);
        db.run(`DELETE FROM social_composio_posts WHERE connection_id = ? AND location_id = ? AND state IN ('QUEUE', 'DRAFT')`, c.id, loc);
      }
      return [...names];
    }

    const api: SocialComposioApi = {
      removeChannel,
      available: (loc) => !!composio()?.keyInfo(loc),
      channels,
      connectable: () =>
        Object.entries(SOCIAL_DRIVERS).map(([toolkit, d]) => ({
          toolkit,
          label: d.label,
        })),
      isChannel: (cid) => !!parseChannelId(cid),
      check: (loc, input) => void validate(loc, input),
      create(loc, input) {
        const rows = validate(loc, input);
        const state = input.type === 'draft' ? 'DRAFT' : 'QUEUE';
        const ids = rows.map(({ p, conn, target }) => {
          const rid = id();
          db.insert('social_composio_posts', {
            id: rid,
            location_id: loc,
            group_id: input.groupId,
            channel_id: `cx:${conn.id}:${p.targetId}`,
            connection_id: conn.id,
            target_id: p.targetId,
            toolkit: conn.toolkit,
            channel_name: target.name || conn.toolkit_name,
            content: input.content,
            thread: JSON.stringify(input.thread),
            // A list of image URLs, or {video, title} for a video post (no extra columns needed).
            images: JSON.stringify(input.video ? { video: input.video, title: (input.title ?? '').slice(0, 100) } : input.images),
            state,
            publish_at: input.date,
            release_url: null,
            remote_id: null,
            error: '',
            attempts: 0,
            source: input.source,
            user_id: input.userId,
            created_at: now(),
            updated_at: now(),
          });
          return rid;
        });
        if (input.type === 'now') void publishDue().catch((e) => console.error('[social-composio]', e));
        return ids;
      },
      posts: (loc, from, to) => db.all('SELECT * FROM social_composio_posts WHERE location_id = ? AND publish_at >= ? AND publish_at < ? ORDER BY publish_at', loc, from, to).map(postOut),
      remove(loc, postId) {
        const r = db.get('SELECT * FROM social_composio_posts WHERE id = ? AND location_id = ?', postId, loc);
        if (!r) return false;
        if (r.state === 'PUBLISHED' || r.state === 'PUBLISHING') throw bad('Schon veröffentlicht – bitte direkt auf der Plattform löschen');
        db.run('DELETE FROM social_composio_posts WHERE id = ?', r.id);
        return true;
      },
      publishNow(loc, postId) {
        const r = db.get('SELECT * FROM social_composio_posts WHERE id = ? AND location_id = ?', postId, loc);
        if (!r) return false;
        if (r.state !== 'DRAFT' && r.state !== 'ERROR') throw bad('Dieser Post ist schon geplant oder veröffentlicht');
        db.run(`UPDATE social_composio_posts SET state = 'QUEUE', publish_at = ?, attempts = 0, error = '', updated_at = ? WHERE id = ?`, now(), now(), r.id);
        void publishDue().catch((e) => console.error('[social-composio]', e));
        return true;
      },
      publishDue,
    };
    app.services.socialComposio = api;
  },
};
