import { Component, lazy, Suspense, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { tr, useT } from './i18n';
import { buildId } from './feedback/diagnostics';

/**
 * Route-level code splitting. Pages (and the heavier parts of the app shell) load as their own chunks:
 *
 *   const { Contacts, ContactDetail } = lazyPages(() => import('./pages/Contacts'), 'Contacts', 'ContactDetail');
 *
 * Each returned component renders like the original (same props) inside a <Suspense>, and has
 * `preload()` – used on hover/idle so the next page is usually there before the click. A chunk that
 * fails to load after a deploy (the old file is gone) reloads the page once to get the new build.
 */

const RELOAD_KEY = 'pghl.chunk-reload';

/** Reload once per 30 s at most: a missing chunk usually means a new version was deployed. */
export function reloadForNewBuild(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    /* storage blocked: reload anyway */
  }
  location.reload();
  return true;
}

if (typeof window !== 'undefined') {
  // Vite's own preload helper reports failed CSS/JS dependencies of a dynamic import here.
  window.addEventListener('vite:preloadError', (e) => {
    if (reloadForNewBuild()) e.preventDefault();
  });
}

/** Styles only pages use (styles-pages.css): loaded once, after the first screen; every lazy page waits for them. */
let pageStyles: Promise<unknown> | undefined;
export const loadPageStyles = () =>
  // @ts-expect-error – a stylesheet has no type declaration; Vite turns this into "load the CSS and wait for it"
  (pageStyles ??= import('./styles-pages.css').catch((e) => {
  pageStyles = undefined;
  throw e;
}));

type Preloadable = { preload: () => Promise<unknown> };
export type LazyPage<C> = C & Preloadable;

export function lazyPages<M extends Record<string, any>, K extends keyof M & string>(loader: () => Promise<M>, ...names: K[]): { [P in K]: LazyPage<M[P]> } {
  let pending: Promise<M> | undefined;
  const load = () =>
    (pending ??= Promise.all([loader(), loadPageStyles()]).then(([m]) => m).catch((e) => {
      pending = undefined;
      reloadForNewBuild();
      throw e;
    }));
  const out = {} as Record<string, unknown>;
  for (const name of names) {
    const C = lazy(() => load().then((m) => ({ default: m[name] as ComponentType<any> })));
    out[name] = Object.assign(C, { preload: load });
  }
  return out as { [P in K]: LazyPage<M[P]> };
}

/** Starts loading a lazy component's chunk (no-op for ordinary components). */
export function preload(...components: unknown[]) {
  for (const c of components) void (c as Partial<Preloadable>)?.preload?.().catch(() => undefined);
}

/**
 * Calls fn once the page has had `delay` ms to load its own data and the browser is idle (or after `timeout`
 * more ms). Background downloads started earlier would share the – possibly slow – connection with the
 * requests the visible page is waiting for. Skipped on save-data / 2G unless `always`. Returns a cancel function.
 */
export function whenIdle(fn: () => void, { delay = 0, timeout = 2000, always = false }: { delay?: number; timeout?: number; always?: boolean } = {}) {
  const conn = (navigator as any).connection;
  if (!always && (conn?.saveData || /(^|-)2g$/.test(conn?.effectiveType ?? ''))) return () => undefined;
  const w = window as any;
  let cancel = () => undefined as void;
  const timer = window.setTimeout(() => {
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(fn, { timeout });
      cancel = () => w.cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(fn, Math.min(timeout, 1200));
      cancel = () => clearTimeout(id);
    }
  }, delay);
  return () => {
    clearTimeout(timer);
    cancel();
  };
}

/** Placeholder while a page's chunk loads – the tour engine waits while it is on screen. */
export function PageSkeleton() {
  const t = useT('core');
  return (
    <div className="page-skeleton" data-suspense="page" aria-busy="true" aria-label={t('Lädt')}>
      <div className="sk sk-title" />
      <div className="sk-row">
        <div className="sk sk-card" />
        <div className="sk sk-card" />
        <div className="sk sk-card" />
      </div>
      <div className="sk sk-block" />
    </div>
  );
}

/** A chunk that could not be loaded (offline, or replaced by a deploy within the reload guard). */
class ChunkBoundary extends Component<{ children: ReactNode; quiet?: boolean }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.quiet) return null;
    const t = tr('core');
    return (
      <div className="empty" role="alert">
        <p>{t('Dieser Bereich konnte nicht geladen werden – vielleicht gibt es gerade eine neue Version.')}</p>
        <button className="btn" onClick={() => location.reload()}>
          {t('Neu laden')}
        </button>
      </div>
    );
  }
}

/** A page boundary: skeleton while loading, a reload hint if the chunk fails. */
export function PageSuspense({ children }: { children: ReactNode }) {
  return (
    <ChunkBoundary>
      <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
    </ChunkBoundary>
  );
}

/** Shell parts (buttons, panels) that may appear a moment later: no placeholder, nothing on failure. */
export function Later({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  return (
    <ChunkBoundary quiet>
      <Suspense fallback={fallback}>{children}</Suspense>
    </ChunkBoundary>
  );
}

/** Non-critical shell parts (help, agent, feedback, phone): mounted – and downloaded – a moment after the page, when idle. */
export function Deferred({ children, delay = 2500 }: { children: ReactNode; delay?: number }) {
  const [ready, setReady] = useState(false);
  useEffect(() => whenIdle(() => setReady(true), { delay, always: true }), []);
  return ready ? <Later>{children}</Later> : null;
}

/** How often an open tab asks whether a new version was deployed (and when it is looked at again, at most once a minute). */
export const UPDATE_CHECK_MS = 5 * 60_000;
/** The build a start page names: the hash of its main script (`/assets/index-<hash>.js`). */
export const buildOf = (html: string) => html.match(/\/assets\/index-([\w-]+)\.js/)?.[1] ?? null;
/** No prompt in a video call or on its join page: reloading would drop the call (it shows once you are out). */
const inCall = () => /\/(team-chat\/meet|join)\//.test(location.pathname);

/**
 * "A new version is available – Reload" (docs/app.md#new-version): an open tab notices a deploy. It reads the start page
 * now and then (every 5 minutes, and when you come back to the tab; the server answers "unchanged" cheaply) and compares
 * the build it names with the one running. "Later" hides the note until the next deploy.
 */
export function UpdatePrompt() {
  const t = useT('core');
  const [fresh, setFresh] = useState<string | null>(null);
  const [later, setLater] = useState<string | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    const mine = buildId();
    if (mine === 'dev') return;
    let last = 0;
    const check = async () => {
      if (Date.now() - last < 60_000 || !navigator.onLine) return;
      last = Date.now();
      try {
        const r = await fetch('/index.html', { cache: 'no-cache', credentials: 'same-origin' });
        const v = r.ok ? buildOf(await r.text()) : null;
        if (v && v !== mine) setFresh(v);
      } catch {
        /* offline or the server is restarting for the deploy: the next check tries again */
      }
    };
    const look = () => {
      if (document.visibilityState === 'visible') void check();
      setTick((n) => n + 1);
    };
    const iv = window.setInterval(() => void check(), UPDATE_CHECK_MS);
    document.addEventListener('visibilitychange', look);
    window.addEventListener('focus', look);
    window.addEventListener('online', look);
    // leaving a call (the address changes without a reload) shows a waiting note
    window.addEventListener('popstate', look);
    window.addEventListener('pghl:nav', look);
    return () => {
      window.clearInterval(iv);
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('focus', look);
      window.removeEventListener('online', look);
      window.removeEventListener('popstate', look);
      window.removeEventListener('pghl:nav', look);
    };
  }, []);
  if (!fresh || later === fresh || inCall()) return null;
  return (
    <div className="update-prompt" role="status" aria-live="polite">
      <div className="update-prompt-text">
        <b>{t('Eine neue Version ist verfügbar')}</b>
        <span>{t('Lade neu, um die neuesten Verbesserungen zu bekommen.')}</span>
      </div>
      <button type="button" className="btn ghost small" onClick={() => setLater(fresh)}>
        {t('Später')}
      </button>
      <button type="button" className="btn small" onClick={() => location.reload()}>
        {t('Neu laden')}
      </button>
    </div>
  );
}
