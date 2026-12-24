import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The first screen ("This is taking longer than usual … Reload") shows before the session – and with it the user's
 * language – is loaded, and while the server restarts the language files may not arrive at all. It brings its own words
 * and picks the language without loading anything, so an English user never sees German there.
 */

const store = new Map<string, string>();
function setBrowser(lang: string, saved?: string) {
  store.clear();
  if (saved) store.set('pghl.lang', saved);
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  vi.stubGlobal('navigator', { language: lang, languages: [lang] });
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('start screen words', () => {
  it('uses this device’s last language choice, before anything is loaded', async () => {
    setBrowser('de-DE', 'en');
    const { startWords } = await import('../web/src/boot');
    expect(startWords()).toMatchObject({ slow: 'This is taking longer than usual – the connection may be poor.', reload: 'Reload' });
  });

  it('falls back to the browser’s language, and to German only when nothing else is known', async () => {
    setBrowser('es-MX');
    expect((await import('../web/src/boot')).startWords().reload).toBe('Recargar');
    vi.resetModules();
    setBrowser('fr-FR');
    expect((await import('../web/src/boot')).startWords().reload).toBe('Neu laden');
  });
});
