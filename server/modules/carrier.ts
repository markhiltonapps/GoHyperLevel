import type { App, LocationRow, Module } from '../core/app.js';
import { HttpError, bad, text, type Ctx } from '../core/http.js';
import { now } from '../core/util.js';
import { locationCurrency } from '../core/currency.js';
import { channelFetch, firstSeen, inboundMessageId } from '../services/channel-kit.js';
import { sendMail } from '../services/email-providers.js';
import { receiveMessage, type OutMail } from '../services/messaging.js';
import { limitOf } from '../services/saas.js';
import { CARRIER_DEFAULTS, EMAIL_DOMAIN, TWILIO_SID, agencyResend, agencyTwilio, carrierSettings, saveCarrierSettings, senderLocalPart, type CarrierSettings } from '../services/carrier.js';
import { openSecret, sealSecret } from './mail-sync.js';
import { accountOf, logSaasEvent, saasStripe, stripeKeyOf } from './saas.js';
import { debitWallet, servicePrice, walletOf } from './saas-wallet.js';
import { twilioRequest, verifyTwilio } from './telephony.js';

/**
 * Pass-through of the agency's own phone and e-mail accounts to its sub-accounts (services/carrier.ts):
 *
 * - Numbers: a sub-account without its own Twilio login buys numbers on the agency's Twilio account (Phone → Numbers).
 *   Numbers above the plan's included ones cost the plan's number price every month: on the client's card (an
 *   invoice line on their plan's Stripe subscription) or from their prepaid balance. Released numbers stop costing.
 * - Texts and calls run over the same account; inbound texts to a bought number land in the sub-account's inbox.
 * - E-mail: a sub-account without its own sender sends through the agency's Resend domain, as name@domain, with
 *   replies going to its own address.
 */

export type PayWay = 'card' | 'balance' | 'agency';
export interface NumberOffer {
  managed: boolean;
  /** Monthly price of the next number in cents (0 = included in the plan or paid by the agency). */
  price_cents: number;
  currency: string;
  included: number | null;
  used: number;
  pay: PayWay;
  /** Why buying is not possible right now: 'balance' (not enough prepaid balance), 'card' (card payment not connected), else ''. */
  blocked: '' | 'balance' | 'card';
}

/** One calendar month later, capped at the month's last day (31 January → 28/29 February). */
export function addMonth(iso: string): string {
  const d = new Date(iso);
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()));
  const last = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0)).getUTCDate();
  m.setUTCDate(Math.min(d.getUTCDate(), last));
  return m.toISOString();
}
const money = (cents: number, currency: string) => `${(cents / 100).toFixed(2)} ${currency}`;
const openSafe = (app: App, sealed: string) => {
  if (!sealed) return '';
  try {
    return openSecret(app, sealed);
  } catch {
    return '';
  }
};

/** How a sub-account pays for things above its plan: card (Stripe plan), balance (prepaid), or the agency (no plan). */
function payWay(app: App, locationId: string): PayWay {
  const acc = accountOf(app, locationId);
  if (!acc) return 'agency';
  if (acc.sub.billing === 'stripe' && acc.sub.stripe_customer && acc.sub.stripe_subscription && acc.sub.status !== 'canceled') return 'card';
  return 'balance';
}

/** The monthly price of a sub-account's number at position `rank` (0 = first bought): included ones cost nothing. */
function priceAt(app: App, locationId: string, rank: number): number {
  const acc = accountOf(app, locationId);
  if (!acc) return 0;
  const included = limitOf(acc.plan, 'numbers');
  if (included === null || rank < included) return 0;
  return Math.round(servicePrice(app, acc.plan, 'numbers'));
}

const activeNumbers = (app: App, locationId: string) =>
  app.db.all<{ id: string }>(`SELECT id FROM phone_numbers WHERE location_id = ? AND status = 'active' ORDER BY COALESCE(purchased_at, created_at), id`, locationId);
const rankOf = (app: App, locationId: string, rowId: string) => Math.max(0, activeNumbers(app, locationId).findIndex((r) => r.id === rowId));

/** What the next number costs this sub-account and how it would be paid (shown before buying). */
export function numberOffer(app: App, locationId: string): NumberOffer {
  const acc = accountOf(app, locationId);
  const used = activeNumbers(app, locationId).length;
  const managed = !!agencyTwilio(app);
  const pay = payWay(app, locationId);
  const price = priceAt(app, locationId, used);
  const currency = acc?.plan.currency ?? locationCurrency(app.db, locationId);
  let blocked: NumberOffer['blocked'] = '';
  if (managed && price > 0) {
    if (pay === 'balance' && walletOf(app, locationId).balance_micros < price * 10_000) blocked = 'balance';
    if (pay === 'card' && !stripeKeyOf(app)) blocked = 'card';
  }
  return { managed, price_cents: price, currency, included: acc ? limitOf(acc.plan, 'numbers') : null, used, pay, blocked };
}

/** The reason in words (German, like the other server messages) for a refused purchase. */
export function blockedMessage(o: NumberOffer): string {
  if (o.blocked === 'balance') return `Nicht genug Guthaben: eine weitere Nummer kostet ${money(o.price_cents, o.currency)} im Monat. Bitte unter Einstellungen → Abo & Rechnung Guthaben aufladen.`;
  if (o.blocked === 'card') return 'Die Kartenzahlung ist gerade nicht verbunden – bitte bei deiner Agentur melden.';
  return '';
}

/** Charges one month of a number; returns '' or the reason it failed. Idempotent per number and period. */
export async function chargeNumber(app: App, row: { id: string; location_id: string; number: string }, price: number, period: string): Promise<string> {
  if (price <= 0) return '';
  const way = payWay(app, row.location_id);
  const acc = accountOf(app, row.location_id);
  const currency = (acc?.plan.currency ?? locationCurrency(app.db, row.location_id)).toLowerCase();
  const label = `Telefonnummer ${row.number} (${period.slice(0, 10)})`;
  try {
    if (way === 'card' && acc) {
      await saasStripe(
        app,
        'POST',
        '/v1/invoiceitems',
        { customer: acc.sub.stripe_customer, subscription: acc.sub.stripe_subscription, amount: price, currency, description: label, metadata: { saas_location_id: row.location_id, phone_number_id: row.id, period } },
        { idempotencyKey: `num:${row.id}:${period}` },
      );
    } else if (way === 'balance') {
      if (!debitWallet(app, row.location_id, 'numbers', 1, price)) return 'Guthaben aufgebraucht';
    } else return '';
    logSaasEvent(app, row.location_id, 'number_charged', `${row.number}: ${money(price, currency.toUpperCase())} (${way === 'card' ? 'Karte' : 'Guthaben'})`);
    return '';
  } catch (e) {
    return (e as Error).message.slice(0, 200);
  }
}

/** After buying a managed number: its price, the first month charged, paid until a month from now. */
export async function startNumberBilling(app: App, rowId: string): Promise<{ price_cents: number; charge_error: string }> {
  const row = app.db.get<{ id: string; location_id: string; number: string }>('SELECT id, location_id, number FROM phone_numbers WHERE id = ?', rowId);
  if (!row) return { price_cents: 0, charge_error: '' };
  const price = priceAt(app, row.location_id, rankOf(app, row.location_id, row.id));
  const start = now();
  const err = await chargeNumber(app, row, price, start);
  app.db.run('UPDATE phone_numbers SET managed = 1, monthly_cents = ?, paid_until = ?, charge_error = ?, updated_at = ? WHERE id = ?', price, err ? start : addMonth(start), err, now(), row.id);
  return { price_cents: price, charge_error: err };
}

/** Monthly run: every managed number whose month is over is charged again, at its current position's price. */
export async function chargeDueNumbers(app: App, at = new Date()): Promise<number> {
  let n = 0;
  const due = app.db.all<{ id: string; location_id: string; number: string; paid_until: string; updated_at: string; charge_error: string }>(
    `SELECT id, location_id, number, paid_until, updated_at, charge_error FROM phone_numbers WHERE status = 'active' AND managed = 1 AND paid_until IS NOT NULL AND paid_until <= ?`,
    at.toISOString(),
  );
  for (const r of due) {
    // A failed charge is retried every six hours, not on every tick.
    if (r.charge_error && at.getTime() - new Date(r.updated_at).getTime() < 6 * 3600_000) continue;
    const price = priceAt(app, r.location_id, rankOf(app, r.location_id, r.id));
    const err = await chargeNumber(app, r, price, r.paid_until);
    if (err) {
      app.db.run('UPDATE phone_numbers SET charge_error = ?, updated_at = ? WHERE id = ?', err, now(), r.id);
      if (!r.charge_error) logSaasEvent(app, r.location_id, 'number_charge_failed', `${r.number}: ${err}`);
    } else {
      app.db.run('UPDATE phone_numbers SET monthly_cents = ?, paid_until = ?, charge_error = ?, updated_at = ? WHERE id = ?', price, addMonth(r.paid_until), '', now(), r.id);
      n++;
    }
  }
  return n;
}

/** The sender a sub-account uses on the agency domain; replies go to its own address, never to the agency. */
export function agencySender(loc: LocationRow, domain: string): { fromEmail: string; fromName: string; replyTo: string } {
  const e = loc.settings.email ?? {};
  const own = String(e.fromEmail ?? '').trim();
  const onDomain = own.toLowerCase().endsWith(`@${domain}`);
  const fromEmail = onDomain ? own : `${senderLocalPart(loc.name, loc.id.slice(0, 8))}@${domain}`;
  const replyTo = String(e.replyTo ?? '').trim() || (!onDomain && own.includes('@') ? own : '');
  return { fromEmail, fromName: String(e.fromName ?? '').trim() || loc.name, replyTo };
}

function settingsOut(app: App) {
  const s = carrierSettings(app);
  return {
    twilio_sid: s.twilio_sid,
    twilio_token_set: !!s.twilio_token,
    resend_key_set: !!s.resend_key,
    email_domain: s.email_domain,
    phone_on: s.phone_on,
    email_on: s.email_on,
    checked_at: s.checked_at,
    numbers: app.db.get<{ n: number }>(`SELECT COUNT(*) n FROM phone_numbers WHERE status = 'active' AND managed = 1`)?.n ?? 0,
  };
}

export const carrierModule: Module = {
  name: 'carrier',
  register(app) {
    const { router, db } = app;
    const fetcher = () => (app.services.carrierFetch as typeof fetch | undefined) ?? channelFetch(app);

    // --- agency settings (Agency → Clients, plans & templates → SaaS → Settings) ------------------------------------
    router.get('/api/agency/carrier', 'admin', () => settingsOut(app));
    router.put('/api/agency/carrier', 'admin', (ctx) => {
      const b = ctx.body ?? {};
      const next: CarrierSettings = { ...CARRIER_DEFAULTS, ...carrierSettings(app) };
      if (b.twilio_sid !== undefined) {
        const sid = String(b.twilio_sid ?? '').trim();
        if (sid && !TWILIO_SID.test(sid)) throw bad('Account SID ungültig (beginnt mit AC, 34 Zeichen)');
        next.twilio_sid = sid;
      }
      if (b.twilio_token === null) next.twilio_token = '';
      else if (typeof b.twilio_token === 'string' && b.twilio_token.trim()) {
        const t = b.twilio_token.trim();
        if (!/^\S{16,128}$/.test(t)) throw bad('Auth Token ungültig');
        next.twilio_token = sealSecret(app, t);
      }
      if (b.resend_key === null) next.resend_key = '';
      else if (typeof b.resend_key === 'string' && b.resend_key.trim()) {
        const k = b.resend_key.trim();
        if (!/^re_[\w]{8,100}$/.test(k)) throw bad('Resend-API-Schlüssel ungültig (beginnt mit re_)');
        next.resend_key = sealSecret(app, k);
      }
      if (b.email_domain !== undefined) {
        const d = String(b.email_domain ?? '').trim().toLowerCase().replace(/^@/, '');
        if (d && !EMAIL_DOMAIN.test(d)) throw bad('Domain ungültig (z. B. mail.deine-agentur.de)');
        next.email_domain = d;
      }
      if (b.phone_on !== undefined) next.phone_on = b.phone_on === true;
      if (b.email_on !== undefined) next.email_on = b.email_on === true;
      if (next.phone_on && (!next.twilio_sid || !next.twilio_token)) throw bad('Zum Einschalten erst Account SID und Auth Token eintragen');
      if (next.email_on && (!next.resend_key || !next.email_domain)) throw bad('Zum Einschalten erst Resend-Schlüssel und Absender-Domain eintragen');
      saveCarrierSettings(app, next);
      return settingsOut(app);
    });

    /** Checks both logins without changing anything: the Twilio account answers, the Resend domain exists and is verified. */
    router.post('/api/agency/carrier/test', 'admin', async () => {
      const s = carrierSettings(app);
      const out = { twilio: '', resend: '', twilio_ok: false, resend_ok: false };
      const token = openSafe(app, s.twilio_token);
      if (s.twilio_sid && token) {
        try {
          const j = await twilioRequest(app, { accountSid: s.twilio_sid, token }, 'GET', '.json');
          out.twilio_ok = true;
          out.twilio = `${String(j.friendly_name ?? s.twilio_sid)}${j.type === 'Trial' ? ' (Testkonto)' : ''}`;
        } catch (e) {
          out.twilio = (e as Error).message;
        }
      } else out.twilio = 'nicht eingetragen';
      const key = openSafe(app, s.resend_key);
      if (key) {
        try {
          const r = await fetcher()('https://api.resend.com/domains', { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
          const j: any = await r.json().catch(() => ({}));
          // A key with "Sending access" only may not list domains – it still works for sending, which is all we need.
          if (r.status === 401 && j.name === 'restricted_api_key') {
            out.resend_ok = !!s.email_domain;
            out.resend = s.email_domain ? 'Schlüssel gültig (nur Senden) – die Domain bitte bei Resend als bestätigt prüfen' : 'Schlüssel gültig – bitte noch die Absender-Domain eintragen';
            throw null;
          }
          if (!r.ok) throw new Error(j.message || `Resend ${r.status}`);
          const d = (j.data ?? []).find((x: any) => String(x.name ?? '').toLowerCase() === s.email_domain);
          if (!s.email_domain) out.resend = 'Schlüssel gültig – bitte noch die Absender-Domain eintragen';
          else if (!d) out.resend = `Domain ${s.email_domain} ist bei Resend nicht angelegt`;
          else if (d.status === 'verified') {
            out.resend_ok = true;
            out.resend = `${s.email_domain} bestätigt`;
          } else out.resend = `${s.email_domain}: ${d.status} – DNS-Einträge bei Resend prüfen`;
        } catch (e) {
          if (e) out.resend = (e as Error).message;
        }
      } else out.resend = 'nicht eingetragen';
      if (out.twilio_ok || out.resend_ok) saveCarrierSettings(app, { ...s, checked_at: now() });
      return out;
    });

    // --- texts over the agency's account -----------------------------------------------------------------------------
    app.services.smsTransports = {
      ...(app.services.smsTransports ?? {}),
      agency: async (loc: LocationRow, to: string, body: string) => {
        const tw = agencyTwilio(app);
        if (!tw) throw new Error('Die Agentur bietet gerade keine Telefonnummern an');
        const from = db.get<{ number: string }>(
          `SELECT number FROM phone_numbers WHERE location_id = ? AND status = 'active' AND managed = 1 ORDER BY CASE kind WHEN 'main' THEN 0 ELSE 1 END, purchased_at`,
          loc.id,
        )?.number;
        if (!from) throw new Error('Noch keine Telefonnummer – unter Telefon → Nummern eine kaufen');
        const j = await twilioRequest(app, tw, 'POST', '/Messages.json', [
          ['To', to],
          ['From', from],
          ['Body', body],
        ]);
        return { status: 'sent' as const, providerId: String(j.sid ?? '') || undefined };
      },
    };

    /** Inbound text to a number bought here: signed by the agency's Twilio, only for that sub-account's own numbers. */
    router.post('/hooks/twilio/sms-in/:loc', 'public', (ctx: Ctx) => {
      const tw = agencyTwilio(app);
      const loc = app.location(ctx.params.loc);
      if (!tw || !loc) throw new HttpError(404, 'Nicht gefunden');
      verifyTwilio(app, ctx, tw.token);
      const b = ctx.body ?? {};
      const to = String(b.To ?? '');
      const from = String(b.From ?? '').trim();
      const body = String(b.Body ?? '').trim();
      const reply = () => text('<Response></Response>', 'text/xml');
      if (!db.get(`SELECT 1 FROM phone_numbers WHERE location_id = ? AND number = ? AND status = 'active' AND managed = 1`, loc.id, to)) return reply();
      if (!from || !body) return reply();
      if (!firstSeen(app, loc.id, 'sms-hook', inboundMessageId(b))) return reply();
      receiveMessage(app, loc.id, { channel: 'sms', from, body, to });
      return reply();
    });

    // --- e-mail over the agency's Resend domain ----------------------------------------------------------------------
    const agencyEmail = async (loc: LocationRow, mail: OutMail) => {
      const rs = agencyResend(app);
      if (!rs) throw new Error('Die Agentur bietet gerade keinen E-Mail-Versand an');
      const snd = agencySender(loc, rs.domain);
      const r = await sendMail(
        'resend',
        { secrets: { api_key: rs.key }, config: {} },
        {
          fromEmail: snd.fromEmail,
          fromName: mail.fromName || snd.fromName,
          to: mail.to,
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
          replyTo: mail.replyTo || snd.replyTo || undefined,
          ...(mail.headers ? { headers: mail.headers } : {}),
          ...(mail.attachments?.length ? { attachments: mail.attachments } : {}),
        },
        fetcher(),
      );
      return { status: 'sent' as const, providerId: r.providerId || undefined };
    };
    app.services.emailTransports = { ...(app.services.emailTransports ?? {}), agency: agencyEmail };
    /** For deliverEmail: a sub-account without a sender of its own sends through the agency while it offers e-mail. */
    app.services.agencyEmailFallback = () => (agencyResend(app) ? agencyEmail : undefined);

    // --- monthly number charges ---------------------------------------------------------------------------------------
    app.services.carrierChargeDue = (at?: Date) => chargeDueNumbers(app, at);
    let last = 0;
    app.onTick(async () => {
      if (Date.now() - last < 3600_000) return;
      last = Date.now();
      await chargeDueNumbers(app);
    });
  },
};
