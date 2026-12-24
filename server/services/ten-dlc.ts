/**
 * 10DLC (US texting registration) without Twilio: the registration form of a sub-account, the checks that catch the reasons
 * carriers reject most often, and ready-made campaign texts. The Twilio calls are in modules/ten-dlc.ts.
 * Field rules follow Twilio's "Gather the required business information" page. Docs: docs/ten-dlc.md.
 */

export const BUSINESS_TYPES = ['Corporation', 'Limited Liability Corporation', 'Partnership', 'Co-operative', 'Non-profit Corporation'] as const;
export const INDUSTRIES = [
  'AGRICULTURE', 'AUTOMOTIVE', 'BANKING', 'CONSTRUCTION', 'CONSUMER', 'EDUCATION', 'ELECTRONICS', 'ENGINEERING', 'ENERGY', 'FAST_MOVING_CONSUMER_GOODS',
  'FINANCIAL', 'FINTECH', 'FOOD_AND_BEVERAGE', 'GOVERNMENT', 'HEALTHCARE', 'HOSPITALITY', 'INSURANCE', 'JEWELRY', 'LEGAL', 'MANUFACTURING', 'MEDIA',
  'NOT_FOR_PROFIT', 'OIL_AND_GAS', 'ONLINE', 'PROFESSIONAL_SERVICES', 'RAW_MATERIALS', 'REAL_ESTATE', 'RELIGION', 'RETAIL', 'TECHNOLOGY',
  'TELECOMMUNICATIONS', 'TRANSPORTATION', 'TRAVEL',
] as const;
export const COMPANY_TYPES = ['private', 'public', 'non-profit', 'government'] as const;
export const JOB_POSITIONS = ['Director', 'GM', 'VP', 'CEO', 'CFO', 'General Counsel', 'Other'] as const;
export const REGISTRATION_IDS = ['EIN', 'CBN', 'Other'] as const;
export const STOCK_EXCHANGES = ['NASDAQ', 'NYSE', 'AMEX', 'TSX', 'LON', 'OTHER'] as const;
/** The use cases of a standard or low-volume brand (special use cases need Twilio's extra approval and stay in the Console). */
export const USE_CASES = [
  'LOW_VOLUME', 'MIXED', 'MARKETING', 'CUSTOMER_CARE', 'ACCOUNT_NOTIFICATION', 'DELIVERY_NOTIFICATION', '2FA', 'FRAUD_ALERT', 'SECURITY_ALERT',
  'HIGHER_EDUCATION', 'POLLING_VOTING', 'PUBLIC_SERVICE_ANNOUNCEMENT',
] as const;

export interface TenDlcData {
  business_name: string;
  business_type: string;
  business_industry: string;
  registration_identifier: string;
  ein: string;
  website_url: string;
  social_media_urls: string;
  company_type: string;
  stock_exchange: string;
  stock_ticker: string;
  brand_contact_email: string;
  street: string;
  street_secondary: string;
  city: string;
  region: string;
  postal_code: string;
  iso_country: string;
  first_name: string;
  last_name: string;
  email: string;
  phone_number: string;
  business_title: string;
  job_position: string;
  low_volume: boolean;
  usecase: string;
  description: string;
  message_flow: string;
  samples: string[];
  has_links: boolean;
  has_phone: boolean;
  opt_in_keywords: string;
  opt_in_message: string;
  opt_out_keywords: string;
  opt_out_message: string;
  help_keywords: string;
  help_message: string;
  privacy_url: string;
  terms_url: string;
}

export const EMPTY_DATA: TenDlcData = {
  business_name: '', business_type: '', business_industry: '', registration_identifier: 'EIN', ein: '', website_url: '', social_media_urls: '',
  company_type: 'private', stock_exchange: '', stock_ticker: '', brand_contact_email: '',
  street: '', street_secondary: '', city: '', region: '', postal_code: '', iso_country: 'US',
  first_name: '', last_name: '', email: '', phone_number: '', business_title: '', job_position: '',
  low_volume: true, usecase: 'LOW_VOLUME', description: '', message_flow: '', samples: ['', ''], has_links: false, has_phone: false,
  opt_in_keywords: 'START', opt_in_message: '', opt_out_keywords: 'STOP', opt_out_message: '', help_keywords: 'HELP', help_message: '',
  privacy_url: '', terms_url: '',
};

const LIMITS: Partial<Record<keyof TenDlcData, number>> = { description: 4096, message_flow: 2048, opt_in_message: 320, opt_out_message: 320, help_message: 320, opt_in_keywords: 255, opt_out_keywords: 255, help_keywords: 255 };
const BOOLS = ['low_volume', 'has_links', 'has_phone'] as const;

/** A stored or sent form, cleaned: known keys only, trimmed text, 2 to 5 sample messages kept as typed (empty ones too, so the form keeps its rows). */
export function cleanData(input: any, base: TenDlcData = EMPTY_DATA): TenDlcData {
  const out: any = { ...base, samples: [...base.samples] };
  const src = input && typeof input === 'object' ? input : {};
  for (const k of Object.keys(EMPTY_DATA) as (keyof TenDlcData)[]) {
    if (src[k] === undefined) continue;
    if ((BOOLS as readonly string[]).includes(k)) out[k] = !!src[k];
    else if (k === 'samples') out.samples = (Array.isArray(src.samples) ? src.samples : []).slice(0, 5).map((s: unknown) => String(s ?? '').slice(0, 1024));
    else out[k] = String(src[k] ?? '').trim().slice(0, LIMITS[k] ?? 500);
  }
  while (out.samples.length < 2) out.samples.push('');
  return out;
}

export interface Issue {
  /** The form field the issue belongs to. */
  field: keyof TenDlcData;
  /** error: Twilio or the carriers refuse it; warn: a common reason for a rejection. */
  level: 'error' | 'warn';
  /** Stable key; the web app shows a sentence per code (CODES in web/src/pages/TenDlc.tsx). */
  code: string;
}

const URL_RE = /^https?:\/\/[^\s/$.?#][^\s]*\.[^\s]{2,}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const E164_RE = /^\+[1-9]\d{7,14}$/;
const LINK_IN_TEXT = /(https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(com|net|org|io|co|us|biz|info|app)\b/i;
const PHONE_IN_TEXT = /(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/;
const SHORTENERS = /\b(bit\.ly|tinyurl\.com|goo\.gl|t\.co|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|cutt\.ly|shorturl\.at)\b/i;

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
};
/** The business's name as people would see it in a text: the legal name without "Inc.", "LLC" and the like, lower case, plus the website's name. */
export function brandWords(d: Pick<TenDlcData, 'business_name' | 'website_url'>): string[] {
  const name = d.business_name.toLowerCase().replace(/[,.]/g, ' ').replace(/\b(inc|llc|ltd|corp|corporation|co|company|pllc|lp|llp)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const host = hostOf(d.website_url).split('.')[0] ?? '';
  return [name, host].filter((w) => w.length >= 3);
}
const mentionsBrand = (text: string, words: string[]) => {
  const t = text.toLowerCase();
  return words.some((w) => t.includes(w) || t.replace(/\s+/g, '').includes(w.replace(/\s+/g, '')));
};

/** Everything that would make Twilio refuse the registration (errors) or the carriers reject it (warnings). */
export function checkData(d: TenDlcData): Issue[] {
  const out: Issue[] = [];
  const err = (field: Issue['field'], code: string) => out.push({ field, level: 'error', code });
  const warn = (field: Issue['field'], code: string) => out.push({ field, level: 'warn', code });
  const need = (field: keyof TenDlcData) => !String(d[field] ?? '').trim() && err(field, 'required');

  for (const f of ['business_name', 'business_type', 'business_industry', 'ein', 'website_url', 'street', 'city', 'region', 'postal_code', 'first_name', 'last_name', 'email', 'phone_number', 'business_title', 'job_position', 'usecase', 'description', 'message_flow', 'privacy_url', 'terms_url'] as const) need(f);

  if (d.business_type && !(BUSINESS_TYPES as readonly string[]).includes(d.business_type)) err('business_type', 'choice');
  if (d.business_industry && !(INDUSTRIES as readonly string[]).includes(d.business_industry)) err('business_industry', 'choice');
  if (d.job_position && !(JOB_POSITIONS as readonly string[]).includes(d.job_position)) err('job_position', 'choice');
  if (!(COMPANY_TYPES as readonly string[]).includes(d.company_type)) err('company_type', 'choice');
  if (d.usecase && !(USE_CASES as readonly string[]).includes(d.usecase)) err('usecase', 'choice');
  if (d.registration_identifier === 'EIN' && d.ein && !/^\d{2}-?\d{7}$/.test(d.ein)) err('ein', 'ein_format');
  if (d.registration_identifier === 'CBN' && d.ein && !/^\d{9}$/.test(d.ein.replace(/\s/g, ''))) err('ein', 'cbn_format');
  for (const f of ['website_url', 'privacy_url', 'terms_url'] as const) if (d[f] && !URL_RE.test(d[f])) err(f, 'url');
  if (d.email && !EMAIL_RE.test(d.email)) err('email', 'email');
  if (d.phone_number && !E164_RE.test(d.phone_number)) err('phone_number', 'phone');
  if (d.region && !/^[A-Z]{2}$/.test(d.region)) err('region', 'region');
  if (d.iso_country === 'US' && d.postal_code && !/^\d{5}(-\d{4})?$/.test(d.postal_code)) err('postal_code', 'zip');
  if (d.iso_country && !['US', 'CA'].includes(d.iso_country)) warn('iso_country', 'country');

  if (d.company_type === 'public') {
    for (const f of ['stock_exchange', 'stock_ticker', 'brand_contact_email'] as const) need(f);
    if (d.brand_contact_email && !EMAIL_RE.test(d.brand_contact_email)) err('brand_contact_email', 'email');
  }
  if (d.company_type === 'government' && (d.business_type !== 'Non-profit Corporation' || d.business_industry !== 'GOVERNMENT')) warn('company_type', 'government');
  if (d.company_type === 'non-profit' && d.business_type && d.business_type !== 'Non-profit Corporation') warn('business_type', 'nonprofit_type');
  if (d.low_volume && d.usecase && d.usecase !== 'LOW_VOLUME') warn('usecase', 'low_volume_usecase');
  if (!d.low_volume && d.usecase === 'LOW_VOLUME') err('usecase', 'low_volume_off');

  const site = hostOf(d.website_url);
  if (site && d.terms_url && hostOf(d.terms_url) && hostOf(d.terms_url) !== site) warn('terms_url', 'terms_domain');
  if (site && d.privacy_url && hostOf(d.privacy_url) && hostOf(d.privacy_url) !== site) warn('privacy_url', 'privacy_domain');

  const words = brandWords(d);
  if (d.description && (d.description.length < 40 || d.description.length > 4096)) err('description', 'desc_len');
  else if (d.description && words.length && !mentionsBrand(d.description, words)) warn('description', 'desc_brand');
  if (d.message_flow && (d.message_flow.length < 40 || d.message_flow.length > 2048)) err('message_flow', 'flow_len');
  if (d.message_flow && !/\bstop\b/i.test(d.message_flow)) warn('message_flow', 'flow_stop');
  if (d.message_flow && !/privacy/i.test(d.message_flow)) warn('message_flow', 'flow_privacy');

  const samples = d.samples.map((s) => s.trim()).filter(Boolean);
  if (samples.length < 2) err('samples', 'samples_count');
  if (samples.some((s) => s.length < 20)) err('samples', 'sample_len');
  if (words.length && samples.some((s) => !mentionsBrand(s, words))) warn('samples', 'sample_brand');
  if (samples.length && !samples.some((s) => /\bstop\b/i.test(s))) warn('samples', 'sample_stop');
  const linked = samples.some((s) => LINK_IN_TEXT.test(s));
  const phoned = samples.some((s) => PHONE_IN_TEXT.test(s));
  if (linked && !d.has_links) err('has_links', 'links_flag');
  if (!linked && d.has_links) warn('has_links', 'links_missing');
  if (phoned && !d.has_phone) err('has_phone', 'phone_flag');
  if (!phoned && d.has_phone) warn('has_phone', 'phone_missing');
  if (samples.some((s) => SHORTENERS.test(s))) warn('samples', 'shortener');

  for (const f of ['opt_in_message', 'opt_out_message', 'help_message'] as const) if (d[f] && (d[f].length < 20 || d[f].length > 320)) err(f, 'msg_len');
  if (d.opt_in_message && !/\bstop\b/i.test(d.opt_in_message)) warn('opt_in_message', 'optin_stop');
  if (d.opt_in_message && words.length && !mentionsBrand(d.opt_in_message, words)) warn('opt_in_message', 'optin_brand');
  if (d.opt_in_keywords && !d.opt_in_message) err('opt_in_message', 'optin_message');
  for (const f of ['opt_in_keywords', 'opt_out_keywords', 'help_keywords'] as const) if (d[f] && !/^[A-Za-z0-9]+(\s*,\s*[A-Za-z0-9]+)*$/.test(d[f])) err(f, 'keywords');
  return out;
}

/** Ready-made campaign texts from the business details: only empty fields are filled. English, because 10DLC is for US numbers. */
export function suggestTexts(d: TenDlcData): Partial<TenDlcData> {
  const brand = d.business_name.replace(/,?\s+(inc|llc|ltd|corp)\.?$/i, '').trim() || 'our business';
  const site = d.website_url.replace(/\/+$/, '') || 'our website';
  const privacy = d.privacy_url || `${site}/privacy`;
  const terms = d.terms_url || `${site}/terms`;
  const what: Record<string, string> = {
    MARKETING: 'promotions, offers and news',
    CUSTOMER_CARE: 'answers to their questions and support updates',
    ACCOUNT_NOTIFICATION: 'account updates and reminders',
    DELIVERY_NOTIFICATION: 'order and delivery updates',
    '2FA': 'one-time sign-in codes',
    FRAUD_ALERT: 'alerts about suspicious activity on their account',
    SECURITY_ALERT: 'security alerts',
  };
  const topics = what[d.usecase] ?? 'appointment reminders, replies to their questions, account updates and occasional offers';
  const out: Partial<TenDlcData> = {};
  if (!d.description) out.description = `${brand} sends text messages to customers and leads who have opted in on ${site} or in person. Messages include ${topics}. Recipients can reply STOP at any time to opt out.`;
  if (!d.message_flow)
    out.message_flow = `Customers opt in on the contact and booking forms at ${site}: they enter their mobile number and tick an unticked checkbox that reads "I agree to receive text messages from ${brand} about ${topics}. Message frequency varies. Message and data rates may apply. Reply HELP for help or STOP to opt out." Customers can also opt in by texting START to our number. Privacy Policy: ${privacy}. Terms: ${terms}.`;
  const samples = [
    `Hi [first name], this is ${brand}. Your appointment is confirmed for [date] at [time]. Reply STOP to opt out.`,
    `${brand}: thanks for reaching out, [first name]! How can we help? Reply HELP for help, STOP to opt out.`,
  ];
  if (d.usecase === 'MARKETING') samples[1] = `${brand}: [first name], this week only get [offer]. Details at ${site}. Reply STOP to opt out.`;
  if (d.samples.every((s) => !s.trim())) {
    out.samples = samples;
    if (samples.some((s) => LINK_IN_TEXT.test(s))) out.has_links = true;
  }
  if (!d.opt_in_message) out.opt_in_message = `${brand}: you are now subscribed to text messages. Message frequency varies. Msg & data rates may apply. Reply HELP for help, STOP to opt out.`;
  if (!d.opt_out_message) out.opt_out_message = `${brand}: you are unsubscribed and will not receive any more messages. Reply START to subscribe again.`;
  if (!d.help_message) out.help_message = `${brand}: for help visit ${site} or reply to this message. Msg & data rates may apply. Reply STOP to opt out.`;
  if (!d.privacy_url && d.website_url) out.privacy_url = privacy;
  if (!d.terms_url && d.website_url) out.terms_url = terms;
  return out;
}

/** Attributes of Twilio's Trust Hub "customer_profile_business_information" EndUser. */
export function businessAttributes(d: TenDlcData) {
  return {
    business_name: d.business_name,
    business_type: d.business_type,
    business_industry: d.business_industry,
    business_registration_identifier: d.registration_identifier,
    business_registration_number: d.ein,
    business_identity: 'direct_customer',
    business_regions_of_operation: 'USA_AND_CANADA',
    website_url: d.website_url,
    ...(d.social_media_urls ? { social_media_profile_urls: d.social_media_urls } : {}),
  };
}

/** Attributes of the "authorized_representative_1" EndUser. */
export function repAttributes(d: TenDlcData) {
  return { first_name: d.first_name, last_name: d.last_name, email: d.email, phone_number: d.phone_number, business_title: d.business_title, job_position: d.job_position };
}

/** Attributes of the "us_a2p_messaging_profile_information" EndUser (stock details only for a public company). */
export function messagingAttributes(d: TenDlcData) {
  const company_type = (COMPANY_TYPES as readonly string[]).includes(d.company_type) ? d.company_type : 'private';
  return company_type === 'public' ? { company_type, stock_exchange: d.stock_exchange, stock_ticker: d.stock_ticker, brand_contact_email: d.brand_contact_email } : { company_type };
}

/** Parameters of the campaign (UsAppToPerson) request. */
export function campaignParams(d: TenDlcData, brandSid: string): [string, string][] {
  const p: [string, string][] = [
    ['BrandRegistrationSid', brandSid],
    ['Description', d.description],
    ['MessageFlow', d.message_flow],
    ['UsAppToPersonUsecase', d.usecase],
    ['HasEmbeddedLinks', String(!!d.has_links)],
    ['HasEmbeddedPhone', String(!!d.has_phone)],
    ['PrivacyPolicyUrl', d.privacy_url],
    ['TermsAndConditionsUrl', d.terms_url],
  ];
  for (const s of d.samples.map((x) => x.trim()).filter(Boolean)) p.push(['MessageSamples', s]);
  const opt: [keyof TenDlcData, string][] = [
    ['opt_in_message', 'OptInMessage'], ['opt_out_message', 'OptOutMessage'], ['help_message', 'HelpMessage'],
    ['opt_in_keywords', 'OptInKeywords'], ['opt_out_keywords', 'OptOutKeywords'], ['help_keywords', 'HelpKeywords'],
  ];
  for (const [k, name] of opt) if (String(d[k] ?? '').trim()) p.push([name, String(d[k]).trim()]);
  return p;
}

/** Whether a number can join a 10DLC campaign: a US or Canadian local number, not toll-free. */
export function isTenDlcNumber(n: string): boolean {
  return /^\+1\d{10}$/.test(n) && !/^\+1(800|833|844|855|866|877|888)/.test(n);
}
