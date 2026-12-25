import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { dragFrom, saveNumber, savedNumber } from '../drag';
import { api } from '../api';
import { VersionTag, leftDemo } from '../demo';
import { Icon, type IconName } from '../icons';
import { Later, lazyPages } from '../lazy';
import { ChatBadge } from '../pages/collab-badge';
import { ProjectSwitcher, toggleFav, useFavs } from '../nav';
import { useT } from '../i18n';
import { LanguageMenu } from '../i18n/LanguageMenu';
import { peersByRoute, usePresence } from '../presence/store';
import type { Session } from '../session';
import { BASE, act, navigate, usePrivacy, useSearch } from '../ui';
import { useSizeClass } from '../ios/viewport';
import { luminance } from './color';
import { modeTokens } from './css';
import { PRODUCT_ICON } from './brand-icon';
import { DEPT_OF_ROUTE } from './depts';
import { resolveDark, setShowAll, toggleSidebar, useLook } from './store';
import { setPinned, useNavSplit } from '../areas/adaptive';
import { AREA_BADGE, AREA_DESC } from '../areas/info';
import { QuickMenuButton } from '../areas/QuickMenu';
import { FocusEnter } from '../focus/FocusEnter';
import '../areas/shell.css';

/**
 * The sidebar of the app shell: logo (wide logo or square mark, light/dark variants by the sidebar's own
 * tone), project switcher, menu with department colours, hidden entries ("Alle Bereiche anzeigen"), and the
 * narrow "rail" mode – icons only with tooltips, sub-menus as flyouts, Ctrl/⌘+B to switch, remembered per user.
 * Below 600 px (phones, a foldable folded, iPad Slide Over) the menu is a drawer behind the bottom bar's "Mehr"; from 600 px to
 * 1023 px (iPad portrait, Split View, a foldable unfolded) the rail stays on screen whatever the preference; from 1024 px the full
 * sidebar or the rail the person chose (web/src/ios/platform.ts, docs/ios-web-app.md).
 */

type NavItem = [string, IconName, string, string];
export type NavEntry = ['group', string] | NavItem;

/** Collapsed menu headings, per browser (`localStorage`). */
const CLOSED_KEY = 'pghl.nav.closed';
const FAV_KEY = '#favs';
const SUB_KEY = '#sub-account';

// Live-Zusammenarbeit: colleagues' avatars next to the entry they are on ("Team im Menü zeigen", presence/Presence.tsx),
// and for the keyboard a button right after the link that opens the same details.
const { NavDots, NavPeopleKey } = lazyPages(() => import('../presence/Presence'), 'NavDots', 'NavPeopleKey');
// Einfach-Modus: everything that is not in the menu, searchable, with "Anheften" – a chunk of its own (web/src/areas/MorePanel.tsx).
const { MorePanel } = lazyPages(() => import('../areas/MorePanel'), 'MorePanel');

const WIDE = '(min-width: 600px)';
function useWide() {
  const [wide, setWide] = useState(() => (typeof matchMedia === 'function' ? matchMedia(WIDE).matches : true));
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(WIDE);
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

/** A menu link (the shared Link has no data-dept / aria-label). */
function NavLink({ to, className, tour, dept, label, children, ...events }: { to: string; className?: string; tour?: string; dept?: string; label?: string; children: React.ReactNode } & React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  const href = `${BASE}/${to}`;
  return (
    <a
      {...events}
      href={href}
      className={className}
      data-tour={tour}
      data-dept={dept}
      aria-label={label}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.button !== 0) return;
        e.preventDefault();
        navigate(href);
      }}
    >
      {children}
    </a>
  );
}

interface Tip {
  label: string;
  /** one line on what the page is for (areas/info.ts AREA_DESC) */
  sub?: string;
  x: number;
  y: number;
}
const anchor = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.right + 10, y: r.top + r.height / 2 };
};

export function Sidebar({ session, cur, route, open, entries, childrenOf, preload, moreSignal = 0, onFullMenu }: { session: Session; cur: string; route: string[]; open: boolean; entries: NavEntry[]; childrenOf: Record<string, ComponentType<{ cur: string[] }>>; preload: (route: string) => void; moreSignal?: number; onFullMenu?: () => void }) {
  // `entries` arrive translated (main.tsx → translateNav); the sidebar's own words come from the shell catalog too.
  const t = useT('shell');
  const ts = useT('simple');
  const look = useLook();
  const wide = useWide();
  // Tablet widths always get the rail: the full menu would take a third of an iPad in portrait.
  const medium = useSizeClass() === 'medium';
  const rail = (look.prefs.sidebar === 'rail' || medium) && wide;
  const [tip, setTip] = useState<Tip | null>(null);
  const tipTimer = useRef<number | undefined>(undefined);
  const [fly, setFly] = useState<{ route: string; label: string; x: number; y: number } | null>(null);
  const presence = usePresence();
  const around = presence.live && presence.prefs.menu ? peersByRoute(presence.peers) : null;
  const dots = (r: string, label: string) => {
    const peers = around?.get(r);
    return peers ? (
      <Later>
        <NavDots peers={peers} label={label} rail={rail} />
      </Later>
    ) : null;
  };
  const dotsKey = (r: string, label: string) => {
    const peers = around?.get(r);
    return peers ? (
      <Later>
        <NavPeopleKey peers={peers} label={label} rail={rail} />
      </Later>
    ) : null;
  };

  // Ctrl/⌘+B: narrow ↔ wide (not inside rich-text fields, where it means "bold").
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'b' || !wide) return;
      const t = e.target as HTMLElement | null;
      if (t?.isContentEditable || t?.closest?.('[contenteditable="true"]')) return;
      e.preventDefault();
      void toggleSidebar();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [wide]);
  useEffect(() => (setTip(null), setFly(null)), [rail, cur]);
  useEffect(() => () => window.clearTimeout(tipTimer.current), []);

  // The full menu's width: drag its right edge (or arrow keys on the handle); double-click returns to the theme's width.
  const asideRef = useRef<HTMLElement>(null);
  const [sideW, setSideW] = useState(() => savedNumber('pghl.side.w'));
  const [edge, setEdge] = useState(0);
  useEffect(() => {
    const r = document.documentElement;
    if (sideW) r.style.setProperty('--side-w', `${sideW}px`);
    else r.style.removeProperty('--side-w');
    r.toggleAttribute('data-side-w', !!sideW);
  }, [sideW]);
  useEffect(() => {
    const a = asideRef.current;
    if (!a || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setEdge(a.getBoundingClientRect().right));
    ro.observe(a);
    return () => ro.disconnect();
  }, []);
  const clampSide = (w: number) => Math.round(Math.min(Math.max(180, w), Math.min(520, window.innerWidth / 2)));
  const resizeSide = (e: ReactPointerEvent) => {
    const start = asideRef.current?.getBoundingClientRect().width ?? 232;
    let w = start;
    dragFrom(e, (dx) => setSideW((w = clampSide(start + dx))), () => saveNumber('pghl.side.w', w));
  };
  const keySide = (e: ReactKeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const w = clampSide((asideRef.current?.getBoundingClientRect().width ?? 232) + (e.key === 'ArrowRight' ? 16 : -16));
    setSideW(w);
    saveNumber('pghl.side.w', w);
  };

  // Logo variants follow the sidebar's own colour: dark sidebars take the "for dark" logo when there is one.
  const sideDark = luminance(modeTokens(look.prefs.theme, resolveDark(look.prefs.mode)).side) < 0.4;
  const b = session.branding;
  const wideLogo = (sideDark ? b.logo_dark_url : '') || b.logo_url;
  const mark = (sideDark ? b.mark_dark_url : '') || b.mark_url;
  const showName = b.show_name !== 'no' || (!wideLogo && !mark);
  // No own logo: the NeatoOS icon, never an initial (theme/brand-icon.ts).
  const fallback = <img className="brand-mark" src={PRODUCT_ICON} alt="" />;

  // Menu: entries the person may use, minus the hidden ones (unless "show all"), headings only above a visible entry.
  const hidden = look.prefs.hidden;
  const isShown = (r: string) => look.showAll || !hidden.includes(r) || r === cur;
  // Einfach-Modus (goals chosen): only the core and pinned entries in the list – the rest under "Mehr", Einstellungen pinned at
  // the bottom (web/src/areas/adaptive.ts). The list only changes when the person pins or unpins; an open page from "Mehr" shows
  // in a fixed slot above the "Mehr" button (`here`) with a pin, so nothing in the list jumps.
  const split = useNavSplit(entries.filter((n) => n[0] !== 'group' && isShown(n[0])).map((n) => n[0]), cur);
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [cur]);
  const [privacy, setPrivacy] = usePrivacy();
  const privacyLabel = privacy ? t('Kundendaten wieder zeigen') : t('Kundendaten verbergen (Bildschirm teilen)');
  // tell a page that wants to take the menu over that the slot appeared or went away (rail toggled, window narrowed)
  const takeoverRef = useRef<HTMLDivElement>(null);
  const hasTakeover = !rail && wide;
  useEffect(() => {
    window.dispatchEvent(new Event('pghl:side-takeover'));
  }, [hasTakeover]);
  // "Mehr" in the phone tab bar: the searchable list straight away (short menu), the full menu otherwise
  useEffect(() => {
    if (!moreSignal) return;
    if (split.simple) setMore(true);
    else onFullMenu?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moreSignal]);
  const hereItem = split.here ? (entries.find((n) => n[0] === split.here) as NavItem | undefined) : undefined;
  // Favoriten (☆ in Ctrl+K): pages the person pinned, at the top – only those they may still open
  const rootOf = (path: string) => path.split(/[/?]/)[0];
  const here = route.join('/');
  // a pinned smart list (`contacts?list=…`) is the open page only while that list is open
  const hereFull = `${here}${useSearch()}`;
  const isHere = (path: string) => (path.includes('?') ? hereFull === path : here === path);
  const favs = useFavs().filter((f) => {
    const r = rootOf(f.path);
    return r === 'agency' ? session.user.role === 'admin' : entries.some((n) => n[0] === r);
  });
  const favPaths = new Set(favs.map((f) => f.path));
  const inMenu = (r: string) => !split.simple || (split.core.includes(r) && r !== 'settings');
  const shown = entries.filter((n) => (n[0] === 'group' ? !split.simple : isShown(n[0]) && inMenu(n[0])));
  const items = shown.filter((n, i) => n[0] !== 'group' || (shown[i + 1] && shown[i + 1][0] !== 'group'));
  const moreCount = split.more.filter((r) => r !== 'settings').length;
  const hiddenCount = entries.filter((n) => n[0] !== 'group' && hidden.includes(n[0]) && n[0] !== cur).length;
  // Collapsible headings (Favoriten, Sub-Account, Service, Marketing, …): closed ones are remembered in this browser. The page
  // that is open stays visible under a closed heading, so the menu always shows where you are. Not in the narrow rail.
  const [closed, setClosed] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(CLOSED_KEY) || '[]');
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const isClosed = (key: string) => !rail && closed.includes(key);
  const flip = (key: string) =>
    setClosed((c) => {
      const next = c.includes(key) ? c.filter((x) => x !== key) : [...c, key];
      try {
        localStorage.setItem(CLOSED_KEY, JSON.stringify(next));
      } catch {
        /* private mode: only for this visit */
      }
      return next;
    });
  // The heading above each entry (the admin's "Sub-Account" heading covers the entries before the first group).
  const groupOf: string[] = [];
  {
    let g = session.user.role === 'admin' ? SUB_KEY : '';
    for (const n of items) {
      if (n[0] === 'group') g = n[1] || '';
      groupOf.push(g);
    }
  }
  const heading = (key: string, label: string, extra?: { dept?: string }) =>
    rail ? (
      <div className="group" data-dept={extra?.dept}>
        {label}
      </div>
    ) : (
      <button type="button" className="group group-toggle" data-dept={extra?.dept} aria-expanded={!isClosed(key)} onClick={() => flip(key)} title={isClosed(key) ? t('Aufklappen') : t('Zuklappen')}>
        <span className="group-label">{label}</span>
        <span className="group-chev" aria-hidden="true" />
      </button>
    );
  const deptOfGroup = (i: number) => {
    const next = items.slice(i + 1).find((n) => n[0] !== 'group');
    return next ? DEPT_OF_ROUTE[next[0]] : undefined;
  };

  // Hover hint: the rail shows the name and what the page is for at once; the full menu shows the one-line description after
  // a short pause, so moving the mouse down the menu doesn't flash a tooltip on every entry (docs/navigation.md#menu).
  const hideTip = () => (window.clearTimeout(tipTimer.current), setTip(null));
  const tipFor = (label: string, route?: string) => {
    const desc = route && AREA_DESC[route] ? ts(AREA_DESC[route]) : undefined;
    const show = (el: Element, now: boolean) => {
      window.clearTimeout(tipTimer.current);
      if (rail) return setTip({ label, sub: desc, ...anchor(el) });
      if (!desc) return;
      if (now) return setTip({ label: desc, ...anchor(el) });
      tipTimer.current = window.setTimeout(() => el.isConnected && setTip({ label: desc, ...anchor(el) }), 450);
    };
    return {
      onPointerEnter: (e: React.PointerEvent) => e.pointerType !== 'touch' && show(e.currentTarget, false),
      onPointerLeave: hideTip,
      onFocus: (e: React.FocusEvent) => e.currentTarget.matches(':focus-visible') && show(e.currentTarget, true),
      onBlur: hideTip,
    };
  };
  // Items with a sub-menu open it as a flyout in the rail instead of a tooltip.
  const flyFor = (r: string, label: string) => ({
    onPointerEnter: (e: React.PointerEvent) => rail && setFly({ route: r, label, ...anchor(e.currentTarget) }),
    onFocus: (e: React.FocusEvent) => rail && setFly({ route: r, label, ...anchor(e.currentTarget) }),
  });
  const logout = async () => {
    await act(() => api.post('/api/auth/logout'));
    leftDemo();
    location.href = BASE;
  };
  const toggleLabel = rail ? t('Seitenleiste erweitern (Strg B)') : t('Seitenleiste verkleinern (Strg B)');
  const initial = (session.user.name || '?').slice(0, 1).toUpperCase();
  // your picture (Settings → My account → Profile) over the initial; a click opens the profile
  const face = [initial, session.user.avatar_url && <img key="i" className="av-img" src={session.user.avatar_url} alt="" />];
  const meTip = t('Profilbild und Name ändern');

  return (
    // On phones the open menu is a drawer over the page: a dialog that keeps the keyboard until it closes (main.tsx).
    <aside ref={asideRef} id="side-nav" className={`side${open ? ' open' : ''}`} role={open ? 'dialog' : undefined} aria-modal={open || undefined} aria-label={open ? t('Menü') : undefined} data-tour="sidebar" onScroll={() => (setTip(null), setFly(null))}>
      <div className="brand" data-tour="brand">
        {rail ? (
          mark || wideLogo ? (
            <img className={mark ? 'brand-mark' : 'brand-wide'} src={mark || wideLogo} alt={b.name} />
          ) : (
            fallback
          )
        ) : (
          <>
            {wideLogo ? <img className="brand-wide" src={wideLogo} alt={showName ? '' : b.name} /> : mark ? <img className="brand-mark" src={mark} alt="" /> : fallback}
            {showName && <span className="brand-name" title={b.name}>{b.name}</span>}
            <QuickMenuButton />
          </>
        )}
        {wide && !medium && !look.locks.sidebar && (
          <button className="side-toggle" onClick={() => void toggleSidebar()} aria-label={toggleLabel} data-tour="sidebar-toggle" {...tipFor(toggleLabel)}>
            <Icon name={rail ? 'panelOpen' : 'panelClose'} size={18} />
          </button>
        )}
      </div>
      <Later>
        <FocusEnter />
      </Later>
      <ProjectSwitcher />
      {/* a page can take the menu over (Einstellungen: its own grouped menu, areas/SettingsTabs.tsx); empty = the normal menu */}
      {!rail && wide && <div className="side-takeover" id="side-takeover" ref={takeoverRef} />}
      <nav>
        {favs.length > 0 && (
          <div className="nav-favs" data-tour="nav-favs">
            {heading(FAV_KEY, t('Favoriten'))}
            {favs.filter((f) => !isClosed(FAV_KEY) || isHere(f.path)).map((f) => (
              <span key={`fav-${f.path}`} className="nav-item nav-fav">
                <NavLink to={f.path} className={isHere(f.path) ? 'on' : ''} dept={DEPT_OF_ROUTE[rootOf(f.path)]} label={rail ? f.label : undefined} {...tipFor(f.label)}>
                  <Icon name={f.icon} size={18} />
                  <span className="nav-label">{f.label}</span>
                </NavLink>
                {!rail && (
                  <button type="button" className="side-iconbtn nav-fav-x" onClick={() => toggleFav(session.user.id, f)} aria-label={t('{name} aus den Favoriten nehmen', { name: f.label })} title={t('Aus den Favoriten nehmen')}>
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
        {session.user.role === 'admin' && (
          <>
            <span className="nav-item">
              <NavLink to="agency" className={cur === 'agency' ? 'on' : ''} tour="nav-agency" dept="agency" label={rail ? t('Agentur') : undefined} {...tipFor(t('Agentur'))}>
                <Icon name="agency" size={18} />
                <span className="nav-label">{t('Agentur')}</span>
                {dots('agency', t('Agentur'))}
              </NavLink>
              {dotsKey('agency', t('Agentur'))}
            </span>
            {heading(SUB_KEY, t('Sub-Account'))}
          </>
        )}
        {items.map((n, i) => {
          if (n[0] === 'group') {
            if (!n[1]) return <div key={`g${i}`} className="group" />;
            return (
              <span key={`g${i}`} className="group-wrap">
                {heading(n[1], n[1], { dept: deptOfGroup(i) })}
              </span>
            );
          }
          const [r, icon, label] = n as NavItem;
          if (isClosed(groupOf[i]) && r !== cur) return null;
          const Children = childrenOf[r];
          const isHidden = hidden.includes(r);
          return (
            <span
              key={r}
              className={`nav-item${isHidden ? ' nav-hidden' : ''}`}
              onPointerEnter={() => preload(r)}
              onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFly(null)}
              onPointerLeave={() => setFly(null)}
            >
              <span className="nav-row">
                <NavLink to={r} className={cur === r ? 'on' : ''} tour={`nav-${r}`} dept={DEPT_OF_ROUTE[r]} label={rail ? label : undefined} {...(Children && rail ? flyFor(r, label) : tipFor(label, r))}>
                  <Icon name={icon} size={18} />
                  <span className="nav-label">{label}</span>
                  {AREA_BADGE[r] && !rail && <small className="nav-beta">{t(AREA_BADGE[r])}</small>}
                  {r === 'team-chat' && <ChatBadge />}
                  {dots(r, label)}
                </NavLink>
                {/* ☆ on hover: pin the area to "Favoriten" at the top of the menu (also possible in Ctrl+K) */}
                {!rail && (
                  <button
                    type="button"
                    className={`side-iconbtn nav-star${favPaths.has(r) ? ' is-fav' : ''}`}
                    onClick={() => toggleFav(session.user.id, { path: r, label, icon })}
                    aria-pressed={favPaths.has(r)}
                    aria-label={favPaths.has(r) ? t('{name} aus den Favoriten nehmen', { name: label }) : t('{name} zu den Favoriten', { name: label })}
                    title={favPaths.has(r) ? t('Aus den Favoriten nehmen') : t('Oben in den Favoriten anheften')}
                  >
                    <Icon name="star" size={14} />
                  </button>
                )}
              </span>
              {dotsKey(r, label)}
              {Children && !rail && <Later>{<Children cur={route} />}</Later>}
              {Children && rail && fly?.route === r && (
                <div className="rail-flyout" style={{ left: fly.x - 14, top: fly.y }}>
                  <div className="rail-flyout-box">
                    <div className="rail-flyout-title">{label}</div>
                    <Later>
                      <Children cur={route} />
                    </Later>
                  </div>
                </div>
              )}
            </span>
          );
        })}
      </nav>
      {split.simple && (
        <div className="side-more side-simple" data-tour="nav-more-box">
          {hereItem && (
            <span className="nav-item side-here">
              <NavLink to={hereItem[0]} className="side-showall on" dept={DEPT_OF_ROUTE[hereItem[0]]} label={rail ? hereItem[2] : undefined} {...tipFor(hereItem[2])}>
                <Icon name={hereItem[1]} size={16} />
                {!rail && <span className="nav-label">{hereItem[2]}</span>}
              </NavLink>
              {!rail && (
                <button type="button" className="side-iconbtn side-herepin" onClick={() => void setPinned(hereItem[0], true, look.prefs)} aria-label={t('{name} ins Menü heften', { name: hereItem[2] })} title={t('Ins Menü heften')}>
                  <Icon name="pin" size={15} />
                </button>
              )}
            </span>
          )}
          <button className={`side-showall side-morebtn${more || hereItem ? ' on' : ''}`} onClick={() => setMore(!more)} aria-expanded={more} aria-haspopup="dialog" data-tour="nav-more" aria-label={t('Mehr: alle Bereiche ({n})', { n: moreCount })} {...tipFor(t('Mehr: alle Bereiche ({n})', { n: moreCount }))}>
            <Icon name="grid" size={16} />
            {!rail && (
              <span>
                {t('Mehr')} <small className="side-morecount">{moreCount}</small>
              </span>
            )}
          </button>
          {entries.some((n) => n[0] === 'settings') && (
            <NavLink to="settings" className={`side-showall side-settings${cur === 'settings' ? ' on' : ''}`} tour="nav-settings" label={rail ? t('Einstellungen') : undefined} {...tipFor(t('Einstellungen'))}>
              <Icon name="settings" size={16} />
              {!rail && <span>{t('Einstellungen')}</span>}
            </NavLink>
          )}
          {more && (
            <Later>
              <MorePanel entries={entries} core={split.core} more={split.more} promoted={split.promoted} hiddenCount={hiddenCount} onClose={() => setMore(false)} onFullMenu={onFullMenu} />
            </Later>
          )}
        </div>
      )}
      {!split.simple && (hiddenCount > 0 || look.showAll) ? (
        <div className="side-more">
          <button
            className="side-showall"
            onClick={() => setShowAll(!look.showAll)}
            aria-label={look.showAll ? t('Ausgeblendete Bereiche wieder verbergen') : t('Alle Bereiche anzeigen')}
            data-tour="nav-show-all"
            {...tipFor(look.showAll ? t('Ausgeblendete verbergen') : t('Alle Bereiche anzeigen ({n} ausgeblendet)', { n: hiddenCount }))}
          >
            <Icon name={look.showAll ? 'eyeOff' : 'opened'} size={16} />
            {!rail && <span>{look.showAll ? t('Ausgeblendete verbergen') : t('Alle Bereiche anzeigen ({n})', { n: hiddenCount })}</span>}
          </button>
        </div>
      ) : null}
      <div className="foot" data-tour="account">
        {rail ? (
          <>
            <button type="button" className="side-avatar" onClick={() => navigate('settings/account')} aria-label={meTip} {...tipFor(meTip)}>
              {face}
            </button>
            <button className="side-iconbtn" onClick={() => navigate('settings/appearance')} aria-label={t('Darstellung')} {...tipFor(t('Darstellung'))}>
              <Icon name="palette" size={17} />
            </button>
            <LanguageMenu tip={tipFor} />
            <button className={`side-iconbtn${privacy ? ' on' : ''}`} onClick={() => setPrivacy(!privacy)} aria-pressed={privacy} aria-label={privacyLabel} {...tipFor(privacyLabel)}>
              <Icon name={privacy ? 'eyeOff' : 'eye'} size={17} />
            </button>
            <button className="side-iconbtn" onClick={() => void logout()} aria-label={t('Abmelden')} {...tipFor(t('Abmelden'))}>
              <Icon name="logout" size={17} />
            </button>
          </>
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button type="button" className="side-foot-me" onClick={() => navigate('settings/account')} title={meTip} data-tour="profile">
                <span className="side-avatar small" aria-hidden="true">
                  {face}
                </span>
                <span className="side-foot-name">{session.user.name}</span>
              </button>
              <LanguageMenu />
              <button className={`side-iconbtn${privacy ? ' on' : ''}`} onClick={() => setPrivacy(!privacy)} aria-pressed={privacy} aria-label={privacyLabel} title={privacyLabel} data-tour="privacy-toggle">
                <Icon name={privacy ? 'eyeOff' : 'eye'} size={17} />
              </button>
              <button className="side-iconbtn" onClick={() => navigate('settings/appearance')} aria-label={t('Darstellung anpassen')} title={t('Darstellung anpassen')} data-tour="nav-appearance">
                <Icon name="palette" size={17} />
              </button>
            </div>
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                void logout();
              }}
            >
              {t('Abmelden')}
            </a>
            <br />
            <VersionTag />
          </>
        )}
      </div>
      {tip && !fly && (
        <div className="rail-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
          {tip.label}
          {tip.sub && <span className="rail-tip-sub">{tip.sub}</span>}
        </div>
      )}
      {wide && !rail && !open && edge > 0 &&
        createPortal(
          <div
            className="side-resize"
            style={{ left: edge - 4 }}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('Menübreite ändern')}
            title={t('Ziehen ändert die Breite, Doppelklick setzt sie zurück')}
            tabIndex={0}
            onPointerDown={resizeSide}
            onKeyDown={keySide}
            onDoubleClick={() => (setSideW(0), saveNumber('pghl.side.w', 0))}
          />,
          document.body,
        )}
    </aside>
  );
}
