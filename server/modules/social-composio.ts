import type { Module } from '../core/app.js';
import { HttpError, bad } from '../core/http.js';
import { id, now } from '../core/util.js';
import type { ComposioApi, Connection } from './composio.js';
import { SOCIAL_DRIVERS, type SocialDriver, type SocialTarget } from '../services/social-composio.js';

/**
 * Social Planner channels through Composio: a sub-account's social apps connected under Apps → Composio (or from the
 * planner's "Connect channel") become planner channels, one per posting target (a LinkedIn profile or company page,
 * a Facebook page …). Composio has no scheduler, so the posts live here (`social_composio_posts`) and the tick
 * publishes them when they are due, through Composio's tools. See docs/social-planner.md#composio.
 *
 * Channel ids look like `cx:<connection id>:<target id>` (the target id may contain colons, e.g. a LinkedIn URN).
 */

const TARGET_TTL_MS = 6 * 3600_000;
const MAX_ATTEMPTS = 3;
const RETRY_MS = 5 * 60_000;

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
}

export interface ComposioPostInput {
  channelIds: string[];
  content: string;
  thread: string[];
  images: string[];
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
      // One account per app and sub-account (Composio's tools run with the newest active one).
      const seen = new Set<string>();
      return rows.filter((r) => SOCIAL_DRIVERS[r.toolkit] && !seen.has(r.toolkit) && (seen.add(r.toolkit), true));
    };

    /** Runs one Composio tool for the sub-account; the app's own refusal becomes an error. */
    const exec = (loc: string) => async (tool: string, args: Record<string, unknown>) => {
      const r = await composio()!.execute(loc, tool, args, { source: 'ui' });
      if (!r.successful) throw new HttpError(502, r.error || 'Die App hat die Aktion abgelehnt.');
      return r.data;
    };

    const targetsOf = async (loc: string, conn: Connection, fresh: boolean): Promise<SocialTarget[]> => {
      const stored = db.all('SELECT * FROM social_composio_targets WHERE connection_id = ? ORDER BY name', conn.id);
      const old = !stored.length || stored.some((t) => Date.parse(t.refreshed_at) < Date.now() - TARGET_TTL_MS);
      if (conn.status === 'active' && (fresh || old)) {
        try {
          const found = (await SOCIAL_DRIVERS[conn.toolkit].targets(exec(loc))).slice(0, 50);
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
          return found;
        } catch (e) {
          // Keep what we knew; the channel shows up again once the app answers.
          console.warn(`[social-composio] ${conn.toolkit}: targets: ${(e as Error).message}`);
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
      supported: true,
      video: false,
      limit: d.limit,
      label: labelOf(d, t.kind),
      via: 'composio',
    });

    const channels = async (loc: string, fresh = false): Promise<ComposioChannel[]> => {
      const out: ComposioChannel[] = [];
      for (const conn of socialConnections(loc)) {
        const d = SOCIAL_DRIVERS[conn.toolkit];
        for (const t of await targetsOf(loc, conn, fresh)) out.push(channelOut(conn, d, t));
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
        const res = await d.publish(exec(r.location_id), r.target_id, {
          text: r.content,
          thread: JSON.parse(r.thread || '[]'),
          images: JSON.parse(r.images || '[]'),
        });
        db.run(`UPDATE social_composio_posts SET state = 'PUBLISHED', remote_id = ?, release_url = ?, error = '', updated_at = ? WHERE id = ?`, res.id ?? null, res.url ?? null, now(), r.id);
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
        if (d.needsImage && !input.images.length) throw bad(`${label} braucht ein Bild`);
        if (input.images.length > d.maxImages) throw bad(d.maxImages ? `${label}: höchstens ${d.maxImages} Bilder` : `${label}: Bilder gehen hier noch nicht – bitte ohne Bild posten`);
        return { p, conn, target };
      });

    const api: SocialComposioApi = {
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
            images: JSON.stringify(input.images),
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
