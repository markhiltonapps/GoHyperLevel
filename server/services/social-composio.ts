/**
 * The platforms the Social Planner can post to through Composio (server/modules/social-composio.ts): how to list a
 * connected account's posting targets (a LinkedIn profile, the Facebook pages someone manages …) and how to publish
 * one post there. Pure apart from the `exec` callback, which runs one Composio tool and returns its `data`.
 *
 * Composio documents the tool arguments but not the shape of `data`, so results are read defensively (`findKey`,
 * `findList`): the id may sit at the top, under `data` or under `response_data`. Platforms whose Composio sign-in needs
 * an own developer app (X, Threads) or that post only videos (YouTube, TikTok) are left out; see
 * docs/social-planner.md#composio.
 */

export type Exec = (tool: string, args: Record<string, unknown>) => Promise<unknown>;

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
  kinds?: Record<string, string>;
  targets(exec: Exec): Promise<SocialTarget[]>;
  publish(exec: Exec, targetId: string, post: PostBody): Promise<{ id?: string; url?: string }>;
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
  maxImages: 0,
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
    try {
      const org = await exec('LINKEDIN_GET_COMPANY_INFO', {});
      const ourn = urnIn(org, 'organization');
      if (ourn)
        out.push({
          id: ourn,
          name: s(findKey(org, ['localizedName', 'name'])) || 'LinkedIn-Seite',
          kind: 'organization',
        });
    } catch {
      /* no company page */
    }
    return out;
  },
  async publish(exec, targetId, post) {
    const r = await exec('LINKEDIN_CREATE_LINKED_IN_POST', {
      author: targetId,
      commentary: post.text,
      visibility: 'PUBLIC',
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
  async targets(exec) {
    const r = await exec('FACEBOOK_LIST_MANAGED_PAGES', {
      fields: 'id,name,picture',
      limit: 50,
    });
    return findList(r, 'id')
      .filter((p) => p.name)
      .map((p) => ({ id: s(p.id), name: s(p.name), picture: pictureOf(p) }));
  },
  async publish(exec, pageId, post) {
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
  async publish(exec, igUserId, post) {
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

/** Composio toolkit slug → driver. */
export const SOCIAL_DRIVERS: Record<string, SocialDriver> = {
  linkedin,
  facebook,
  instagram,
};
