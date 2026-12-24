import type { App } from '../core/app.js';
import { ComposioError } from './composio.js';
import { OAuthError } from './oauth.js';
import type { Provider } from './oauth.js';

/**
 * Mailboxes connected through Composio instead of the agency's own Google/Microsoft app. Composio holds the
 * login (its managed OAuth app) and adds it to each request; NeatoOS keeps using its own Gmail and Graph
 * clients unchanged – their requests go through Composio's proxy endpoint (`POST /tools/execute/proxy`)
 * instead of straight to Google or Microsoft. The mailbox's `oauth_connections` row then holds no tokens,
 * only `settings.via = 'composio'` and the Composio account it uses.
 *
 * Costs: every request is one Composio "proxy" call, so these mailboxes sync sparingly (a Composio trigger
 * announces new mail; otherwise a check every 15–30 minutes) – see docs/mailbox-sync.md#composio.
 */

/** Composio's toolkit for each mail provider. */
export const COMPOSIO_TOOLKIT: Record<Provider, string> = { google: 'gmail', microsoft: 'outlook' };

/** The hosts of the two mail APIs; everything else (Graph's pre-signed upload URLs) is fetched directly. */
const API_HOSTS = new Set(['gmail.googleapis.com', 'www.googleapis.com', 'graph.microsoft.com']);
/** Headers the proxy sets itself (Composio adds the login). */
const OWN_HEADERS = new Set(['authorization', 'accept', 'content-type', 'content-length', 'host']);

export interface ComposioMailLink {
  via: 'composio';
  connected_account_id: string;
  /** Composio user that owns the account (`gohigh:<sub-account>` or `gohigh:user:<person>`). */
  user_id: string;
  /** Sub-account whose Composio key is used (its own key or the agency's). */
  key_location: string;
  /** Composio trigger that reports new mail (empty while there is none). */
  trigger_id?: string;
}

/** The Composio part of a mailbox connection, or null for a mailbox with its own Google/Microsoft login. */
export function composioLinkOf(app: App, connectionId: string): ComposioMailLink | null {
  const row = app.db.get<{ settings: string }>('SELECT settings FROM oauth_connections WHERE id = ?', connectionId);
  if (!row) return null;
  try {
    const s = JSON.parse(row.settings || '{}');
    return s?.via === 'composio' && s.connected_account_id ? (s as ComposioMailLink) : null;
  } catch {
    return null;
  }
}

export const RECONNECT = 'Composio: Zugriff abgelaufen oder entzogen – bitte neu verbinden';

/** Marks the connection dead; the next request then asks the person to reconnect (like an expired Google login). */
export function markComposioGone(app: App, connectionId: string, detail = '') {
  app.db.run(`UPDATE oauth_connections SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?`, `${RECONNECT}${detail ? ` (${detail.slice(0, 200)})` : ''}`, new Date().toISOString(), connectionId);
}

/** Stand-in for the access token: there is none to hand out, but a dead connection stops here (OAuthError → "neu verbinden"). */
export function composioToken(app: App, connectionId: string) {
  return async () => {
    const c = app.db.get<{ status: string; last_error: string | null }>('SELECT status, last_error FROM oauth_connections WHERE id = ?', connectionId);
    if (!c) throw new OAuthError('Verbindung fehlt', 'invalid_grant', 401);
    if (c.status === 'error' && /neu verbinden/.test(c.last_error ?? '')) throw new OAuthError(c.last_error ?? RECONNECT, 'invalid_grant', 401);
    return 'composio';
  };
}

export type ProxyFn = (p: { endpoint: string; method: string; body?: unknown; parameters: { name: string; value: string; type: 'header' | 'query' }[] }) => Promise<{ status: number; headers: Record<string, string>; data: unknown }>;

const answer = (status: number, data: unknown, headers: Record<string, string> = {}, method = 'GET') => {
  const empty = status === 204 || status === 205 || status === 304 || method === 'HEAD';
  const text = empty || data === null || data === undefined ? null : typeof data === 'string' ? data : JSON.stringify(data);
  return new Response(text, { status, headers: { 'content-type': 'application/json', ...(headers['retry-after'] ? { 'retry-after': headers['retry-after'] } : {}) } });
};

/**
 * A `fetch` for the mail clients that goes through Composio. Query string and extra headers (Prefer,
 * ConsistencyLevel …) travel as proxy parameters, the JSON body as is; the answer comes back as a normal
 * Response with the provider's status, so the clients' error handling (MailError, 404 lookups, Retry-After)
 * works unchanged. Problems with the Composio account itself (removed, expired) → `gone()` + 401.
 */
export function composioFetcher(proxy: ProxyFn, gone: (detail: string) => void, direct: typeof fetch): typeof fetch {
  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url);
    if (!API_HOSTS.has(url.host)) return direct(input, init);
    const method = (init.method ?? 'GET').toUpperCase();
    const parameters: { name: string; value: string; type: 'header' | 'query' }[] = [];
    // ASSUMPTION (docs/connectors.md#what-to-verify-with-a-real-key): repeated query keys (Gmail's labelIds) are sent as repeated parameters.
    for (const [name, value] of url.searchParams) parameters.push({ name, value, type: 'query' });
    for (const [name, value] of new Headers(init.headers)) if (!OWN_HEADERS.has(name)) parameters.push({ name, value, type: 'header' });
    let body: unknown;
    if (init.body !== undefined && init.body !== null) {
      if (typeof init.body !== 'string') throw new TypeError('Über Composio gehen nur JSON-Anfragen');
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    let r;
    try {
      r = await proxy({ endpoint: `${url.origin}${url.pathname}`, method, body, parameters });
    } catch (e) {
      if (!(e instanceof ComposioError) || e.upstream === 0) throw e; // no answer: a send may have gone out (mailRequest marks it)
      const msg = { error: { message: e.message } };
      // The account behind the mailbox is gone or expired: only reconnecting helps.
      if (e.upstream === 404 || e.upstream === 410 || ((e.upstream === 400 || e.upstream === 403 || e.upstream === 422) && /connected.?account|expired|inactive|revoked/i.test(e.message))) {
        gone(e.message);
        return answer(401, msg);
      }
      if (e.upstream === 402) return answer(429, { error: { message: 'Composio: Kontingent aufgebraucht – im Composio-Tarif nachsehen' } }, { 'retry-after': '3600' });
      if (e.upstream === 429 || e.retryable) return answer(e.upstream === 429 ? 429 : 503, msg, {}, method);
      return answer(502, msg);
    }
    const status = r.status >= 200 && r.status <= 599 ? r.status : 502;
    // Composio refreshes the login itself: a 401 from Google/Microsoft means the access is gone.
    if (status === 401) gone('Anmeldung abgelehnt');
    return answer(status, r.data, r.headers, method);
  }) as typeof fetch;
}
