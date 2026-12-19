import { bad } from './http.js';

const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** "https://WWW.Example.de/x" -> "www.example.de"; throws on anything that isn't a hostname. */
export function normalizeDomain(v: unknown): string {
  const d = String(v ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '')
    .replace(/\.$/, '');
  if (d && !DOMAIN_RE.test(d)) throw bad('Ungültige Domain');
  return d;
}

/** The other half of a www pair: example.com <-> www.example.com (none for deeper subdomains). */
export function domainAlias(d: string): string | undefined {
  if (d.startsWith('www.')) return d.slice(4);
  return d.split('.').length === 2 ? `www.${d}` : undefined;
}

/**
 * Website pages (funnels, CMS paths, search, blog) carry their owner's custom code. On the app's own address they are sandboxed
 * (an opaque origin), so that code can never use a visiting team member's session against the API. On the site's own connected
 * domain there is no session to protect – the app's cookies are host-only and a site domain is never a login domain
 * (domainTaken) – so the page runs normally there; among other things the chat window's microphone then works in place.
 */
export const SITE_SANDBOX = 'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-top-navigation allow-modals';

/** The request reached the site on its own connected domain (or its www twin). */
export function onSiteDomain(req: { headers: Record<string, unknown> } | undefined, site: { domain?: string | null }): boolean {
  if (!site.domain || !req) return false;
  const host = String(req.headers.host ?? '').split(':')[0].toLowerCase();
  return !!host && (host === site.domain || host === domainAlias(site.domain));
}

/** Sets the site sandbox on a page response – unless the page is served on the site's own domain. */
export function sandboxSitePage<R extends { headers: Record<string, string> }>(r: R, req: { headers: Record<string, unknown> } | undefined, site: { domain?: string | null }): R {
  if (onSiteDomain(req, site)) delete r.headers['content-security-policy'];
  else r.headers['content-security-policy'] = SITE_SANDBOX;
  return r;
}
