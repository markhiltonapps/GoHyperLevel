// Each sub-account's currency (Settings → Company, server core/currency.ts), from /api/me: money without its own currency shows in it.
// Kept apart from api.ts (which reads localStorage on load) so pure formatters can use it in node tests too.
const currencies = new Map<string, string>();
// …and the language of texts written for its customers (server i18n/content-lang.ts): default texts in forms start in it.
const contentLangs = new Map<string, 'de' | 'en'>();
let currencyDefault = 'EUR';
let current = '';
export function setCurrencyLocation(id: string) {
  current = id;
}
export function setCurrencies(locs: { id: string; currency?: string; content_language?: string }[], fallback?: string) {
  currencies.clear();
  contentLangs.clear();
  for (const l of locs) {
    if (l.currency) currencies.set(l.id, l.currency);
    if (l.content_language === 'de' || l.content_language === 'en') contentLangs.set(l.id, l.content_language);
  }
  if (fallback) currencyDefault = fallback;
}
export const currentCurrency = () => currencies.get(current) ?? currencyDefault;
/** The current sub-account's content language; German when unknown (the server's own default). */
export const currentContentLang = (): 'de' | 'en' => contentLangs.get(current) ?? 'de';
