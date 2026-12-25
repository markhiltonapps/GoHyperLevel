import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft } from 'lucide-react';
import { useT } from '../i18n';
import { BASE, navigate, Tabs, useFocusLayer } from '../ui';
import { useLook } from '../theme/store';
import { AGENCY_GROUPS, groupTabs, searchTabs, SETTINGS_GROUPS, SETTINGS_KEYWORDS, splitSettingsTabs, type TabGroup } from './settings-nav';
import './settings-easy.css';

/**
 * The tab bars of Einstellungen and Agentur. Einfach-Modus: the essential sections (rules: ./settings-nav.ts) plus a
 * "Weitere Einstellungen" / "Weitere Bereiche" button – a small dialog with every other section, grouped, and a search over
 * all sections (labels and search words such as SMTP, IBAN, Webhook). ✕, Esc and a click beside it close it. Profi: the
 * plain tabs, exactly as before.
 */

type TabsProps = { tabs: [string, string][]; value: string; onChange: (v: string) => void };

export function SettingsTabs(props: TabsProps) {
  const t = useT('simple');
  const goals = useLook().prefs.goals;
  const slot = useSideTakeover();
  // wide screens with the full sidebar: Einstellungen swaps the app menu for its own grouped menu (all sections, a search,
  // "Einstellungen verlassen" back to the page before) – phones and the narrow rail keep the tabs
  if (slot) return createPortal(<SettingsMenu {...props} />, slot);
  const split = splitSettingsTabs(
    props.tabs.map(([k]) => k),
    { goals, current: props.value },
  );
  return <FoldedTabs {...props} split={split} groups={SETTINGS_GROUPS} keywords={SETTINGS_KEYWORDS} title={t('Weitere Einstellungen')} tour="settings-more" />;
}

/**
 * Agentur: one row of five groups (Über alle Projekte, Kunden, Tarife & Vorlagen, Marke & Anmeldung, Integrationen, API & KI,
 * Meldungen & System – ./settings-nav.ts AGENCY_GROUPS) and the open group's pages below. 21 tabs in two rows were too
 * many to scan (docs/navigation.md#agency). A group opens its first page; the open page's group is always the one shown,
 * so links and tours into any page keep working.
 */
export function AgencyTabs({ tabs, value, onChange }: TabsProps) {
  const GROUP = useGroupLabels();
  const label = Object.fromEntries(tabs) as Record<string, string>;
  const groups = groupTabs(
    tabs.map(([k]) => k),
    AGENCY_GROUPS,
  );
  const cur = groups.find((g) => g.tabs.includes(value)) ?? groups[0];
  if (!cur) return null;
  return (
    <div className="ag-tabs" data-tour="agency-groups">
      <div className="ag-groups">
        {groups.map((g) => (
          <button
            key={g.id}
            type="button"
            className={`ag-group${g.id === cur.id ? ' on' : ''}`}
            aria-pressed={g.id === cur.id}
            title={g.tabs.map((k) => label[k]).join(' · ')}
            onClick={() => g.id !== cur.id && onChange(g.tabs[0])}
            data-tour={`agency-group-${g.id}`}
          >
            {GROUP[g.id] ?? GROUP.other}
          </button>
        ))}
      </div>
      <Tabs tabs={tabs.filter(([k]) => cur.tabs.includes(k))} value={value} onChange={onChange} wrap />
    </div>
  );
}

function FoldedTabs({ tabs, value, onChange, split, groups, keywords, title, tour }: TabsProps & { split: { main: string[]; more: string[] }; groups: readonly TabGroup[]; keywords: Readonly<Record<string, string>>; title: string; tour: string }) {
  const [open, setOpen] = useState(false);
  if (!split.more.length) return <Tabs tabs={tabs} value={value} onChange={onChange} wrap />;
  return (
    <div className="set-tabs">
      <Tabs tabs={tabs.filter(([k]) => split.main.includes(k))} value={value} onChange={onChange} wrap />
      <div className="set-more">
        <button type="button" className="btn secondary small" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} data-tour={tour}>
          {title} <span className="muted">({split.more.length})</span>
        </button>
        {open && (
          <MoreTabs
            tabs={tabs}
            more={split.more}
            groups={groups}
            keywords={keywords}
            title={title}
            onPick={(k) => {
              setOpen(false);
              onChange(k);
            }}
            onClose={() => setOpen(false)}
          />
        )}
      </div>
    </div>
  );
}

/** The sidebar slot a page may fill (theme/Sidebar.tsx renders it on wide screens with the full menu), else null. */
export function useSideTakeover(): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const find = () => setSlot(document.getElementById('side-takeover'));
    find();
    window.addEventListener('pghl:side-takeover', find);
    return () => window.removeEventListener('pghl:side-takeover', find);
  }, []);
  return slot && slot.isConnected ? slot : null;
}

/** Remembers the last page outside Einstellungen, so "Einstellungen verlassen" goes back there (main.tsx calls it). */
export function rememberOutsideSettings(path: string) {
  if (!path.startsWith(`${BASE}/settings`)) {
    try {
      sessionStorage.setItem('pghl.beforeSettings', path);
    } catch {
      /* private mode */
    }
  }
}

function useGroupLabels(): Record<string, string> {
  const t = useT('simple');
  return {
    messages: t('Nachrichten & Kanäle'),
    money: t('Rechnungen & Zahlungen'),
    ai: t('KI'),
    service: t('Service'),
    data: t('Daten, Recht & Schnittstellen'),
    account: t('Konto & Team'),
    overview: t('Über alle Projekte'),
    clients: t('Kunden, Tarife & Vorlagen'),
    brand: t('Marke & Anmeldung'),
    connect: t('Integrationen, API & KI'),
    system: t('Meldungen, Protokoll & System'),
    other: t('Sonstiges'),
  };
}

function SettingsMenu({ tabs, value, onChange }: TabsProps) {
  const t = useT('simple');
  const GROUP = useGroupLabels();
  const [q, setQ] = useState('');
  const label = Object.fromEntries(tabs) as Record<string, string>;
  const keys = tabs.map(([k]) => k);
  const groups = groupTabs(keys, SETTINGS_GROUPS);
  // "Konto & Team" (company, my account, appearance) first, like a profile at the top
  groups.sort((a, b) => (a.id === 'account' ? -1 : b.id === 'account' ? 1 : 0));
  const hits = q.trim() ? searchTabs(q, tabs, SETTINGS_KEYWORDS) : null;
  const on = useRef<HTMLButtonElement>(null);
  // braces: newer browsers return a Promise from scrollIntoView, and an effect may only return a clean-up function
  useEffect(() => {
    on.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const exit = () => {
    let back = '';
    try {
      back = sessionStorage.getItem('pghl.beforeSettings') ?? '';
    } catch {
      /* private mode */
    }
    navigate(back || 'dashboard');
  };
  const item = (k: string) => (
    <button key={k} type="button" ref={k === value ? on : undefined} className={`set-side-item${k === value ? ' on' : ''}`} aria-current={k === value ? 'page' : undefined} onClick={() => onChange(k)} data-tour={`tab-${k}`}>
      {label[k]}
    </button>
  );
  return (
    <div className="set-side" data-tour="settings-menu">
      <button type="button" className="set-side-exit" onClick={exit} data-tour="settings-exit">
        <ArrowLeft size={16} /> {t('Einstellungen verlassen')}
      </button>
      <input className="set-side-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Einstellung suchen …')} aria-label={t('Einstellung suchen …')} />
      <nav aria-label={t('Einstellungen')}>
        {hits ? (
          hits.length ? hits.map(item) : <p className="set-side-none">{t('Nichts gefunden.')}</p>
        ) : (
          groups.map((g) => (
            <section key={g.id}>
              <h3>{GROUP[g.id] ?? g.id}</h3>
              {g.tabs.map(item)}
            </section>
          ))
        )}
      </nav>
    </div>
  );
}

function MoreTabs({ tabs, more, groups, keywords, title, onPick, onClose }: { tabs: [string, string][]; more: string[]; groups: readonly TabGroup[]; keywords: Readonly<Record<string, string>>; title: string; onPick: (k: string) => void; onClose: () => void }) {
  const t = useT('simple');
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useFocusLayer(box, onClose, { first: 'input' });
  const label = Object.fromEntries(tabs) as Record<string, string>;
  const GROUP = useGroupLabels();
  const hits = q.trim() ? searchTabs(q, tabs, keywords) : null;
  const item = (k: string) => (
    <li key={k}>
      <button type="button" onClick={() => onPick(k)} data-tour={`more-tab-${k}`}>
        {label[k]}
      </button>
    </li>
  );
  return (
    <>
      <div className="set-more-bg" onMouseDown={onClose} />
      <div ref={box} className="set-more-menu" role="dialog" aria-modal="true" aria-label={title}>
        <div className="set-more-head">
          <strong>{title}</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('Schließen')}>
            ✕
          </button>
        </div>
        <input className="set-more-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Suchen …')} aria-label={t('Suchen …')} />
        <div className="set-more-body">
          {hits ? (
            hits.length ? <ul>{hits.map(item)}</ul> : <p className="muted small">{t('Nichts gefunden.')}</p>
          ) : (
            groupTabs(more, groups).map((g) => (
              <section key={g.id}>
                <h3>{GROUP[g.id] ?? g.id}</h3>
                <ul>{g.tabs.map(item)}</ul>
              </section>
            ))
          )}
        </div>
      </div>
    </>
  );
}
