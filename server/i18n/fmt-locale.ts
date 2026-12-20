/**
 * The locale for dates and numbers the server writes into pages, emails and messages: US English on an English install
 * (PGHL_CONTENT_LANGUAGE=en – 12/20/2026, 1,234.56), German otherwise (20.12.2026, 1.234,56). Read on every call.
 * No imports: shared code the web app also bundles (formatters, calc engine) uses it, and there it is always German.
 */
export function fmtLocale(): 'en-US' | 'de-DE' {
  const v = String((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.PGHL_CONTENT_LANGUAGE ?? '');
  return v.trim().toLowerCase().startsWith('en') ? 'en-US' : 'de-DE';
}
