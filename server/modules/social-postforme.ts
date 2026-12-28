import type { Module } from '../core/app.js';
import { HttpError, bad, redirect, str } from '../core/http.js';
import { openSecret, sealSecret } from './mail-sync.js';

/**
 * Social Planner channels through Post for Me (postforme.dev, "Quick Start"): Post for Me holds approved apps on every
 * platform, so a sub-account connects Facebook, Instagram, LinkedIn, X, Threads, TikTok, YouTube or Bluesky with one
 * sign-in – no developer apps. The agency enters one API key (Agency → Integrations); priced by posts, not accounts.
 *
 * Nothing is stored here besides that key: every account is tagged with its sub-account (`external_id` = location id)
 * when it connects, and every post lives at Post for Me (one post per account, so a planner row is one Post for Me
 * post). Post for Me schedules and publishes them itself. Channel ids look like `pf:<social account id>`, planner post
 * ids `pf:<post id>`. See docs/social-planner.md#channels-through-post-for-me.
 */

const API = 'https://api.postforme.dev/v1';
const ACCOUNTS_TTL_MS = 60_000;
const POSTS_TTL_MS = 30_000;

export interface PfPlatform {
  label: string;
  /** The planner's icon key. */
  icon: string;
  limit: number;
  maxImages: number;
  video: boolean;
  needsMedia?: boolean;
  needsVideo?: boolean;
  /** Extra data the sign-in link needs (Quick Start LinkedIn connects as "organization": profile and pages). */
  authData?: Record<string, unknown>;
}

export const PF_PLATFORMS: Record<string, PfPlatform> = {
  facebook: { label: 'Facebook-Seite', icon: 'facebook', limit: 63_206, maxImages: 4, video: true },
  instagram: { label: 'Instagram', icon: 'instagram', limit: 2_200, maxImages: 4, video: true, needsMedia: true },
  linkedin: { label: 'LinkedIn', icon: 'linkedin', limit: 3_000, maxImages: 4, video: true, authData: { linkedin: { connection_type: 'organization' } } },
  x: { label: 'X (Twitter)', icon: 'x', limit: 280, maxImages: 4, video: true },
  threads: { label: 'Threads', icon: 'threads', limit: 500, maxImages: 4, video: true },
  tiktok: { label: 'TikTok', icon: 'tiktok', limit: 2_200, maxImages: 4, video: true, needsMedia: true },
  youtube: { label: 'YouTube', icon: 'youtube', limit: 5_000, maxImages: 0, video: true, needsVideo: true },
  bluesky: { label: 'Bluesky', icon: 'bluesky', limit: 300, maxImages: 4, video: true },
};

export interface PfChannel {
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
  via: 'postforme';
}

export interface PfPostInput {
  channelIds: string[];
  content: string;
  thread: string[];
  images: string[];
  video?: string;
  title?: string;
  type: 'now' | 'schedule' | 'draft';
  date: string;
}

export interface SocialPostForMeApi {
  available(): boolean;
  connectable(): { platform: string; label: string }[];
  isChannel(channelId: string): boolean;
  isPost(postId: string): boolean;
  channels(loc: string, fresh?: boolean): Promise<PfChannel[]>;
  /** Throws when a post cannot go to one of the channels (too long, media missing, account not this sub-account's …). */
  check(loc: string, input: PfPostInput): Promise<void>;
  create(loc: string, input: PfPostInput): Promise<string[]>;
  posts(loc: string, from: string, to: string, fresh?: boolean): Promise<any[]>;
  remove(loc: string, postId: string): Promise<void>;
  publishNow(loc: string, postId: string): Promise<void>;
  connectUrl(loc: string, platform: string): Promise<string>;
  /** Removes the account at Post for Me; its name, or null when it is not this sub-account's. */
  removeChannel(loc: string, channelId: string): Promise<string | null>;
}

/** Post for Me's own error text (NestJS style: message is a string or a list). */
const errorOf = (body: any, status: number) => {
  const m = body?.message ?? body?.error;
  const text = Array.isArray(m) ? m.join('; ') : typeof m === 'string' ? m : '';
  return text ? `Post for Me: ${text}` : `Post for Me antwortet nicht (HTTP ${status})`;
};
const accountIdsOf = (p: any): string[] => (p?.social_accounts ?? []).map((s: any) => (typeof s === 'string' ? s : s?.id)).filter(Boolean);

export const socialPostForMeModule: Module = {
  name: 'social-postforme',
  register(app) {
    const { db, router } = app;

    // --- key ---------------------------------------------------------------------------------------
    const stored = (): { api_key?: string; key_hint?: string } => {
      const row = db.get('SELECT value FROM agency_settings WHERE key = ?', 'postforme');
      return row ? JSON.parse(row.value) : {};
    };
    const save = (v: Record<string, unknown>) =>
      db.run('INSERT INTO agency_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', 'postforme', JSON.stringify(v));
    const apiKey = (): { key: string; source: 'agency' | 'env'; hint: string } | null => {
      const s = stored();
      let k = '';
      try {
        k = s.api_key ? openSecret(app, s.api_key) : '';
      } catch {
        k = '';
      }
      if (k) return { key: k, source: 'agency', hint: s.key_hint ?? '' };
      const e = (process.env.PGHL_POSTFORME_API_KEY ?? '').trim();
      return e ? { key: e, source: 'env', hint: `…${e.slice(-4)}` } : null;
    };

    // --- HTTP --------------------------------------------------------------------------------------
    const call = async <T = any>(method: string, path: string, opts: { query?: Record<string, string | string[] | number>; body?: unknown; key?: string } = {}): Promise<T> => {
      const key = opts.key ?? apiKey()?.key;
      if (!key) throw new HttpError(409, 'Post for Me ist noch nicht eingerichtet (Agentur → Integrationen)');
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(opts.query ?? {})) for (const one of Array.isArray(v) ? v : [v]) qs.append(k, String(one));
      const doFetch = (app.services.postformeFetch as typeof fetch | undefined) ?? fetch;
      let res: Response;
      try {
        res = await doFetch(`${API}${path}${qs.size ? `?${qs}` : ''}`, {
          method,
          headers: { authorization: `Bearer ${key}`, accept: 'application/json', ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) },
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          signal: AbortSignal.timeout(30_000),
        });
      } catch (e) {
        throw new HttpError(502, `Post for Me ist nicht erreichbar (${(e as Error).message})`);
      }
      const text = await res.text();
      let body: any = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) throw new HttpError(502, 'Post for Me lehnt den API-Schlüssel ab (Agentur → Integrationen)');
        throw new HttpError(res.status === 404 ? 404 : res.status >= 500 || res.status === 429 ? 502 : 400, errorOf(body, res.status));
      }
      return body as T;
    };
    /** All pages of a list (at most `max` items). */
    const listAll = async (path: string, query: Record<string, string | string[] | number>, max = 300): Promise<any[]> => {
      const out: any[] = [];
      for (let offset = 0; offset < max; offset += 100) {
        const r = await call<any>('GET', path, { query: { ...query, limit: 100, offset } });
        const page = Array.isArray(r?.data) ? r.data : [];
        out.push(...page);
        if (page.length < 100 || !r?.meta?.next) break;
      }
      return out;
    };

    // --- accounts ----------------------------------------------------------------------------------
    const accCache = new Map<string, { at: number; list: any[] }>();
    const postCache = new Map<string, { at: number; list: any[] }>();
    const accounts = async (loc: string, fresh = false): Promise<any[]> => {
      const hit = accCache.get(loc);
      if (!fresh && hit && Date.now() - hit.at < ACCOUNTS_TTL_MS) return hit.list;
      // Only accounts tagged with this sub-account, whatever else the project holds.
      const list = (await listAll('/social-accounts', { external_id: loc }, 200)).filter((a) => a.external_id === loc && PF_PLATFORMS[a.platform]);
      accCache.set(loc, { at: Date.now(), list });
      return list;
    };
    const channelOut = (a: any): PfChannel => {
      const p = PF_PLATFORMS[a.platform];
      const handle = a.username ? (a.platform === 'facebook' || a.platform === 'linkedin' ? String(a.username) : `@${String(a.username).replace(/^@/, '')}`) : '';
      return {
        id: `pf:${a.id}`,
        name: a.metadata?.display_name || handle || p.label,
        identifier: p.icon,
        picture: a.profile_photo_url || '',
        profile: handle || null,
        disabled: a.status !== 'connected',
        supported: !p.needsVideo,
        video: p.video,
        limit: p.limit,
        label: p.label,
        via: 'postforme',
      };
    };

    // --- posts -------------------------------------------------------------------------------------
    const validate = async (loc: string, input: PfPostInput) => {
      const mine = await accounts(loc);
      return input.channelIds.map((cid) => {
        const a = mine.find((x) => `pf:${x.id}` === cid);
        if (!a) throw bad('Kanal gehört nicht zu diesem Sub-Account');
        const p = PF_PLATFORMS[a.platform];
        const name = a.metadata?.display_name || a.username || p.label;
        if (a.status !== 'connected') throw bad(`${name}: das Konto ist nicht mehr verbunden – im Social Planner neu verbinden`);
        if (input.content.length > p.limit) throw bad(`Zu lang für ${p.label}: ${input.content.length} von max. ${p.limit} Zeichen`);
        if (input.thread.length) throw bad(`${p.label}: mehrteilige Posts gehen hier nicht – bitte als einzelnen Post`);
        if (!input.video) {
          if (p.needsVideo) throw bad(`${p.label} braucht ein Video`);
          if (p.needsMedia && !input.images.length) throw bad(`${p.label} braucht ein Bild oder Video`);
          if (input.images.length > p.maxImages) throw bad(`${p.label}: höchstens ${p.maxImages} Bilder`);
        }
        return a;
      });
    };
    /** The body of one Post for Me post (one account). */
    const bodyFor = (a: any, input: Pick<PfPostInput, 'content' | 'images' | 'video' | 'title'>, when: { scheduledAt: string | null; draft: boolean }) => {
      const media = input.video ? [{ url: input.video }] : input.images.map((url) => ({ url }));
      const title = (input.title || input.content.split('\n')[0] || '').slice(0, 100);
      const tags = [...new Set((input.content.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((h) => h.slice(1)))].slice(0, 15);
      const platform_configurations: Record<string, unknown> =
        a.platform === 'youtube' ? { youtube: { title, ...(tags.length ? { tags } : {}) } } : a.platform === 'tiktok' && input.video ? { tiktok: { title } } : {};
      return {
        caption: input.content,
        social_accounts: [a.id],
        ...(media.length ? { media } : {}),
        ...(Object.keys(platform_configurations).length ? { platform_configurations } : {}),
        scheduled_at: when.scheduledAt,
        ...(when.draft ? { isDraft: true } : {}),
      };
    };

    const resultsFor = async (accountIds: string[]): Promise<Map<string, any>> => {
      const byPost = new Map<string, any>();
      if (!accountIds.length) return byPost;
      for (const r of await listAll('/social-post-results', { social_account_id: accountIds }, 300)) if (r?.post_id && !byPost.has(r.post_id)) byPost.set(r.post_id, r);
      return byPost;
    };
    const errText = (e: unknown) => (typeof e === 'string' ? e : e && typeof e === 'object' ? String((e as any).message ?? JSON.stringify(e)) : '');
    const postOut = (p: any, acc: any, result: any) => {
      const chan = channelOut(acc);
      let state = p.status === 'draft' ? 'DRAFT' : 'QUEUE';
      let error: string | undefined;
      let url: string | null = null;
      if (p.status === 'processed' && result) {
        if (result.success) {
          state = 'PUBLISHED';
          url = result.platform_data?.url ?? null;
        } else {
          state = 'ERROR';
          error = errText(result.error).slice(0, 500) || 'Die Plattform hat den Post abgelehnt';
        }
      }
      return {
        id: `pf:${p.id}`,
        content: p.caption,
        publishDate: p.scheduled_at || p.created_at,
        state,
        releaseURL: url,
        group: p.id,
        error,
        via: 'postforme',
        integration: { id: chan.id, name: chan.name, picture: chan.picture, providerIdentifier: chan.identifier },
      };
    };
    const allPosts = async (loc: string, fresh: boolean) => {
      const hit = postCache.get(loc);
      if (!fresh && hit && Date.now() - hit.at < POSTS_TTL_MS) return hit.list;
      const accs = await accounts(loc);
      if (!accs.length) return [];
      const ids = accs.map((a) => a.id);
      const [list, results] = await Promise.all([listAll('/social-posts', { social_account_id: ids }, 300), resultsFor(ids)]);
      const out: any[] = [];
      for (const p of list) {
        const acc = accs.find((a) => accountIdsOf(p).includes(a.id));
        if (acc) out.push(postOut(p, acc, results.get(p.id)));
      }
      postCache.set(loc, { at: Date.now(), list: out });
      return out;
    };
    /** One of this sub-account's posts, straight from Post for Me. */
    const ownPost = async (loc: string, postId: string) => {
      const accs = await accounts(loc);
      const p = await call<any>('GET', `/social-posts/${encodeURIComponent(postId.slice(3))}`).catch((e) => {
        if (e instanceof HttpError && e.status < 500) return null;
        throw e;
      });
      const acc = p ? accs.find((a) => accountIdsOf(p).includes(a.id)) : undefined;
      if (!p || !acc) throw new HttpError(404, 'Post nicht gefunden');
      return { p, acc };
    };
    const failed = async (p: any, acc: any) => {
      const r = (await resultsFor([acc.id])).get(p.id);
      return !!r && !r.success;
    };

    const api: SocialPostForMeApi = {
      available: () => !!apiKey(),
      connectable: () => Object.entries(PF_PLATFORMS).map(([platform, p]) => ({ platform, label: p.label })),
      isChannel: (cid) => cid.startsWith('pf:'),
      isPost: (pid) => pid.startsWith('pf:'),
      channels: async (loc, fresh = false) => (await accounts(loc, fresh)).map(channelOut),
      check: async (loc, input) => void (await validate(loc, input)),
      async create(loc, input) {
        const accs = await validate(loc, input);
        // "now": no date, Post for Me publishes right away; a draft keeps its date but is not processed.
        const scheduledAt = input.type === 'now' ? null : input.date;
        const ids: string[] = [];
        for (const a of accs) {
          const r = await call<any>('POST', '/social-posts', { body: bodyFor(a, input, { scheduledAt, draft: input.type === 'draft' }) });
          if (r?.id) ids.push(`pf:${r.id}`);
        }
        postCache.delete(loc);
        return ids;
      },
      posts: async (loc, from, to, fresh = false) => (await allPosts(loc, fresh)).filter((p) => p.publishDate >= from && p.publishDate < to),
      async remove(loc, postId) {
        const { p, acc } = await ownPost(loc, postId);
        if ((p.status === 'processed' || p.status === 'processing') && !(await failed(p, acc))) throw bad('Schon veröffentlicht – bitte direkt auf der Plattform löschen');
        await call('DELETE', `/social-posts/${encodeURIComponent(p.id)}`);
        postCache.delete(loc);
      },
      async publishNow(loc, postId) {
        const { p, acc } = await ownPost(loc, postId);
        const media = (p.media ?? []).map((m: any) => String(m.url));
        const isVideo = acc.platform === 'youtube' || media.some((u: string) => /\.(mp4|mov|webm|m4v)(\?|$)/i.test(u));
        const input = { content: String(p.caption ?? ''), images: isVideo ? [] : media, video: isVideo ? media[0] : undefined, title: p.platform_configurations?.youtube?.title ?? p.platform_configurations?.tiktok?.title };
        if (p.status === 'draft') {
          await call('PUT', `/social-posts/${encodeURIComponent(p.id)}`, { body: { ...bodyFor(acc, input, { scheduledAt: null, draft: false }), isDraft: false } });
        } else if (p.status === 'processed' && (await failed(p, acc))) {
          // A failed post goes out again as a new post; the failed one is removed so the planner shows one row.
          await call('POST', '/social-posts', { body: bodyFor(acc, input, { scheduledAt: null, draft: false }) });
          await call('DELETE', `/social-posts/${encodeURIComponent(p.id)}`).catch(() => undefined);
        } else throw bad('Dieser Post ist schon geplant oder veröffentlicht');
        postCache.delete(loc);
      },
      async removeChannel(loc, channelId) {
        const a = (await accounts(loc, true)).find((x) => `pf:${x.id}` === channelId);
        if (!a) return null;
        await call('DELETE', `/social-accounts/${encodeURIComponent(a.id)}`);
        accCache.delete(loc);
        postCache.delete(loc);
        return channelOut(a).name;
      },
      async connectUrl(loc, platform) {
        const p = PF_PLATFORMS[platform];
        if (!p) throw bad('Diese Plattform lässt sich hier nicht verbinden');
        const r = await call<any>('POST', '/social-accounts/auth-url', { body: { platform, external_id: loc, ...(p.authData ? { platform_data: p.authData } : {}) } });
        if (!r?.url) throw new HttpError(502, 'Post for Me hat keinen Anmelde-Link geliefert');
        accCache.delete(loc);
        return String(r.url);
      },
    };
    app.services.socialPostForMe = api;

    // --- agency: the key -----------------------------------------------------------------------------
    const view = () => {
      const k = apiKey();
      return { key_set: !!k, source: k?.source ?? null, hint: k?.hint ?? '', callback_url: `${app.baseUrl()}/postforme/callback`, platforms: api.connectable() };
    };
    router.get('/api/agency/postforme', 'admin', () => view());
    router.put('/api/agency/postforme', 'admin', async (ctx) => {
      const k = str(ctx.body.api_key, 'API-Schlüssel', { required: true, max: 400 }).replace(/^Bearer\s+/i, '');
      if (/\s/.test(k)) throw bad('Der API-Schlüssel enthält Leerzeichen');
      // A wrong key is refused before it is saved.
      await call('GET', '/social-accounts', { key: k, query: { limit: 1 } });
      save({ api_key: sealSecret(app, k), key_hint: `…${k.slice(-4)}` });
      accCache.clear();
      postCache.clear();
      app.services.audit?.({ ctx, action: 'postforme.key', summary: 'Post-for-Me-Schlüssel gespeichert' });
      return view();
    });
    router.delete('/api/agency/postforme', 'admin', () => {
      save({});
      accCache.clear();
      postCache.clear();
      return view();
    });
    router.post('/api/agency/postforme/test', 'admin', async () => {
      await call('GET', '/social-accounts', { query: { limit: 1 } });
      return { ok: true };
    });

    // Post for Me sends the browser here after a sign-in (this address is the project's redirect URL in Post for Me).
    // Nothing is trusted from the parameters: the planner lists the sub-account's accounts from Post for Me itself.
    router.get('/postforme/callback', 'public', (ctx) => {
      const ok = ctx.query.get('isSuccess') === 'true';
      const params = new URLSearchParams({ postforme: ok ? 'ok' : 'error' });
      const provider = String(ctx.query.get('provider') ?? '').replace(/[^a-z_]/g, '').slice(0, 30);
      if (provider) params.set('app', provider);
      if (!ok) {
        const err = String(ctx.query.get('error') ?? '').slice(0, 300);
        // `taken`: the planner says it in the app's language; anything else is Post for Me's own wording.
        params.set('msg', /External Id already exists/i.test(err) ? 'taken' : err);
      }
      accCache.clear();
      return redirect(`/app/social?${params}`);
    });
  },
};
