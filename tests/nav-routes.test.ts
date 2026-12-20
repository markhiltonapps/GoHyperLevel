import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Every left-menu entry (NAV in web/src/main.tsx) needs a matching `case` in the page switch – otherwise the menu item opens
 * "Seite nicht gefunden." (this happened once with "KI-Agenten").
 */
describe('left menu', () => {
  it('has a page for every menu entry', () => {
    const src = readFileSync(new URL('../web/src/main.tsx', import.meta.url), 'utf8');
    const nav = [...src.matchAll(/^\s*\['([\w-]+)', '[\w-]+', '/gm)].map((m) => m[1]);
    const cases = new Set([...src.matchAll(/case '([\w-]+)':/g)].map((m) => m[1]));
    expect(nav.length).toBeGreaterThan(20);
    expect(nav).toContain('ai-agents');
    expect(nav.filter((r) => !cases.has(r))).toEqual([]);
  });
});
