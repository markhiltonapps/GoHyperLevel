import type { App } from '../core/app.js';
import { sitesHost } from '../core/domains.js';

/**
 * Where a site without a domain of its own lives: the websites-only address (PGHL_SITES_URL) when there is one, else the app's
 * address. AI drafts stay on the app's address – only the team sees them, and only there (modules/site-ai-drafts.ts).
 */
export function siteOrigin(app: App, funnel: { id?: string }): string {
  if (!sitesHost(app.config)) return app.baseUrl();
  if (funnel?.id && app.services.siteAiDrafts?.isDraft?.(funnel.id)) return app.baseUrl();
  return String(app.config.sitesUrl);
}

/** Root address of a site: https://<domain> when connected, else <origin>/p/<slug> (no trailing slash). */
export function siteRoot(app: App, funnel: any): string {
  return funnel.domain ? `https://${funnel.domain}` : `${siteOrigin(app, funnel)}/p/${funnel.slug}`;
}

/** Public address of a funnel page: its own domain when connected, else /p/<funnel>/<page>. */
export function pageUrl(app: App, funnel: any, page?: any, first = false): string {
  const root = siteRoot(app, funnel);
  return page && !first ? `${root}/${page.slug}` : funnel.domain ? `${root}/` : root;
}

export const safeUrl = (u: unknown) => {
  const s = String(u ?? '').trim();
  return /^(https?:\/\/|\/|#|mailto:|tel:)/i.test(s) ? s : '#';
};

/**
 * A link of a block or menu: `page:<id or path>` points at a page of this site (it keeps working when the path changes and in
 * copies of the site), everything else must be an http(s), site/app path, anchor, mailto or tel link.
 */
export function resolveHref(env: { app: App; funnel: any; pages(): any[] }, raw: unknown): string {
  const s = String(raw ?? '').trim();
  const m = /^page:([A-Za-z0-9_-]{1,60})$/.exec(s);
  if (!m) return safeUrl(s);
  const pages = env.pages();
  const p = pages.find((x) => x.id === m[1]) ?? pages.find((x) => x.slug === m[1]);
  return p ? pageUrl(env.app, env.funnel, p, p.id === pages[0]?.id) : '#';
}
