/**
 * The platforms the Social Planner can post to through Composio (server/modules/social-composio.ts): how to list a
 * connected account's posting targets (a LinkedIn profile, the Facebook pages someone manages …) and how to publish
 * one post there. Pure apart from the `exec` callback, which runs one Composio tool and returns its `data`.
 *
 * Composio documents the tool arguments but not the shape of `data`, so results are read defensively (`findKey`,
 * `findList`): the id may sit at the top, under `data` or under `response_data`. X and Threads need an own developer
 * app in Composio (no ready-made sign-in there); YouTube and TikTok take only videos. Files (LinkedIn and X images,
 * videos) go to Composio first (`file`), the tool gets the returned reference. See docs/social-planner.md#composio.
 */

export type Exec = (tool: string, args: Record<string, unknown>) => Promise<unknown>;
/** A file argument for `tool`, made from a public URL of the sub-account's own media. */
export type FileArg = { name: string; mimetype: string; s3key: string };
export interface DriverCtx {
  exec: Exec;
  file(tool: string, url: string): Promise<FileArg>;
}

export interface SocialTarget {
  id: string;
  name: string;
  picture?: string;
  /** e.g. `person` / `organization` for LinkedIn – picks the label from `kinds`. */
  kind?: string;
}

export interface PostBody {
  text: string;
  thread: string[];
  /** Public image URLs (the sub-account's own uploads). */
  images: string[];
  /** Public URL of one video (a Video-Studio clip …). */
  video?: string;
  /** Video title (YouTube). */
  title?: string;
}

export interface PublishResult {
  id?: string;
  url?: string;
  /** Shown with the published post, e.g. that TikTok only allowed "only me". */
  note?: string;
}

export interface SocialDriver {
  /** German label (shown through the social catalog). */
  label: string;
  /** Icon key of the planner (Social.tsx ICONS). */
  icon: string;
  limit: number;
  thread: boolean;
  needsImage: boolean;
  maxImages: number;
  /** Takes a video (one, instead of images). */
  video: boolean;
  /** Posts only videos (YouTube, TikTok). */
  needsVideo?: boolean;
  kinds?: Record<string, string>;
  targets(exec: Exec): Promise<SocialTarget[]>;
  publish(x: DriverCtx, targetId: string, post: PostBody): Promise<PublishResult>;
}

/** The first value under one of `keys`, searched breadth-first through nested objects (at most 4 levels). */
export function findKey(v: unknown, keys: string[], depth = 4): unknown {
  let level: unknown[] = [v];
  for (let d = 0; d <= depth && level.length; d++) {
    const next: unknown[] = [];
    for (const o of level) {
      if (!o || typeof o !== 'object') continue;
      if (!Array.isArray(o)) for (const k of keys) if ((o as any)[k] !== undefined && (o as any)[k] !== null && (o as any)[k] !== '') return (o as any)[k];
      next.push(...(Array.isArray(o) ? o : Object.values(o)));
    }
    level = next;
  }
  return undefined;
}

/** The first array of objects that all carry `key` (e.g. the pages under `data.data`). */
export function findList(v: unknown, key: string, depth = 4): any[] {
  let level: unknown[] = [v];
  for (let d = 0; d <= depth && level.length; d++) {
    const next: unknown[] = [];
    for (const o of level) {
      if (Array.isArray(o) && o.length && o.every((x) => x && typeof x === 'object' && (x as any)[key] !== undefined)) return o;
      if (o && typeof o === 'object') next.push(...(Array.isArray(o) ? o : Object.values(o)));
    }
    level = next;
  }
  return [];
}

const s = (v: unknown) => (v === undefined || v === null ? '' : String(v));
const pictureOf = (p: any): string => s(typeof p?.picture === 'string' ? p.picture : (p?.picture?.data?.url ?? p?.profile_picture_url ?? ''));

/** LinkedIn ids in any text (the post URN comes back as a header value, a field or inside a message). */
const urnIn = (v: unknown, kinds: string): string | undefined => new RegExp(`urn:li:(?:${kinds}):[\\w-]+`).exec(JSON.stringify(v ?? ''))?.[0];

const linkedin: SocialDriver = {
  label: 'LinkedIn',
  icon: 'linkedin',
  limit: 3000,
  thread: false,
  needsImage: false,
  maxImages: 4,
  video: false,
  kinds: { person: 'LinkedIn (Profil)', organization: 'LinkedIn-Seite' },
  async targets(exec) {
    const me = await exec('LINKEDIN_GET_MY_INFO', {});
    const urn = urnIn(me, 'person');
    const pid = urn ? urn.slice('urn:li:person:'.length) : s(findKey(me, ['sub', 'id', 'person_id']));
    if (!pid) throw new Error('LinkedIn hat kein Profil geliefert');
    const first = s(findKey(me, ['localizedFirstName', 'given_name', 'first_name']));
    const last = s(findKey(me, ['localizedLastName', 'family_name', 'last_name']));
    const name = s(findKey(me, ['name'])) || `${first} ${last}`.trim() || 'LinkedIn';
    const out: SocialTarget[] = [
      {
        id: `urn:li:person:${pid}`,
        name,
        picture: s(findKey(me, ['picture'])).startsWith('http') ? s(findKey(me, ['picture'])) : '',
        kind: 'person',
      },
    ];
    // Company pages the person administers: optional (needs the organisation scopes), so a refusal is not an error.
    // The action answers with the first page of a list, so it is walked one by one (at most 20 pages).
    for (let start = 0; start < 20; start++) {
      let org: unknown;
      try {
        org = await exec('LINKEDIN_GET_COMPANY_INFO', { start, count: 1, state: 'APPROVED' });
      } catch {
        break; // no (more) company pages
      }
      const ourn = urnIn(org, 'organization');
      if (!ourn || out.some((t) => t.id === ourn)) break;
      out.push({ id: ourn, name: s(findKey(org, ['localizedName', 'name'])) || 'LinkedIn-Seite', kind: 'organization' });
    }
    return out;
  },
  async publish(x, targetId, post) {
    const images: FileArg[] = [];
    for (const u of post.images) images.push(await x.file('LINKEDIN_CREATE_LINKED_IN_POST', u));
    const r = await x.exec('LINKEDIN_CREATE_LINKED_IN_POST', {
      author: targetId,
      commentary: post.text,
      visibility: 'PUBLIC',
      ...(images.length ? { images } : {}),
    });
    const urn = urnIn(r, 'share|ugcPost|activity');
    return {
      id: urn ?? (s(findKey(r, ['id', 'post_urn'])) || undefined),
      url: urn ? `https://www.linkedin.com/feed/update/${urn}/` : undefined,
    };
  },
};

const facebook: SocialDriver = {
  label: 'Facebook-Seite',
  icon: 'facebook',
  limit: 63206,
  thread: false,
  needsImage: false,
  maxImages: 4,
  video: false,
  async targets(exec) {
    const r = await exec('FACEBOOK_LIST_MANAGED_PAGES', {
      fields: 'id,name,picture',
      limit: 50,
    });
    return findList(r, 'id')
      .filter((p) => p.name)
      .map((p) => ({ id: s(p.id), name: s(p.name), picture: pictureOf(p) }));
  },
  async publish({ exec }, pageId, post) {
    const r =
      post.images.length > 1
        ? await exec('FACEBOOK_CREATE_MULTI_PHOTO_POST', {
            page_id: pageId,
            photo_urls: post.images,
            message: post.text,
          })
        : post.images.length === 1
          ? await exec('FACEBOOK_CREATE_PHOTO_POST', {
              page_id: pageId,
              url: post.images[0],
              message: post.text,
            })
          : await exec('FACEBOOK_CREATE_POST', {
              page_id: pageId,
              message: post.text,
            });
    const pid = s(findKey(r, ['post_id', 'id']));
    return {
      id: pid || undefined,
      url: pid ? `https://www.facebook.com/${pid}` : undefined,
    };
  },
};

const instagram: SocialDriver = {
  label: 'Instagram',
  icon: 'instagram',
  limit: 2200,
  thread: false,
  needsImage: true,
  maxImages: 4,
  video: false,
  async targets(exec) {
    const r = await exec('INSTAGRAM_GET_USER_INFO', {
      fields: 'id,username,account_type,profile_picture_url',
    });
    const uid = s(findKey(r, ['id', 'ig_user_id']));
    if (!uid) throw new Error('Instagram hat kein Konto geliefert');
    const user = s(findKey(r, ['username', 'name']));
    return [
      {
        id: uid,
        name: user ? `@${user}` : 'Instagram',
        picture: s(findKey(r, ['profile_picture_url'])),
      },
    ];
  },
  async publish({ exec }, igUserId, post) {
    // Instagram posts in two steps: a container with the image(s), then publishing it.
    const c =
      post.images.length > 1
        ? await exec('INSTAGRAM_CREATE_CAROUSEL_CONTAINER', {
            ig_user_id: igUserId,
            child_image_urls: post.images,
            caption: post.text,
          })
        : await exec('INSTAGRAM_POST_IG_USER_MEDIA', {
            ig_user_id: igUserId,
            image_url: post.images[0],
            caption: post.text,
          });
    const creation = s(findKey(c, ['id', 'creation_id', 'container_id']));
    if (!creation) throw new Error('Instagram hat das Bild nicht angenommen');
    const r = await exec('INSTAGRAM_POST_IG_USER_MEDIA_PUBLISH', {
      ig_user_id: igUserId,
      creation_id: creation,
      max_wait_seconds: 60,
    });
    const mid = s(findKey(r, ['id', 'media_id']));
    const link = s(findKey(r, ['permalink']));
    return { id: mid || undefined, url: link || undefined };
  },
};

/** Numeric ids (X media and post ids) – Composio may return them as numbers or strings. */
const idIn = (v: unknown, keys: string[]) => s(findKey(v, keys));

const x: SocialDriver = {
  label: 'X (Twitter)',
  icon: 'x',
  limit: 280,
  thread: true,
  needsImage: false,
  maxImages: 4,
  video: false,
  async targets(exec) {
    const r = await exec('TWITTER_USER_LOOKUP_ME', { user_fields: ['profile_image_url', 'username', 'name'] });
    const uid = idIn(r, ['id']);
    if (!uid) throw new Error('X hat kein Konto geliefert');
    const user = s(findKey(r, ['username']));
    return [{ id: uid, name: user ? `@${user}` : s(findKey(r, ['name'])) || 'X', picture: s(findKey(r, ['profile_image_url'])) }];
  },
  async publish(x, _userId, post) {
    const media: string[] = [];
    for (const u of post.images) {
      const up = await x.exec('TWITTER_UPLOAD_MEDIA', { media: await x.file('TWITTER_UPLOAD_MEDIA', u), media_category: 'tweet_image' });
      const mid = idIn(up, ['media_id_string', 'media_id', 'id']);
      if (!mid) throw new Error('X hat das Bild nicht angenommen');
      media.push(mid);
    }
    const first = await x.exec('TWITTER_CREATION_OF_A_POST', { text: post.text, ...(media.length ? { media_media_ids: media } : {}) });
    const id = idIn(first, ['id']);
    // A thread: every further part answers the one before.
    let prev = id;
    for (const part of post.thread) {
      if (!prev) break;
      prev = idIn(await x.exec('TWITTER_CREATION_OF_A_POST', { text: part, reply_in_reply_to_tweet_id: prev }), ['id']);
    }
    return { id: id || undefined, url: id ? `https://x.com/i/web/status/${id}` : undefined };
  },
};

const threads: SocialDriver = {
  label: 'Threads',
  icon: 'threads',
  limit: 500,
  thread: false,
  needsImage: false,
  maxImages: 1,
  video: true,
  async targets(exec) {
    const r = await exec('THREADS_GET_MY_PROFILE', { user_id: 'me', fields: ['id', 'username', 'threads_profile_picture_url'] });
    const uid = idIn(r, ['id']);
    if (!uid) throw new Error('Threads hat kein Profil geliefert');
    const user = s(findKey(r, ['username']));
    return [{ id: uid, name: user ? `@${user}` : 'Threads', picture: s(findKey(r, ['threads_profile_picture_url'])) }];
  },
  async publish({ exec }, userId, post) {
    const media = post.video ? { media_type: 'VIDEO', video_url: post.video } : post.images[0] ? { media_type: 'IMAGE', image_url: post.images[0] } : { media_type: 'TEXT' };
    const r = await exec('THREADS_CREATE_POST', { user_id: userId || 'me', text: post.text, ...media });
    const id = idIn(r, ['id', 'post_id', 'media_id']);
    return { id: id || undefined, url: s(findKey(r, ['permalink'])) || undefined };
  },
};

/** Up to 15 hashtags of the text become YouTube tags. */
const tagsOf = (text: string) => [...new Set((text.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((t) => t.slice(1)))].slice(0, 15);

const youtube: SocialDriver = {
  label: 'YouTube',
  icon: 'youtube',
  limit: 5000,
  thread: false,
  needsImage: false,
  maxImages: 0,
  video: true,
  needsVideo: true,
  async targets(exec) {
    const r = await exec('YOUTUBE_LIST_CHANNELS', { mine: true, part: 'snippet' });
    // The upload goes to the channel the Google login stands for – a second (brand) channel is a second connection.
    const ch = findList(r, 'id').find((c) => c.snippet || c.kind) ?? findList(r, 'id')[0];
    if (!ch) throw new Error('YouTube hat keinen Kanal geliefert');
    return [{ id: s(ch.id), name: s(ch.snippet?.title) || 'YouTube', picture: s(ch.snippet?.thumbnails?.default?.url) }];
  },
  async publish(x, _channelId, post) {
    if (!post.video) throw new Error('YouTube braucht ein Video');
    const title = (post.title || post.text.split('\n')[0] || 'Video').slice(0, 100);
    const r = await x.exec('YOUTUBE_UPLOAD_VIDEO', {
      title,
      description: post.text,
      tags: tagsOf(post.text),
      categoryId: '22',
      privacyStatus: 'public',
      videoFilePath: await x.file('YOUTUBE_UPLOAD_VIDEO', post.video),
    });
    const id = idIn(r, ['videoId', 'id']);
    return { id: id || undefined, url: id ? `https://youtu.be/${id}` : undefined };
  },
};

const tiktok: SocialDriver = {
  label: 'TikTok',
  icon: 'tiktok',
  limit: 2200,
  thread: false,
  needsImage: false,
  maxImages: 0,
  video: true,
  needsVideo: true,
  async targets(exec) {
    const r = await exec('TIKTOK_GET_USER_STATS', { fields: ['open_id', 'display_name', 'username', 'avatar_url'] });
    const uid = idIn(r, ['open_id', 'union_id']);
    if (!uid) throw new Error('TikTok hat kein Konto geliefert');
    const user = s(findKey(r, ['username']));
    return [{ id: uid, name: user ? `@${user}` : s(findKey(r, ['display_name'])) || 'TikTok', picture: s(findKey(r, ['avatar_url'])) }];
  },
  async publish(x, _openId, post) {
    if (!post.video) throw new Error('TikTok braucht ein Video');
    // TikTok lists the privacy levels this account (and app) may use; apps TikTok has not reviewed get "only me".
    const info = await x.exec('TIKTOK_QUERY_CREATOR_INFO', {});
    const offered = findKey(info, ['privacy_level_options']);
    const options = Array.isArray(offered) ? offered.map(String) : [];
    const level = options.includes('PUBLIC_TO_EVERYONE') ? 'PUBLIC_TO_EVERYONE' : (options[0] ?? 'SELF_ONLY');
    const r = await x.exec('TIKTOK_UPLOAD_VIDEO', {
      file_to_upload: await x.file('TIKTOK_UPLOAD_VIDEO', post.video),
      caption: post.text,
      publish: true,
      privacy_level: level,
    });
    const id = idIn(r, ['publish_id', 'id']);
    return {
      id: id || undefined,
      note: level === 'PUBLIC_TO_EVERYONE' ? undefined : 'TikTok hat das Video nur für dich sichtbar veröffentlicht (die App ist bei TikTok noch nicht freigegeben) – in der TikTok-App auf „Öffentlich“ stellen.',
    };
  },
};

/** Composio toolkit slug → driver. */
export const SOCIAL_DRIVERS: Record<string, SocialDriver> = {
  linkedin,
  facebook,
  instagram,
  twitter: x,
  threads,
  youtube,
  tiktok,
};
