import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * An effect may only return a clean-up function. Newer browsers return a Promise from DOM methods such as
 * scrollIntoView, scrollTo or play – written as `useEffect(() => el.scrollIntoView())`, that Promise becomes
 * the "clean-up" and React throws "destroy is not a function" when the component goes away (it crashed the
 * app on leaving Settings in Chrome). Give such effects a body in braces.
 */
const DOM_PROMISE = /\.(scrollIntoView|scrollTo|scrollBy|scroll|play|requestFullscreen|exitFullscreen|showPicker|requestPointerLock|animate|startViewTransition)\(/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

describe('effects return only clean-up functions', () => {
  it('no expression-bodied effect hands back the result of a DOM method', () => {
    const bad: string[] = [];
    for (const f of files('web/src')) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/use(?:Layout)?Effect\(\s*\(\)\s*=>\s*(?!\{|\(\)\s*=>|void\b)([^\n]*)/g)) {
        if (DOM_PROMISE.test(m[1])) bad.push(`${f}: ${m[0].slice(0, 120)}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
