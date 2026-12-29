import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

/** The compact display of web/public/theme-boot.js: <html> zoomed to 80 % on computers, positions given back in page pixels. */
const src = readFileSync('web/public/theme-boot.js', 'utf8');

class FakeRect {
  constructor(public x: number, public y: number, public width: number, public height: number) {}
  get left() { return this.x; }
  get top() { return this.y; }
}

function boot(opts: { desktop: boolean; pref?: string }) {
  const style: Record<string, string> = {};
  const attrs: Record<string, string> = {};
  const store: Record<string, string> = opts.pref ? { 'pghl.ui-scale': opts.pref } : {};
  class Element { getBoundingClientRect() { return new FakeRect(80, 40, 160, 16); } getClientRects() { return [new FakeRect(80, 40, 160, 16)]; } }
  Object.defineProperty(Element.prototype, 'clientWidth', { get() { return 1216; }, configurable: true });
  const root = Object.assign(new Element(), { style: { setProperty: (k: string, v: string) => (style[k] = v) } as Record<string, any>, setAttribute: (k: string, v: string) => (attrs[k] = v), getAttribute: (k: string) => attrs[k] });
  class MouseEvent {}
  Object.defineProperty(MouseEvent.prototype, 'clientX', { get() { return 400; }, configurable: true });
  class Document { elementFromPoint(x: number, y: number) { return [x, y]; } }
  const win: Record<string, any> = {
    matchMedia: () => ({ matches: opts.desktop, addEventListener: () => undefined }),
    addEventListener: () => undefined,
    dispatchEvent: () => undefined,
  };
  Object.defineProperty(win, 'innerWidth', { get: () => 1216, configurable: true });
  const document = Object.assign(new Document(), { documentElement: root, head: { appendChild: () => undefined }, createElement: () => ({}), querySelector: () => null });
  runInNewContext(src, { document, window: win, localStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => (store[k] = v), removeItem: (k: string) => delete store[k] }, matchMedia: win.matchMedia, Element, MouseEvent, Document, DOMRect: FakeRect, Event: class {} });
  return { root, style, attrs, win, store, Element, MouseEvent, document };
}

describe('compact display on computers', () => {
  it('zooms <html> to 80 % on a computer and gives positions back in page pixels', () => {
    const b = boot({ desktop: true });
    expect(b.root.style.zoom).toBe('0.8');
    expect(b.style['--uiz']).toBe('0.8');
    expect(b.attrs['data-ui-scale']).toBe('compact');
    const r = new b.Element().getBoundingClientRect();
    expect([r.x, r.y, r.width, r.height]).toEqual([100, 50, 200, 20]);
    expect((new b.MouseEvent() as any).clientX).toBe(500);
    expect(b.win.innerWidth).toBe(1520);
    expect(b.document.elementFromPoint(100, 50)).toEqual([80, 40]);
    // the window size via the root element, other elements keep their own
    expect((b.root as any).clientWidth).toBe(1520);
    expect((new b.Element() as any).clientWidth).toBe(1216);
  });

  it('stays at 100 % on phones and tablets, and when switched to normal', () => {
    for (const b of [boot({ desktop: false }), boot({ desktop: true, pref: 'normal' })]) {
      expect(b.root.style.zoom).toBe('');
      expect(b.attrs['data-ui-scale']).toBe('normal');
      const r = new b.Element().getBoundingClientRect();
      expect([r.x, r.width]).toEqual([80, 160]);
      expect(b.win.innerWidth).toBe(1216);
    }
  });

  it('switches at once from the settings, saved per browser', () => {
    const b = boot({ desktop: true });
    b.win.pghlUiScale.set('normal');
    expect(b.store['pghl.ui-scale']).toBe('normal');
    expect(b.root.style.zoom).toBe('');
    b.win.pghlUiScale.set('compact');
    expect(b.store['pghl.ui-scale']).toBeUndefined();
    expect(b.win.pghlUiScale.zoom()).toBe(0.8);
  });

  it('the build divides viewport lengths by the zoom, so full-height areas still reach the bottom', () => {
    const cfg = readFileSync('vite.config.ts', 'utf8');
    expect(cfg).toContain("calc($1$2 / var(--uiz, 1))");
    const css = readFileSync('web/src/styles.css', 'utf8');
    expect(css).toMatch(/\d+d?vh/); // the source keeps plain units; the transform happens in the build
  });

  it('inline styles in the app code divide viewport lengths by the zoom themselves (the build fix covers CSS files only)', () => {
    // The phone panel once used calc(100dvh - …) inline and stopped at 80 % of the window height, cutting off its Call button.
    const files = (function walk(dir: string): string[] {
      return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
    })('web/src');
    const bad: string[] = [];
    for (const f of files)
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        if (/calc\([^)`'"]*\d+(d|s|l)?v(h|w)\b(?![^)]*--uiz)/.test(line)) bad.push(`${f}:${i + 1}`);
      });
    expect(bad).toEqual([]);
  });
});
