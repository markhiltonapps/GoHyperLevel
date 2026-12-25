/**
 * SaaS mode, usage pricing and the prepaid balance – pure functions, no I/O.
 *
 * The agency sets a profit goal per plan ("keep 80 % of what customers pay") and a minimum it does
 * not want to drop below (65 %). Every tool's price per unit comes from that goal and the agency's
 * own cost (price = cost / (1 − goal)), unless the agency types its own price. Use above a plan's
 * monthly allowance is paid from the customer's prepaid balance, in money (never "credits").
 * Money in the balance is kept in micros (1/1,000,000 of the currency unit), so a text at
 * $0.0415 adds up exactly.
 */

/** Things a plan can price. `meter`: how usage is known (counted on use, read from calls, or counted stock). */
export const SERVICES = [
  { key: 'ai_minutes', group: 'ai', label: 'KI-Anrufminuten', unit: 'Minute', units: 'Minuten', meter: 'calls', defaultCost: 9 },
  { key: 'ai', group: 'ai', label: 'KI-Assistent & Texte', unit: 'Anfrage', units: 'Anfragen', meter: 'count', defaultCost: 3 },
  { key: 'sms', group: 'messages', label: 'SMS', unit: 'SMS', units: 'SMS', meter: 'count', defaultCost: 0.83 },
  { key: 'emails', group: 'messages', label: 'E-Mails', unit: 'E-Mail', units: 'E-Mails', meter: 'count', defaultCost: 0.1 },
  { key: 'phone_minutes', group: 'phone', label: 'Anrufminuten', unit: 'Minute', units: 'Minuten', meter: 'calls', defaultCost: 1.4 },
  { key: 'numbers', group: 'phone', label: 'Telefonnummern', unit: 'Nummer', units: 'Nummern', meter: 'stock', defaultCost: 115 },
  { key: 'contacts', group: 'team', label: 'Kontakte', unit: 'Kontakt', units: 'Kontakte', meter: 'stock', defaultCost: 0 },
  { key: 'users', group: 'team', label: 'Nutzer', unit: 'Nutzer', units: 'Nutzer', meter: 'stock', defaultCost: 0 },
] as const;
export type ServiceKey = (typeof SERVICES)[number]['key'];
export const SERVICE_KEYS = SERVICES.map((s) => s.key) as ServiceKey[];
/** Services paid per use from the balance (the rest are stock: counted, never charged per unit). */
export const METERED: ServiceKey[] = ['ai_minutes', 'ai', 'sms', 'emails', 'phone_minutes'];
export const serviceOf = (k: string) => SERVICES.find((s) => s.key === k);

export interface PlanPricing {
  /** Share of each price the agency keeps (0.8 = 80 %). */
  goal: number;
  /** Warn below this share. */
  floor: number;
}
export const DEFAULT_PRICING: PlanPricing = { goal: 0.8, floor: 0.65 };
export const GOALS = [0.65, 0.7, 0.75, 0.8];
export const FLOORS = [0.5, 0.6, 0.65];

export interface WalletRules {
  /** Free balance added on each new month, in cents. */
  monthly_gift_cents: number;
  /** Top-up amounts the customer can pick, in cents. */
  topups: number[];
  /** Whether the customer may switch on automatic top-ups. */
  auto_topup: boolean;
}
export const DEFAULT_WALLET: WalletRules = { monthly_gift_cents: 1000, topups: [2500, 5000, 10000], auto_topup: true };
export const TOPUP_CHOICES = [1000, 2500, 5000, 10000, 25000];

export const MICROS = 1_000_000;
/** Cents (fractions allowed) → micros. */
export const centsToMicros = (cents: number) => Math.round(cents * 10_000);
export const microsToCents = (micros: number) => micros / 10_000;

/**
 * A price that reads well and never rounds the profit away: at or above 10 cents up to the next cent,
 * below that up to 1/100 of a cent. Input and output in cents.
 */
export function nicePrice(cents: number): number {
  if (!(cents > 0)) return 0;
  if (cents >= 10) return Math.ceil(cents - 1e-9);
  return Math.ceil(cents * 100 - 1e-9) / 100;
}

/** The price per unit that keeps `share` of it as profit. */
export const priceFor = (costCents: number, share: number) => nicePrice(costCents / (1 - Math.min(0.95, Math.max(0, share))));

/** Share of the price that is profit (0..1); 0 when free, below 0 when sold under cost. */
export function margin(priceCents: number, costCents: number): number {
  if (!(priceCents > 0)) return costCents > 0 ? -1 : 0;
  return (priceCents - costCents) / priceCents;
}

/** Cleans the plan's pricing block from the browser. Throws German messages. */
export function cleanPricing(v: any, cur?: PlanPricing | null): PlanPricing | null {
  if (v === undefined) return cur ?? null;
  if (v === null) return null;
  const goal = Number(v.goal ?? cur?.goal ?? DEFAULT_PRICING.goal);
  const floor = Number(v.floor ?? cur?.floor ?? DEFAULT_PRICING.floor);
  if (!Number.isFinite(goal) || goal < 0 || goal > 0.95) throw new Error('Gewinnziel: 0 bis 95 %');
  if (!Number.isFinite(floor) || floor < 0 || floor > 0.95) throw new Error('Mindestgewinn: 0 bis 95 %');
  return { goal: Math.round(goal * 100) / 100, floor: Math.round(Math.min(floor, goal) * 100) / 100 };
}

/** Own prices per service, in cents (fractions allowed); missing = from the goal. */
export function cleanPrices(v: any, cur?: Record<string, number> | null): Record<string, number> {
  if (v === undefined) return { ...(cur ?? {}) };
  if (!v || typeof v !== 'object') throw new Error('Preise als Objekt');
  const out: Record<string, number> = {};
  for (const k of SERVICE_KEYS) {
    const x = v[k];
    if (x === undefined || x === null || x === '') continue;
    const n = Number(String(x).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > 100_000) throw new Error(`Preis für ${serviceOf(k)!.label}: 0 bis 1.000`);
    out[k] = Math.round(n * 10_000) / 10_000;
  }
  return out;
}

export function cleanWallet(v: any, cur?: WalletRules | null): WalletRules | null {
  if (v === undefined) return cur ?? null;
  if (v === null) return null;
  const base = cur ?? DEFAULT_WALLET;
  const gift = v.monthly_gift_cents !== undefined ? Number(v.monthly_gift_cents) : base.monthly_gift_cents;
  if (!Number.isInteger(gift) || gift < 0 || gift > 100_000) throw new Error('Monatliches Guthaben: 0 bis 1.000');
  let topups = base.topups;
  if (v.topups !== undefined) {
    if (!Array.isArray(v.topups)) throw new Error('Aufladebeträge als Liste');
    topups = [...new Set(v.topups.map(Number))].filter((n) => Number.isInteger(n) && (n as number) >= 500 && (n as number) <= 100_000).sort((a, b) => (a as number) - (b as number)) as number[];
  }
  return { monthly_gift_cents: gift, topups: topups.slice(0, 6), auto_topup: v.auto_topup !== undefined ? !!v.auto_topup : base.auto_topup };
}

type PricedPlan = { prices?: Record<string, number> | null; pricing?: PlanPricing | null; markup_percent?: number | null };

/** Price per unit in cents: own price, else from the profit goal, else (older plans) cost + markup. */
export function unitPrice(plan: PricedPlan, k: string, costCents: number, defaultMarkup: number): number {
  const own = plan.prices?.[k];
  if (own !== undefined && own !== null) return Number(own);
  if (plan.pricing) return priceFor(costCents, plan.pricing.goal);
  return Math.round(costCents * (1 + (plan.markup_percent ?? defaultMarkup) / 100) * 10_000) / 10_000;
}

/** Services on a plan that keep less than its minimum profit (switched on, with a cost). */
export function belowFloor(plan: PricedPlan & { limits?: Record<string, number | null | undefined> }, costs: Record<string, number>): ServiceKey[] {
  if (!plan.pricing) return [];
  return SERVICE_KEYS.filter((k) => {
    if (plan.limits?.[k] === 0) return false;
    const cost = costs[k] ?? 0;
    if (!(cost > 0)) return false;
    return margin(unitPrice(plan, k, cost, 0), cost) < plan.pricing!.floor - 1e-9;
  });
}

// --- pace --------------------------------------------------------------------------------

/** Days since the month began (at least 1) and days in the month. */
export function monthProgress(at: Date = new Date()) {
  const start = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1);
  const end = Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1);
  return { elapsed: Math.max(1, (at.getTime() - start) / 864e5), days: (end - start) / 864e5, end: new Date(end) };
}

/**
 * When a monthly allowance runs out at this month's pace: null = not this month (or unlimited),
 * a date (ISO) otherwise; 'now' when it is already used up.
 */
export function runOutDate(used: number, allowance: number | null, at: Date = new Date()): string | null {
  if (allowance === null) return null;
  if (used >= allowance) return 'now';
  const { elapsed, end } = monthProgress(at);
  const perDay = used / elapsed;
  if (perDay <= 0) return null;
  const t = at.getTime() + ((allowance - used) / perDay) * 864e5;
  return t >= end.getTime() ? null : new Date(t).toISOString();
}

/** Average spend per day from usage debits (micros, negative numbers) over the last `days`. */
export function burnPerDay(debits: { amount_micros: number; at: string }[], at: Date = new Date(), days = 14, since?: string): number {
  const from = at.getTime() - days * 864e5;
  const total = debits.filter((d) => new Date(d.at).getTime() >= from && d.amount_micros < 0).reduce((s, d) => s - d.amount_micros, 0);
  // Count only the days the balance existed, so a new account isn't averaged over empty weeks.
  const first = since ? Math.max(from, new Date(since).getTime()) : from;
  const span = Math.max(1, (at.getTime() - first) / 864e5);
  return Math.round(total / Math.min(days, span));
}

/** Days the balance lasts at this pace (null = no spending yet). */
export const daysLeft = (balanceMicros: number, perDayMicros: number): number | null => (perDayMicros > 0 ? Math.max(0, Math.floor(balanceMicros / perDayMicros)) : null);

/** Whole minutes for a call (every started minute counts, as the carriers bill). */
export const callMinutes = (seconds: number) => (seconds > 0 ? Math.ceil(seconds / 60) : 0);
