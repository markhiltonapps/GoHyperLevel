import { describe, expect, it } from 'vitest';

// The web code reads the saved language on import: a small stand-in for the browser's storage.
const mem = new Map<string, string>();
(globalThis as any).localStorage ??= { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) };
const { buildOf, UPDATE_CHECK_MS } = await import('../web/src/lazy');

/** "A new version is available – Reload" (docs/app.md#new-version): the start page names the build it belongs to. */
describe('update prompt', () => {
  it('reads the build from the start page', () => {
    expect(buildOf('<script type="module" crossorigin src="/assets/index-DRBXIsEq.js"></script>')).toBe('DRBXIsEq');
    expect(buildOf('<script src="/assets/index-a_b-C1.js">')).toBe('a_b-C1');
    expect(buildOf('<h1>NeatoOS</h1>')).toBeNull();
    expect(buildOf('<script src="/assets/vendor-X1.js">')).toBeNull();
  });
  it('checks every few minutes, not constantly', () => {
    expect(UPDATE_CHECK_MS).toBeGreaterThanOrEqual(60_000);
    expect(UPDATE_CHECK_MS).toBeLessThanOrEqual(10 * 60_000);
  });
});
