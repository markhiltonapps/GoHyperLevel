import type { App, Module } from '../core/app.js';
import { HttpError, bad, notFound, str } from '../core/http.js';
import { id, now } from '../core/util.js';
import { installContentLang } from '../i18n/content-lang.js';
import { isReadOnly, limitOf, monthKey, type Plan, type UsageKey } from '../services/saas.js';
import { burnPerDay, callMinutes, centsToMicros, daysLeft, runOutDate, SERVICES, unitPrice, type ServiceKey } from '../services/saas-pricing.js';
import { accountOf, logSaasEvent, saasSettings, saasStripe, stockCount, stripeKeyOf, usageOf } from './saas.js';
import type { Tool } from './mcp.js';

/**
 * SaaS mode, the customer's prepaid balance ("Guthaben"): money the sub-account keeps with the agency for
 * use above its plan's monthly allowances. Kept in micros (services/saas-pricing.ts).
 *
 * - Credits: top-ups by card (Stripe Checkout on the agency's Stripe, card saved for automatic top-ups), the
 *   plan's monthly gift, gifts from the agency. Each credit has a `ref`, so a webhook or a retry never pays twice.
 * - Debits: modules/saas-gate.ts charges e-mails, SMS and AI requests above the allowance one by one
 *   (`chargeUsage`); call minutes are read from the calls table every few minutes (`meterCalls`). Debits of one
 *   kind are summed into one line per day, so the activity list stays short.
 * - Automatic top-up: below the customer's threshold, an off-session payment with the saved card, at most hourly.
 */

export interface WalletRow {
  location_id: string;
  balance_micros: number;
  auto_on: number;
  auto_amount_cents: number;
  auto_below_cents: number;
  payment_method: string;
  stripe_customer: string;
  auto_tried_at: string | null;
  auto_error: string;
  created_at: string;
  updated_at: string;
}

export function walletOf(app: App, locationId: string): WalletRow {
  const row = app.db.get<WalletRow>('SELECT * FROM saas_wallets WHERE location_id = ?', locationId);
  return row ?? { location_id: locationId, balance_micros: 0, auto_on: 0, auto_amount_cents: 5000, auto_below_cents: 1000, payment_method: '', stripe_customer: '', auto_tried_at: null, auto_error: '', created_at: now(), updated_at: now() };
}
const ensureWallet = (app: App, locationId: string) =>
  app.db.run('INSERT OR IGNORE INTO saas_wallets (location_id, created_at, updated_at) VALUES (?, ?, ?)', locationId, now(), now());

/** Adds money; false when `ref` was booked before (webhook twice, page reload). */
export function creditWallet(app: App, locationId: string, micros: number, kind: 'topup' | 'gift' | 'monthly_gift' | 'auto_topup' | 'adjust', detail: string, ref?: string, userId?: string): boolean {
  return app.db.tx(() => {
    if (ref && app.db.get('SELECT id FROM saas_wallet_tx WHERE ref = ?', ref)) return false;
    ensureWallet(app, locationId);
    app.db.run('UPDATE saas_wallets SET balance_micros = balance_micros + ?, updated_at = ? WHERE location_id = ?', micros, now(), locationId);
    app.db.insert('saas_wallet_tx', { id: id(), location_id: locationId, kind, amount_micros: micros, qty: 0, metric: '', detail: detail.slice(0, 200), ref: ref ?? null, user_id: userId ?? null, at: now(), updated_at: now() });
    return true;
  });
}

/**
 * Takes `qty` units at `priceCents` each from the balance; summed into one line per kind and day.
 * Without `allowNegative` it refuses (false) when the balance doesn't cover it.
 */
export function debitWallet(app: App, locationId: string, metric: string, qty: number, priceCents: number, allowNegative = false): boolean {
  const amount = centsToMicros(priceCents * qty);
  if (amount <= 0) return true;
  return app.db.tx(() => {
    const w = walletOf(app, locationId);
    if (!allowNegative && w.balance_micros < amount) return false;
    ensureWallet(app, locationId);
    app.db.run('UPDATE saas_wallets SET balance_micros = balance_micros - ?, updated_at = ? WHERE location_id = ?', amount, now(), locationId);
    const day = now().slice(0, 10);
    app.db.run(
      `INSERT INTO saas_wallet_tx (id, location_id, kind, amount_micros, qty, metric, detail, ref, at, updated_at) VALUES (?, ?, 'usage', ?, ?, ?, '', ?, ?, ?)
       ON CONFLICT(ref) DO UPDATE SET amount_micros = amount_micros + excluded.amount_micros, qty = qty + excluded.qty, updated_at = excluded.updated_at`,
      id(), locationId, -amount, qty, metric, `use:${locationId}:${metric}:${day}`, now(), now(),
    );
    return true;
  });
}

/** The customer's price per unit for a service on this plan, in cents. */
export function servicePrice(app: App, plan: Plan, k: string): number {
  const s = saasSettings(app);
  return unitPrice(plan, k, Number(s.unit_cost[k] ?? 0), s.markup_percent);
}

const label = (k: string) => SERVICES.find((x) => x.key === k)?.label ?? k;
export const walletEmptyMessage = (k: string) =>
  `Dein Guthaben ist aufgebraucht: ${label(k)} über dem Monatskontingent werden aus dem Guthaben bezahlt. Bitte unter Einstellungen → Abo & Rechnung Guthaben aufladen.`;

/** For saas-gate: the allowance is used up and the plan says "from the balance" – charge one unit, or a message. */
export function chargeUsage(app: App, locationId: string, plan: Plan, k: UsageKey): string | undefined {
  const price = servicePrice(app, plan, k);
  return debitWallet(app, locationId, k, 1, price) ? undefined : walletEmptyMessage(k);
}

const balanceName = () => (installContentLang() === 'de' ? 'Guthaben' : 'Prepaid balance');
const monthStart = (at = new Date()) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)).toISOString();

/** Call minutes this month (every started minute): AI agent calls, and all other answered calls. */
export function callMinutesOf(app: App, locationId: string, at = new Date()): Record<'ai_minutes' | 'phone_minutes', number> {
  try {
    const rows = app.db.all<{ duration: number; reason: string }>(
      `SELECT duration, reason FROM calls WHERE location_id = ? AND started_at >= ? AND ended_at IS NOT NULL AND (answered = 1 OR reason = 'ai')`,
      locationId, monthStart(at),
    );
    const out = { ai_minutes: 0, phone_minutes: 0 };
    for (const r of rows) out[r.reason === 'ai' ? 'ai_minutes' : 'phone_minutes'] += callMinutes(Number(r.duration));
    return out;
  } catch {
    return { ai_minutes: 0, phone_minutes: 0 };
  }
}

const TOOLS: Tool[] = [
  {
    name: 'ghl_saas_balances',
    title: 'Guthaben der Kunden',
    description: 'SaaS: alle Sub-Accounts mit Tarif, Guthaben (in Währungseinheiten), Verbrauch pro Tag und wie viele Tage das Guthaben noch reicht; Karte hinterlegt ja/nein.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    agencyOnly: true,
    run: async (call) =>
      ((await call.api('GET', '/api/saas/locations')) as any[])
        .filter((r) => r.plan)
        .map((r) => ({ location_id: r.location_id, name: r.name, plan: r.plan.name, balance: r.wallet ? r.wallet.balance_micros / 1e6 : null, per_day: r.wallet ? r.wallet.per_day_micros / 1e6 : null, days_left: r.wallet?.days_left ?? null, card: !!r.wallet?.card })),
  },
  {
    name: 'ghl_saas_gift_balance',
    title: 'Guthaben schenken',
    description: 'SaaS: schreibt einem Sub-Account Guthaben gut (amount in Währungseinheiten, z. B. 25 = 25 $; 1 bis 1000), kostenlos für den Kunden, mit optionaler Notiz. Nur nach ausdrücklicher Bestätigung von Betrag und Sub-Account durch den Nutzer aufrufen.',
    inputSchema: { type: 'object', properties: { location_id: { type: 'string' }, amount: { type: 'number' }, note: { type: 'string' } }, required: ['location_id', 'amount'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    agencyOnly: true,
    // Money for a customer: the assistant asks before it runs (tests/agent-coverage.test.ts).
    klassFor: () => 'sensitive',
    run: (call, a) => call.api('POST', `/api/saas/locations/${encodeURIComponent(a.location_id)}/wallet/gift`, { body: { amount_cents: Math.round(Number(a.amount) * 100), note: a.note } }),
  },
  {
    name: 'ghl_my_billing',
    title: 'Mein Tarif & Guthaben',
    description: 'Tarif des Sub-Accounts: was im Monat enthalten ist und wie viel davon verbraucht ist (mit Datum, wann es beim aktuellen Tempo aufgebraucht ist), Preis je Einheit darüber, Guthaben und wie lange es reicht, Telefonnummern, letzte Buchungen.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (call) => call.api('GET', '/api/saas/account/billing'),
  },
];

export const saasWalletModule: Module = {
  name: 'saas-wallet',
  migrations: [
    [
      '001-init',
      `
      CREATE TABLE saas_wallets (
        location_id TEXT PRIMARY KEY REFERENCES locations(id) ON DELETE CASCADE,
        balance_micros INTEGER NOT NULL DEFAULT 0, auto_on INTEGER NOT NULL DEFAULT 0,
        auto_amount_cents INTEGER NOT NULL DEFAULT 5000, auto_below_cents INTEGER NOT NULL DEFAULT 1000,
        payment_method TEXT NOT NULL DEFAULT '', stripe_customer TEXT NOT NULL DEFAULT '',
        auto_tried_at TEXT, auto_error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE saas_wallet_tx (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, amount_micros INTEGER NOT NULL, qty INTEGER NOT NULL DEFAULT 0, metric TEXT NOT NULL DEFAULT '',
        detail TEXT NOT NULL DEFAULT '', ref TEXT UNIQUE, user_id TEXT, at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX saas_wallet_tx_loc ON saas_wallet_tx(location_id, at);
      `,
    ],
  ],
  register(app) {
    const { db, router } = app;
    app.services.mcpTools = [...(app.services.mcpTools ?? []), ...TOOLS];

    /** Balance, pace and days left for one sub-account. */
    const summary = (locationId: string) => {
      const w = walletOf(app, locationId);
      const debits = db.all<{ amount_micros: number; at: string }>(`SELECT amount_micros, updated_at AS at FROM saas_wallet_tx WHERE location_id = ? AND kind = 'usage' AND updated_at >= ?`, locationId, new Date(Date.now() - 14 * 864e5).toISOString());
      const perDay = burnPerDay(debits, new Date(), 14, w.created_at);
      return { balance_micros: w.balance_micros, per_day_micros: perDay, days_left: daysLeft(w.balance_micros, perDay), card: !!w.payment_method, auto_on: !!w.auto_on };
    };
    app.services.saasWalletSummary = summary;

    // --- agency: gift --------------------------------------------------------------------------------
    router.post('/api/saas/locations/:id/wallet/gift', 'admin', (ctx) => {
      const loc = app.location(ctx.params.id);
      if (!loc) throw notFound('Sub-Account nicht gefunden');
      const cents = Number(ctx.body?.amount_cents);
      if (!Number.isInteger(cents) || cents < 100 || cents > 100_000) throw bad('Betrag: 1 bis 1.000');
      const note = str(ctx.body?.note, 'Notiz', { max: 200 });
      creditWallet(app, loc.id, cents * 10_000, 'gift', note || 'Geschenk deiner Agentur', undefined, ctx.user?.id);
      logSaasEvent(app, loc.id, 'wallet_gift', `${(cents / 100).toFixed(2)}${note ? ` – ${note}` : ''}`);
      return summary(loc.id);
    });

    // --- the sub-account's billing page ----------------------------------------------------------------
    router.get('/api/saas/account/billing', 'location', async (ctx) => {
      const acc = accountOf(app, ctx.locationId);
      if (!acc) return { plan: null };
      const { plan, sub } = acc;
      const usage = usageOf(app, ctx.locationId);
      const services = SERVICES.map((x) => {
        const limit = limitOf(plan, x.key as any);
        const used = x.meter === 'stock' ? stockCount(app, ctx.locationId, x.key as any) : Number((usage as any)[x.key] ?? 0);
        const after = x.meter === 'stock' ? 'block' : (plan.overage?.[x.key as UsageKey] ?? 'block');
        const mode = limit === 0 && after !== 'wallet' ? 'off' : limit === null ? 'unlimited' : 'limited';
        return {
          key: x.key,
          group: x.group,
          mode,
          allowance: limit,
          used,
          after,
          monthly: x.meter !== 'stock',
          price_cents: after === 'wallet' || after === 'bill' || x.key === 'numbers' ? servicePrice(app, plan, x.key) : null,
          run_out: x.meter !== 'stock' ? runOutDate(used, limit) : null,
        };
      });
      let numbers: { number: string; label: string }[] = [];
      try {
        numbers = db.all(`SELECT number, label FROM phone_numbers WHERE location_id = ? AND status = 'active' ORDER BY created_at`, ctx.locationId);
      } catch {
        /* telephony not installed */
      }
      const w = walletOf(app, ctx.locationId);
      const activity = db.all('SELECT kind, metric, qty, amount_micros, detail, updated_at AS at FROM saas_wallet_tx WHERE location_id = ? ORDER BY updated_at DESC LIMIT 15', ctx.locationId);
      const customer = sub.stripe_customer || w.stripe_customer;
      let invoices: any[] = [];
      if (customer && stripeKeyOf(app)) {
        try {
          const r = await saasStripe(app, 'GET', '/v1/invoices', { customer, limit: 6 });
          invoices = (r?.data ?? []).map((i: any) => ({ id: i.id, number: i.number ?? '', at: i.created ? new Date(i.created * 1000).toISOString() : null, amount_cents: Number(i.total ?? i.amount_due ?? 0), currency: String(i.currency ?? plan.currency).toUpperCase(), status: i.status, url: i.hosted_invoice_url ?? '' }));
        } catch {
          /* Stripe unreachable: the portal still has them */
        }
      }
      return {
        plan: { id: plan.id, name: plan.name, currency: plan.currency, price_cents: sub.interval === 'year' ? plan.price_year_cents : plan.price_month_cents, interval: sub.interval, renews: sub.current_period_end, status: sub.status },
        services,
        wallet: plan.wallet
          ? {
              ...summary(ctx.locationId),
              monthly_gift_cents: plan.wallet.monthly_gift_cents,
              topups: plan.wallet.topups,
              auto_allowed: plan.wallet.auto_topup,
              auto: { on: !!w.auto_on, amount_cents: w.auto_amount_cents, below_cents: w.auto_below_cents, error: w.auto_error },
              can_topup: !!stripeKeyOf(app) && !isReadOnly(sub.status),
            }
          : null,
        numbers,
        activity,
        invoices,
        portal: sub.billing === 'stripe' && !!sub.stripe_customer,
      };
    });

    const back = () => `${app.baseUrl()}/app/settings/subscription`;

    router.post('/api/saas/account/wallet/topup', 'location', async (ctx) => {
      const acc = accountOf(app, ctx.locationId);
      if (!acc?.plan.wallet) throw bad('Für diesen Tarif gibt es kein Guthaben');
      if (isReadOnly(acc.sub.status)) throw bad('Das Konto ist pausiert – bitte zuerst die offene Zahlung erledigen');
      const cents = Number(ctx.body?.amount_cents);
      if (!acc.plan.wallet.topups.includes(cents)) throw bad('Diesen Betrag bietet dein Tarif nicht an');
      if (!stripeKeyOf(app)) throw bad('Aufladen per Karte ist noch nicht eingerichtet – bitte wende dich an deine Agentur');
      const w = walletOf(app, ctx.locationId);
      const customer = w.stripe_customer || acc.sub.stripe_customer;
      const meta = { saas_wallet_location: ctx.locationId, amount_cents: String(cents) };
      const session = await saasStripe(app, 'POST', '/v1/checkout/sessions', {
        mode: 'payment',
        line_items: [{ price_data: { currency: acc.plan.currency.toLowerCase(), unit_amount: cents, product_data: { name: balanceName() } }, quantity: 1 }],
        ...(customer ? { customer } : { customer_creation: 'always', ...(acc.sub.email ? { customer_email: acc.sub.email } : {}) }),
        payment_intent_data: { setup_future_usage: 'off_session', metadata: meta },
        client_reference_id: ctx.locationId,
        metadata: meta,
        success_url: `${back()}?topup={CHECKOUT_SESSION_ID}`,
        cancel_url: back(),
      });
      if (!session?.url) throw new HttpError(502, 'Stripe hat keine Bezahlseite geliefert');
      return { url: session.url };
    });

    /** A paid top-up session: credit once, remember the customer and card for automatic top-ups. */
    async function bookSession(session: any) {
      const loc = String(session?.metadata?.saas_wallet_location ?? '');
      if (!loc || !app.location(loc)) return { handled: 'ignored' };
      if (session.payment_status !== 'paid') return { handled: 'unpaid' };
      const cents = Number(session.amount_total ?? session.metadata?.amount_cents ?? 0);
      if (!(cents > 0)) return { handled: 'ignored' };
      const booked = creditWallet(app, loc, cents * 10_000, 'topup', 'Aufgeladen per Karte', String(session.id));
      ensureWallet(app, loc);
      const customer = String(typeof session.customer === 'object' ? (session.customer?.id ?? '') : (session.customer ?? ''));
      let pm = '';
      const piId = typeof session.payment_intent === 'object' ? session.payment_intent?.id : session.payment_intent;
      if (typeof session.payment_intent === 'object') pm = String(session.payment_intent?.payment_method ?? '');
      else if (piId) {
        try {
          pm = String((await saasStripe(app, 'GET', `/v1/payment_intents/${encodeURIComponent(piId)}`))?.payment_method ?? '');
        } catch {
          /* no saved card then */
        }
      }
      if (customer) db.run('UPDATE saas_wallets SET stripe_customer = ?, updated_at = ? WHERE location_id = ?', customer, now(), loc);
      if (pm) db.run(`UPDATE saas_wallets SET payment_method = ?, auto_error = '', updated_at = ? WHERE location_id = ?`, pm, now(), loc);
      if (booked) logSaasEvent(app, loc, 'wallet_topup', (cents / 100).toFixed(2));
      return { handled: booked ? 'wallet_topup' : 'duplicate', locationId: loc };
    }
    app.services.saasWalletCheckout = bookSession;
    /** Automatic top-ups confirmed later by Stripe (normally already booked when created). */
    app.services.saasWalletPayment = (pi: any) => {
      const loc = String(pi?.metadata?.saas_wallet_location ?? '');
      if (!loc || pi?.metadata?.auto !== '1' || pi.status !== 'succeeded' || !app.location(loc)) return { handled: 'ignored' };
      const booked = creditWallet(app, loc, Number(pi.amount_received ?? pi.amount) * 10_000, 'auto_topup', 'Automatisch aufgeladen', String(pi.id));
      return { handled: booked ? 'wallet_auto_topup' : 'duplicate', locationId: loc };
    };

    /** Coming back from Stripe Checkout: ask Stripe directly, so the balance is there before the webhook. */
    router.post('/api/saas/account/wallet/confirm', 'location', async (ctx) => {
      const sid = str(ctx.body?.session_id, 'Sitzung', { max: 200, required: true });
      if (!/^cs_[A-Za-z0-9_]+$/.test(sid)) throw bad('Sitzung ungültig');
      const session = await saasStripe(app, 'GET', `/v1/checkout/sessions/${encodeURIComponent(sid)}`);
      if (String(session?.metadata?.saas_wallet_location ?? '') !== ctx.locationId) throw notFound('Aufladung nicht gefunden');
      const r = await bookSession(session);
      return { ...r, ...summary(ctx.locationId) };
    });

    router.put('/api/saas/account/wallet/auto', 'location', (ctx) => {
      const acc = accountOf(app, ctx.locationId);
      if (!acc?.plan.wallet) throw bad('Für diesen Tarif gibt es kein Guthaben');
      const on = !!ctx.body?.on;
      if (on && !acc.plan.wallet.auto_topup) throw bad('Automatisches Aufladen ist in deinem Tarif nicht vorgesehen');
      const amount = ctx.body?.amount_cents !== undefined ? Number(ctx.body.amount_cents) : walletOf(app, ctx.locationId).auto_amount_cents;
      const below = ctx.body?.below_cents !== undefined ? Number(ctx.body.below_cents) : walletOf(app, ctx.locationId).auto_below_cents;
      if (!acc.plan.wallet.topups.includes(amount)) throw bad('Diesen Betrag bietet dein Tarif nicht an');
      if (!Number.isInteger(below) || below < 0 || below > 50_000) throw bad('Schwelle: 0 bis 500');
      ensureWallet(app, ctx.locationId);
      db.run(`UPDATE saas_wallets SET auto_on = ?, auto_amount_cents = ?, auto_below_cents = ?, auto_error = '', updated_at = ? WHERE location_id = ?`, on ? 1 : 0, amount, below, now(), ctx.locationId);
      return { ...summary(ctx.locationId), auto: { on, amount_cents: amount, below_cents: below, error: '' }, needs_card: on && !walletOf(app, ctx.locationId).payment_method };
    });

    // --- phone: may the agent take another call? ----------------------------------------------------------
    /** A message when the plan's minutes are used up and nothing pays for more (no allowance left, balance empty). */
    app.services.callGate = (locationId: string, k: 'ai_minutes' | 'phone_minutes'): string | undefined => {
      const acc = accountOf(app, locationId);
      if (!acc) return undefined;
      if (isReadOnly(acc.sub.status)) return 'Konto pausiert';
      const limit = limitOf(acc.plan, k);
      if (limit === null) return undefined;
      const used = callMinutesOf(app, locationId)[k];
      if (used < limit) return undefined;
      const after = acc.plan.overage?.[k];
      if (after === 'bill') return undefined;
      if (after === 'wallet' && walletOf(app, locationId).balance_micros > 0) return undefined;
      return after === 'wallet' ? walletEmptyMessage(k) : `Die ${label(k)} dieses Monats sind aufgebraucht`;
    };

    // --- background: call minutes, monthly gift, automatic top-ups ------------------------------------------------
    /** Brings the month's call minutes into saas_usage and charges new minutes above the allowance. */
    function meterCalls(locationId: string, plan: Plan) {
      const month = monthKey();
      const minutes = callMinutesOf(app, locationId);
      for (const k of ['ai_minutes', 'phone_minutes'] as const) {
        const prev = Number(db.get<{ count: number }>('SELECT count FROM saas_usage WHERE location_id = ? AND month = ? AND metric = ?', locationId, month, k)?.count ?? 0);
        const cur = minutes[k];
        if (cur <= prev) continue;
        db.run(`INSERT INTO saas_usage (location_id, month, metric, count) VALUES (?, ?, ?, ?) ON CONFLICT(location_id, month, metric) DO UPDATE SET count = excluded.count`, locationId, month, k, cur);
        const limit = limitOf(plan, k);
        if (limit === null || plan.overage?.[k] !== 'wallet') continue;
        const billable = cur - Math.max(prev, limit);
        // The minutes were already spoken: they are charged even if the balance goes below zero.
        if (billable > 0) debitWallet(app, locationId, k, billable, servicePrice(app, plan, k), true);
      }
    }
    app.services.saasMeterCalls = meterCalls;

    async function autoTopup(w: WalletRow, plan: Plan) {
      const cents = w.auto_amount_cents;
      db.run('UPDATE saas_wallets SET auto_tried_at = ? WHERE location_id = ?', now(), w.location_id);
      try {
        const pi = await saasStripe(
          app,
          'POST',
          '/v1/payment_intents',
          { amount: cents, currency: plan.currency.toLowerCase(), customer: w.stripe_customer, payment_method: w.payment_method, off_session: true, confirm: true, description: balanceName(), metadata: { saas_wallet_location: w.location_id, auto: '1' } },
          { idempotencyKey: `saas-auto-${w.location_id}-${new Date().toISOString().slice(0, 13)}` },
        );
        if (pi?.status === 'succeeded') {
          creditWallet(app, w.location_id, cents * 10_000, 'auto_topup', 'Automatisch aufgeladen', String(pi.id));
          logSaasEvent(app, w.location_id, 'wallet_auto_topup', (cents / 100).toFixed(2));
        } else if (pi?.status !== 'processing') db.run('UPDATE saas_wallets SET auto_error = ? WHERE location_id = ?', `Stripe: ${pi?.status ?? 'unbekannt'}`, w.location_id);
      } catch (e) {
        db.run('UPDATE saas_wallets SET auto_error = ? WHERE location_id = ?', (e as Error).message.slice(0, 200), w.location_id);
        logSaasEvent(app, w.location_id, 'wallet_auto_failed', (e as Error).message);
      }
    }

    async function walletTick() {
      const month = monthKey();
      for (const s of db.all<{ location_id: string; plan_id: string; status: string }>(`SELECT location_id, plan_id, status FROM saas_subscriptions WHERE status IN ('active', 'trialing', 'past_due')`)) {
        const acc = accountOf(app, s.location_id);
        if (!acc) continue;
        meterCalls(s.location_id, acc.plan);
        const gift = acc.plan.wallet?.monthly_gift_cents ?? 0;
        if (gift > 0 && s.status !== 'past_due') creditWallet(app, s.location_id, gift * 10_000, 'monthly_gift', 'Monatliches Guthaben deines Tarifs', `gift:${s.location_id}:${month}`);
        const w = walletOf(app, s.location_id);
        const due = w.auto_on && w.payment_method && w.stripe_customer && acc.plan.wallet?.auto_topup && w.balance_micros < w.auto_below_cents * 10_000;
        const rested = !w.auto_tried_at || Date.now() - new Date(w.auto_tried_at).getTime() > 3600_000;
        if (due && rested && stripeKeyOf(app)) await autoTopup(w, acc.plan);
      }
    }
    app.services.saasWalletTick = walletTick;
    let last = 0;
    app.onTick(async () => {
      if (Date.now() - last < 5 * 60_000) return;
      last = Date.now();
      await walletTick();
    });
  },
};

export type { ServiceKey };
