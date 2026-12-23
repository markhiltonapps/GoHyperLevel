import { useEffect, useState } from 'react';
import { api } from './api';

/**
 * Profile pictures (server/modules/profile.ts): who has one is loaded once (GET /api/avatars, a small map of user id →
 * version) and shared by every avatar on the page; a person without a picture keeps their initials.
 */
let map: Record<string, string> | null = null;
let loading: Promise<void> | null = null;
const subs = new Set<() => void>();

export function refreshAvatars(): Promise<void> {
  loading = api.get<{ items: Record<string, string> }>('/api/avatars').then(
    (r) => {
      map = r.items ?? {};
      for (const f of subs) f();
    },
    () => {
      map = map ?? {};
    },
  );
  return loading;
}

export function avatarUrl(userId?: string | null): string | null {
  const v = userId && map ? map[userId] : undefined;
  return v ? `/api/avatars/${encodeURIComponent(userId!)}?v=${encodeURIComponent(v)}` : null;
}

/** The picture of a team member, or null (then show the initials). Loads the list the first time it is needed. */
export function useAvatar(userId?: string | null): string | null {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!userId) return;
    const f = () => bump((n) => n + 1);
    subs.add(f);
    if (!map && !loading) void refreshAvatars();
    return () => {
      subs.delete(f);
    };
  }, [userId]);
  return avatarUrl(userId);
}
