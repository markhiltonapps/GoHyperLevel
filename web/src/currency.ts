// Each sub-account's currency (Settings → Company, server core/currency.ts), from /api/me: money without its own currency shows in it.
// Kept apart from api.ts (which reads localStorage on load) so pure formatters can use it in node tests too.
const currencies = new Map<string, string>();
let currencyDefault = 'EUR';
let current = '';
export function setCurrencyLocation(id: string) {
  current = id;
}
export function setCurrencies(locs: { id: string; currency?: string }[], fallback?: string) {
  currencies.clear();
  for (const l of locs) if (l.currency) currencies.set(l.id, l.currency);
  if (fallback) currencyDefault = fallback;
}
export const currentCurrency = () => currencies.get(current) ?? currencyDefault;
