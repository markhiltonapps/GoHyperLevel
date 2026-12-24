import { SESSION_COOKIE, type Module } from '../core/app.js';
import { parseJson } from '../core/db.js';
import { HttpError, bad, html, notFound, redirect, str, type User } from '../core/http.js';
import { messagePage } from '../core/page.js';
import { id, now, sha256, token } from '../core/util.js';
import { ComposioError, signLinkState, userIdFor, verifyLinkState, type IncomingEvent, type TriggerType } from '../services/composio.js';
import { gmailApi } from '../services/mailbox-gmail.js';
import { graphApi } from '../services/mailbox-graph.js';
import { MAIL_ACCESS, canRead, type MailAccess } from '../services/mailbox-kit.js';
import { mailboxManageable } from '../services/mailbox-access.js';
import { COMPOSIO_TOOLKIT, composioFetcher, composioLinkOf, type ComposioMailLink } from '../services/mailbox-composio.js';
import { getMailbox, kickSync, syncMailbox, type MailboxRow } from '../services/mailbox-sync.js';
import { PROVIDER_LABEL, type Provider } from '../services/oauth.js';
import type { ComposioApi, KeyInfo } from './composio.js';
import { canManageLocation } from './oauth-connect.js';

/**
 * Connecting a mailbox through Composio (Gmail or Outlook with Composio's own sign-in, no Google/Microsoft
 * app of the agency needed). The sub-account's Composio key (or the agency's) is used; the account is owned
 * by a Composio user of its own – `gohigh:user:<person>` for a personal mailbox, the sub-account's user for a
 * shared one – and is never offered to the assistant's app actions (those only use Apps → Composio).
 * After that the mailbox works like any other: services/mailbox-composio.ts sends its requests via Composio.
 * New mail is announced by a Composio trigger, so the regular check can be rare (each request costs).
 */

const RETURN_TO = '/app/settings/messaging';
const LINK_TTL_MS = 15 * 60_000;
/** First import through Composio: a smaller window (each message is a paid request). */
const COMPOSIO_WINDOW_DAYS = 30;
/** The "new message" trigger for each toolkit (first match wins; otherwise the best-named one). */
const NEW_MAIL_TRIGGER: Record<string, string[]> = { gmail: ['GMAIL_NEW_GMAIL_MESSAGE'], outlook: ['OUTLOOK_MESSAGE_TRIGGER', 'OUTLOOK_NEW_MESSAGE_TRIGGER'] };

export const personalComposioUser = (userId: string) => `gohigh:user:${userId}`;

/** The trigger type that reports newly received mail. */
export function pickMailTrigger(types: TriggerType[], toolkit: string): TriggerType | undefined {
  for (const slug of NEW_MAIL_TRIGGER[toolkit] ?? []) {
    const t = types.find((x) => x.slug === slug);
    if (t) return t;
  }
  return types.find((t) => /MESSAGE|MAIL/.test(t.slug) && !/SENT|EVENT|CALENDAR|CONTACT|DRAFT|FOLDER/.test(t.slug));
}

/** The trigger's config with Composio's own defaults (labels, interval …): nothing is guessed. */
export function triggerDefaults(t: TriggerType): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, p] of Object.entries((t.config?.properties ?? {}) as Record<string, any>)) if (p && p.default !== undefined) out[k] = p.default;
  return out;
}

export const mailboxComposioModule: Module = {
  name: 'mailbox-composio',
  migrations: [
    [
      '001-pending',
      `CREATE TABLE mailbox_composio_pending (
        nonce TEXT PRIMARY KEY, user_id TEXT NOT NULL, scope TEXT NOT NULL, location_id TEXT, key_location TEXT NOT NULL,
        provider TEXT NOT NULL, access TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', mailbox_id TEXT,
        composio_user TEXT NOT NULL, connected_account_id TEXT NOT NULL DEFAULT '', expires_at TEXT NOT NULL
      );`,
    ],
  ],
  register(app) {
    const { db, router } = app;
    const composio = (): ComposioApi => {
      const c = app.services.composio as ComposioApi | undefined;
      if (!c) throw new HttpError(404, 'Das Composio-Modul ist nicht installiert.');
      return c;
    };
    const saveLink = (connectionId: string, link: ComposioMailLink) => db.run('UPDATE oauth_connections SET settings = ?, updated_at = ? WHERE id = ?', JSON.stringify(link), now(), connectionId);
    const savePush = (mailboxId: string, push: Record<string, any>) => db.run('UPDATE mailboxes SET push = ? WHERE id = ?', JSON.stringify(push), mailboxId);
    const back = (p: Record<string, string>) => redirect(`${RETURN_TO}?${new URLSearchParams(p)}`);

    // --- connect: Composio's hosted sign-in ("Connect Link") ---------------------------------------------
    router.post('/api/mailboxes/composio/connect', 'location', async (ctx) => {
      const sid = ctx.cookies[SESSION_COOKIE];
      if (!sid || ctx.via !== 'session' || !ctx.user) throw new HttpError(403, 'Das geht nur angemeldet im Browser');
      const provider = String(ctx.body.provider ?? '') as Provider;
      if (provider !== 'google' && provider !== 'microsoft') throw bad('Unbekannter Anbieter');
      const scope = ctx.body.scope === 'user' ? 'user' : 'location';
      const access = String(ctx.body.access ?? 'full') as MailAccess;
      if (!MAIL_ACCESS.includes(access)) throw bad('Unbekannte Zugriffsstufe');
      if (scope === 'location' && !canManageLocation(ctx.user, ctx.locationId)) throw new HttpError(403, 'Kein Zugriff auf die Einstellungen dieses Sub-Accounts');
      let reconnect: MailboxRow | undefined;
      if (ctx.body.mailbox_id) {
        reconnect = getMailbox(app, String(ctx.body.mailbox_id));
        if (!reconnect || !mailboxManageable(ctx, reconnect) || reconnect.provider !== provider) throw notFound('Postfach nicht gefunden');
      }
      const c = composio();
      const keyLocation = reconnect?.location_id ?? ctx.locationId;
      const info = c.requireKey(keyLocation);
      const toolkit = COMPOSIO_TOOLKIT[provider];
      const authConfigId = await c.authConfigFor(info, toolkit, provider === 'google' ? 'Gmail' : 'Outlook');
      const mbScope = reconnect?.scope ?? scope;
      const owner = reconnect?.owner_user_id ?? ctx.user.id;
      const composioUser = mbScope === 'user' ? personalComposioUser(owner) : userIdFor(reconnect?.location_id ?? ctx.locationId);
      // Come back on the address the person is signed in on (main address or agency domain).
      const host = String(ctx.req.headers.host ?? '').toLowerCase();
      const origins = [app.config.baseUrl.replace(/\/$/, ''), ...(app.services.publicBaseUrl?.() ? [String(app.services.publicBaseUrl()).replace(/\/$/, '')] : [])];
      const origin = origins.find((o) => new URL(o).host === host) ?? app.baseUrl();
      const nonce = token(18);
      const state = signLinkState(app.config.secret, { n: nonce, l: keyLocation, u: ctx.user.id, s: sha256(sid), e: Date.now() + LINK_TTL_MS });
      const link = await c.call(() => c.client(info).createLink({ authConfigId, userId: composioUser, callbackUrl: `${origin}/mailboxes/composio/callback?state=${encodeURIComponent(state)}` }));
      db.run('DELETE FROM mailbox_composio_pending WHERE expires_at < ?', now());
      db.insert('mailbox_composio_pending', {
        nonce,
        user_id: ctx.user.id,
        scope: mbScope,
        location_id: mbScope === 'location' ? (reconnect?.location_id ?? ctx.locationId) : null,
        key_location: keyLocation,
        provider,
        access: reconnect?.access ?? access,
        name: str(ctx.body.name, 'Name', { max: 100 }),
        mailbox_id: reconnect?.id ?? null,
        composio_user: composioUser,
        connected_account_id: link.connected_account_id,
        expires_at: new Date(Date.now() + LINK_TTL_MS).toISOString(),
      });
      return { url: link.redirect_url };
    });

    router.get('/mailboxes/composio/callback', 'public', async (ctx) => {
      const sid = ctx.cookies[SESSION_COOKIE];
      const u = sid ? db.get<any>(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`, sha256(sid), now()) : undefined;
      if (!u) return html(messagePage('Nicht angemeldet', 'Bitte zuerst anmelden und das Postfach dann noch einmal verbinden.'), 401);
      let st;
      try {
        st = verifyLinkState(app.config.secret, String(ctx.query.get('state') ?? ''), sha256(sid!));
        if (st.u !== u.id) throw new Error('Das Verbinden gehört zu einer anderen Anmeldung');
      } catch (e) {
        return html(messagePage('Verbinden fehlgeschlagen', (e as Error).message), 400);
      }
      const mp = db.get<any>('SELECT * FROM mailbox_composio_pending WHERE nonce = ?', st.n);
      db.run('DELETE FROM mailbox_composio_pending WHERE nonce = ?', st.n);
      if (!mp || mp.user_id !== u.id || mp.key_location !== st.l || Date.parse(mp.expires_at) < Date.now()) return back({ oauth: 'error', msg: 'Die Anmeldung ist abgelaufen oder wurde schon benutzt – bitte noch einmal verbinden' });
      if (ctx.query.get('status') === 'failed') return back({ oauth: 'error', msg: 'Die Anmeldung wurde abgebrochen oder abgelehnt' });
      const provider = mp.provider as Provider;
      const toolkit = COMPOSIO_TOOLKIT[provider];
      const user: User = { id: u.id, email: u.email, name: u.name, role: u.role, locations: JSON.parse(u.locations || '[]'), permissions: u.permissions ? JSON.parse(u.permissions) : null };
      try {
        if (mp.scope === 'location' && (!mp.location_id || !app.location(mp.location_id) || !canManageLocation(user, mp.location_id))) throw new Error('Kein Zugriff auf diesen Sub-Account');
        const c = composio();
        const info: KeyInfo | null = c.keyInfo(mp.key_location);
        if (!info) throw new Error('Composio ist nicht mehr eingerichtet');
        const client = c.client(info);
        // Callback parameters alone prove nothing: the account must be the one this attempt created, for this Composio user.
        const returned = String(ctx.query.get('connected_account_id') ?? ctx.query.get('connectedAccountId') ?? '');
        const expected = mp.connected_account_id || returned;
        if (!expected || (returned && returned !== expected)) throw new Error('Die Rückmeldung von Composio passt nicht zu diesem Verbindungsversuch');
        if (!mp.connected_account_id && !(await client.listConnectedAccounts({ userId: mp.composio_user, toolkit })).some((a) => a.id === expected)) throw new Error('Composio kennt dieses Konto nicht');
        const acc = await client.getConnectedAccount(expected);
        if (acc.toolkit && acc.toolkit !== toolkit) throw new Error('Composio meldet eine andere App als erwartet');
        if (acc.user_id && acc.user_id !== mp.composio_user) throw new Error('Composio meldet ein anderes Konto als erwartet');
        if (acc.status && acc.status.toUpperCase() !== 'ACTIVE') throw new Error(acc.status_reason || 'Die Verbindung bei Composio ist noch nicht aktiv – bitte noch einmal verbinden');
        const link: ComposioMailLink = { via: 'composio', connected_account_id: acc.id || expected, user_id: mp.composio_user, key_location: mp.key_location };

        // The mailbox's own address, read through the new connection.
        const proxy = (p: any) => client.proxy({ ...p, connectedAccountId: link.connected_account_id, userId: link.user_id });
        const fetcher = composioFetcher(proxy, () => undefined, app.services.oauthFetch ?? fetch);
        const probe = provider === 'google' ? gmailApi(fetcher, async () => 'composio') : graphApi(fetcher, async () => 'composio', '');
        const address = (await probe.profile()).address.toLowerCase();
        if (!address) throw new Error('Die E-Mail-Adresse des Postfachs konnte nicht ermittelt werden');

        const mine = mp.scope === 'location' ? `scope = 'location' AND location_id = ?` : `scope = 'user' AND owner_user_id = ?`;
        const existing: MailboxRow | undefined = mp.mailbox_id
          ? getMailbox(app, mp.mailbox_id)
          : (parseJson(db.get(`SELECT * FROM mailboxes WHERE ${mine} AND provider = ? AND address = ? AND shared_address = ''`, mp.scope === 'location' ? mp.location_id : user.id, provider, address), ['folders', 'rules', 'state', 'push', 'last_result']) as MailboxRow | undefined);
        if (mp.mailbox_id && (!existing || existing.address !== address)) throw new Error(`Das Konto ${address} ist nicht das Konto dieses Postfachs (${existing?.address ?? ''}) – bitte mit demselben Konto verbinden`);
        let mailboxId: string;
        if (existing) {
          // Same mailbox again (or switched over to Composio): new connection, everything else stays.
          const old = composioLinkOf(app, existing.connection_id);
          await app.services.mailboxPush?.stop(existing.id).catch(() => undefined);
          if (old && old.connected_account_id !== link.connected_account_id) await client.deleteConnectedAccount(old.connected_account_id).catch(() => undefined);
          db.run(`UPDATE oauth_connections SET access_token = NULL, refresh_token = NULL, expires_at = NULL, scopes = 'composio', status = 'ok', last_error = NULL, account_email = ?, settings = ?, updated_at = ? WHERE id = ?`, address, JSON.stringify(link), now(), existing.connection_id);
          db.run(`UPDATE mailboxes SET access = ?, status = 'new', last_error = NULL, sync_due = 1, next_sync_at = NULL, enabled = 1, updated_at = ? WHERE id = ?`, mp.access, now(), existing.id);
          mailboxId = existing.id;
        } else {
          const cid = id();
          db.insert('oauth_connections', { id: cid, provider, purpose: 'mail', user_id: user.id, location_id: mp.scope === 'location' ? mp.location_id : null, account_email: address, account_name: '', scopes: 'composio', settings: link, state: {}, status: 'ok', created_at: now(), updated_at: now() });
          mailboxId = id();
          db.insert('mailboxes', {
            id: mailboxId,
            connection_id: cid,
            provider,
            scope: mp.scope,
            location_id: mp.scope === 'location' ? mp.location_id : null,
            owner_user_id: user.id,
            name: mp.name || address,
            address,
            shared_address: '',
            access: mp.access,
            window_days: COMPOSIO_WINDOW_DAYS,
            created_at: now(),
            updated_at: now(),
          });
        }
        const mb = getMailbox(app, mailboxId)!;
        app.services.audit?.({ ctx, action: existing ? 'mailbox.reconnect' : 'mailbox.connect', summary: `${PROVIDER_LABEL[provider]} über Composio: ${address} (${mp.access})`.slice(0, 300), userId: user.id, locationId: mb.location_id, entityId: mb.id });
        setImmediate(() => {
          void (async () => {
            await register(mailboxId).catch(() => undefined);
            await syncMailbox(app, mailboxId, { maxMessages: 100, deadlineMs: 8_000 }).catch(() => undefined);
          })();
        });
        return back({ oauth: 'ok', provider, mailbox: mailboxId });
      } catch (e) {
        return back({ oauth: 'error', msg: (e instanceof ComposioError || e instanceof HttpError ? e.message : (e as Error).message).slice(0, 300) });
      }
    });

    // --- new mail: a Composio trigger instead of Gmail watch / Graph subscriptions -------------------------
    /** Starts the "new message" trigger for a Composio mailbox. Failure is noted on the mailbox, never thrown. */
    async function register(mailboxId: string): Promise<{ ok: boolean; error?: string }> {
      const mb = getMailbox(app, mailboxId);
      const link = mb ? composioLinkOf(app, mb.connection_id) : null;
      if (!mb || !link || !mb.enabled || !canRead(mb.access)) return { ok: false, error: 'Postfach nicht bereit' };
      try {
        const c = composio();
        const info = c.requireKey(link.key_location);
        const client = c.client(info);
        const toolkit = COMPOSIO_TOOLKIT[mb.provider];
        const hook = await c.ensureWebhook(link.key_location);
        const type = pickMailTrigger(await c.call(() => client.listTriggerTypes(toolkit)), toolkit);
        if (!type) throw new Error('Composio bietet für dieses Postfach keinen Auslöser für neue E-Mails');
        if (link.trigger_id) await client.deleteTrigger(link.trigger_id).catch(() => undefined);
        const triggerId = await c.call(() => client.upsertTrigger(type.slug, { userId: link.user_id, connectedAccountId: link.connected_account_id, config: triggerDefaults(type), egressUrl: hook.egress }));
        saveLink(mb.connection_id, { ...link, trigger_id: triggerId });
        savePush(mailboxId, { kind: 'composio_trigger', id: triggerId, trigger: type.slug, registered_at: now() });
        return { ok: true };
      } catch (e) {
        const error = (e as Error).message.slice(0, 300);
        savePush(mailboxId, { kind: 'composio_trigger', error, tried_at: now() });
        return { ok: false, error };
      }
    }

    async function stop(mailboxId: string): Promise<void> {
      const mb = getMailbox(app, mailboxId);
      const link = mb ? composioLinkOf(app, mb.connection_id) : null;
      if (!mb || !link) return;
      if (link.trigger_id) {
        const info = app.services.composio?.keyInfo(link.key_location);
        if (info) await composio().client(info).deleteTrigger(link.trigger_id).catch(() => undefined);
        const { trigger_id: _gone, ...rest } = link;
        saveLink(mb.connection_id, rest);
      }
      savePush(mailboxId, {});
    }

    /** Disconnecting: the trigger and the account at Composio go too (best effort – the mailbox is removed anyway). */
    async function remove(mailboxId: string): Promise<boolean> {
      const mb = getMailbox(app, mailboxId);
      const link = mb ? composioLinkOf(app, mb.connection_id) : null;
      if (!mb || !link) return false;
      await stop(mailboxId);
      const info = app.services.composio?.keyInfo(link.key_location);
      if (!info) return false;
      try {
        await composio().client(info).deleteConnectedAccount(link.connected_account_id);
        return true;
      } catch {
        return false;
      }
    }

    const byTrigger = (triggerId: string) => db.get<{ id: string; settings: string }>(`SELECT id, settings FROM oauth_connections WHERE purpose = 'mail' AND json_extract(settings, '$.via') = 'composio' AND json_extract(settings, '$.trigger_id') = ?`, triggerId);
    const byAccount = (accountId: string) => db.get<{ id: string; settings: string }>(`SELECT id, settings FROM oauth_connections WHERE purpose = 'mail' AND json_extract(settings, '$.via') = 'composio' AND json_extract(settings, '$.connected_account_id') = ?`, accountId);

    /**
     * A Composio webhook event that may belong to a mailbox (called by modules/composio-triggers.ts before it
     * looks for its own triggers). `scopeKey` is the webhook it came in on: 'agency' or a sub-account.
     */
    function onEvent(ev: IncomingEvent, scopeKey: string): { mailboxId: string; kind: 'mail' | 'account' } | null {
      const isTrigger = ev.type === 'composio.trigger.message';
      const row = isTrigger ? (ev.triggerId ? byTrigger(ev.triggerId) : undefined) : ev.connectedAccountId ? byAccount(ev.connectedAccountId) : undefined;
      if (!row) return null;
      const link = JSON.parse(row.settings) as ComposioMailLink;
      const info = app.services.composio?.keyInfo(link.key_location);
      if (!info || composio().scopeKey(link.key_location, info) !== scopeKey) return null;
      if (ev.userId && ev.userId !== link.user_id) return null;
      if (ev.connectedAccountId && ev.connectedAccountId !== link.connected_account_id) return null;
      const mb = db.get<{ id: string }>('SELECT id FROM mailboxes WHERE connection_id = ?', row.id);
      if (!mb) return null;
      if (isTrigger) {
        kickSync(app, mb.id);
        return { mailboxId: mb.id, kind: 'mail' };
      }
      if (ev.type.endsWith('.expired')) {
        db.run(`UPDATE oauth_connections SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?`, 'Composio: Zugriff abgelaufen oder entzogen – bitte neu verbinden', now(), row.id);
        db.run(`UPDATE mailboxes SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?`, 'Zugriff abgelaufen oder entzogen – bitte neu verbinden', now(), mb.id);
      }
      return { mailboxId: mb.id, kind: 'account' };
    }

    app.services.composioMail = { register, stop, remove, onEvent };
  },
};
