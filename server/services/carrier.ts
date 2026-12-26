import type { App } from '../core/app.js';
import { openSecret } from '../modules/mail-sync.js';

/**
 * The agency's own phone and e-mail accounts ("pass-through"): one Twilio account and one Resend account the agency
 * connects under Agency → Clients, plans & templates → SaaS → Settings. Sub-accounts without their own Twilio login buy
 * numbers, text and call through the agency's Twilio; sub-accounts without their own e-mail sender send through the
 * agency's Resend domain. The customer never sees these accounts – they see their numbers and the monthly price.
 */
export interface CarrierSettings {
  twilio_sid: string;
  /** Sealed (mail-sync sealSecret). */
  twilio_token: string;
  /** Sealed. */
  resend_key: string;
  /** Domain verified at Resend, e.g. mail.agency.com; sub-accounts send as name@domain. */
  email_domain: string;
  /** Numbers, texts and calls for sub-accounts without their own Twilio account. */
  phone_on: boolean;
  /** E-mail for sub-accounts without their own sender. */
  email_on: boolean;
  checked_at: string | null;
}

export const CARRIER_DEFAULTS: CarrierSettings = {
  twilio_sid: '',
  twilio_token: '',
  resend_key: '',
  email_domain: '',
  phone_on: false,
  email_on: false,
  checked_at: null,
};

export const TWILIO_SID = /^AC[0-9a-fA-F]{32}$/;
export const EMAIL_DOMAIN = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function carrierSettings(app: App): CarrierSettings {
  const row = app.db.get<{ value: string }>('SELECT value FROM agency_settings WHERE key = ?', 'carrier');
  let v: Partial<CarrierSettings> = {};
  try {
    v = row ? JSON.parse(row.value) : {};
  } catch {
    v = {};
  }
  return { ...CARRIER_DEFAULTS, ...v };
}

export function saveCarrierSettings(app: App, s: CarrierSettings) {
  app.db.run('INSERT INTO agency_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', 'carrier', JSON.stringify(s));
}

const open = (app: App, sealed: string) => {
  if (!sealed) return '';
  try {
    return openSecret(app, sealed);
  } catch {
    return '';
  }
};

/** The agency's Twilio login when phone pass-through is on, else null. */
export function agencyTwilio(app: App): { accountSid: string; token: string } | null {
  const s = carrierSettings(app);
  if (!s.phone_on || !TWILIO_SID.test(s.twilio_sid)) return null;
  const token = open(app, s.twilio_token);
  return token ? { accountSid: s.twilio_sid, token } : null;
}

/** The agency's Resend key and domain when e-mail pass-through is on, else null. */
export function agencyResend(app: App): { key: string; domain: string } | null {
  const s = carrierSettings(app);
  if (!s.email_on || !EMAIL_DOMAIN.test(s.email_domain)) return null;
  const key = open(app, s.resend_key);
  return key ? { key, domain: s.email_domain } : null;
}

/** The local part a sub-account sends from on the agency domain: its name, made address-safe. */
export function senderLocalPart(name: string, fallback: string): string {
  const base = name
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base || fallback;
}
