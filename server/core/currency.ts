import { AsyncLocalStorage } from 'node:async_hooks';
import { installContentLang } from '../i18n/content-lang.js';
import type { Db } from './db.js';

/**
 * The currency money is kept and shown in when nothing more specific says so.
 *
 * Order: the sub-account's setting (`settings.currency`, Settings → Company) → `PGHL_CURRENCY` for the whole installation →
 * USD when the installation writes English (PGHL_CONTENT_LANGUAGE=en), else EUR (the original default).
 *
 * Code that has no sub-account at hand calls `defaultCurrency()`: during a request it answers that request's sub-account
 * (core/app.ts runs each handler in `currencyScope`), elsewhere the installation's default. New rows of tables with a
 * `currency` column that leave it out get the currency of their `location_id` (Db.insert, wired in core/app.ts).
 */

export const CURRENCY_RE = /^[A-Z]{3}$/;
/** Offered in Settings → Company; any other ISO code works through the API and PGHL_CURRENCY. */
export const COMMON_CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'CHF', 'MXN', 'BRL', 'INR', 'JPY', 'ZAR', 'SEK', 'NOK', 'DKK', 'PLN'] as const;

export const isCurrency = (v: unknown): v is string => typeof v === 'string' && CURRENCY_RE.test(v);

export function installCurrency(env: Record<string, string | undefined> = process.env): string {
  const own = String(env.PGHL_CURRENCY ?? '').trim().toUpperCase();
  if (isCurrency(own)) return own;
  return installContentLang(env) === 'en' ? 'USD' : 'EUR';
}

/** A sub-account's currency: its own setting, else the installation's. */
export function locationCurrency(db: Pick<Db, 'get'>, locationId: string | null | undefined): string {
  if (locationId) {
    try {
      const row = db.get<{ c: string | null }>("SELECT json_extract(settings, '$.currency') AS c FROM locations WHERE id = ?", locationId);
      if (isCurrency(row?.c)) return row!.c!;
    } catch {
      /* unreadable settings: the installation's default */
    }
  }
  return installCurrency();
}

interface Scope {
  db: Pick<Db, 'get'>;
  /** Read when asked: a handler may still be resolving its sub-account. */
  locationId(): string | null | undefined;
}
export const currencyScope = new AsyncLocalStorage<Scope>();

/** The currency for new money values when the code has no sub-account at hand (see above). */
export function defaultCurrency(): string {
  const s = currencyScope.getStore();
  return s ? locationCurrency(s.db, s.locationId()) : installCurrency();
}

/** For Db.insert: tables that have a currency column, looked up once each. */
export function currencyInsertDefault(db: Db) {
  const has = new Map<string, boolean>();
  return (table: string, row: Record<string, unknown>) => {
    if (row.currency !== undefined && row.currency !== null && row.currency !== '') return;
    let yes = has.get(table);
    if (yes === undefined) {
      try {
        yes = db.all<{ name: string }>(`SELECT name FROM pragma_table_info('${table.replace(/'/g, "''")}')`).some((c) => c.name === 'currency');
      } catch {
        yes = false;
      }
      has.set(table, yes);
    }
    if (!yes) return;
    row.currency = typeof row.location_id === 'string' && table !== 'locations' ? locationCurrency(db, row.location_id) : defaultCurrency();
  };
}
