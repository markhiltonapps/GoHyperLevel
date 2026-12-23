import { useMemo, useState } from 'react';
import { Icon } from '../icons';
import { ago, api } from '../api';
import { useT } from '../i18n';
import { ActionMenu, Badge, Empty, Modal, PageHead, Select, Spinner, act, confirmDialog, navigate, toast, useLoad } from '../ui';
import { CreateAgentModal } from './AgentCreate';
export { AgentBuilder } from './AgentBuilder';
import './agents.css';

/**
 * The menu page "KI-Agenten" (next to Funnels & Websites), laid out like Votel.ai's agent list: every website chat and voice
 * agent of the sub-account as a card – folders, search, sort, grid or list, all on/off – and "KI-Agent erstellen", which starts
 * from a website, a use case or from scratch (AgentCreate.tsx). A card opens the agent builder (AgentBuilder.tsx).
 * Server: server/modules/chat-agents.ts. Docs: docs/livechat-voice.md#several-ai-agents.
 */

interface Agent {
  id: string;
  main: boolean;
  name: string;
  enabled: boolean;
  voice: boolean;
  assistant_name?: string;
  greeting?: string;
  color?: string;
  folder?: string;
  source?: string;
  knowledge_count?: number;
  sites: { id: string; name: string; chat_on: boolean }[];
  updated_at?: string;
}
type Sort = 'updated' | 'name' | 'active';
const VIEW_KEY = 'pghl.agents.view';

export function AiAgentsPage() {
  const t = useT('settings');
  const list = useLoad(() => api.get<{ agents: Agent[] }>('/api/chat-agents'), []);
  const [q, setQ] = useState('');
  const [folder, setFolder] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>('updated');
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'));
  const [creating, setCreating] = useState(false);
  const [moving, setMoving] = useState<Agent | null>(null);
  const agents = list.data?.agents ?? [];
  const own = agents.filter((a) => !a.main);
  const folders = useMemo(() => [...new Set(own.map((a) => a.folder || '').filter(Boolean))].sort((a, b) => a.localeCompare(b)), [list.data]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const rows = agents.filter((a) => (folder === null || (!a.main && (a.folder || '') === folder)) && (!needle || `${a.name} ${a.assistant_name ?? ''} ${a.sites.map((s) => s.name).join(' ')}`.toLowerCase().includes(needle)));
    const by: Record<Sort, (a: Agent, b: Agent) => number> = {
      updated: (a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')),
      name: (a, b) => a.name.localeCompare(b.name),
      active: (a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name),
    };
    return rows.sort((a, b) => Number(b.main) - Number(a.main) || by[sort](a, b));
  }, [list.data, q, folder, sort]);

  const setViewKeep = (v: 'grid' | 'list') => {
    setView(v);
    localStorage.setItem(VIEW_KEY, v);
  };
  const bulk = async (enabled: boolean) => {
    const ids = shown.filter((a) => !a.main).map((a) => a.id);
    if (!ids.length) return;
    const r = await act(() => api.post<{ changed: number }>('/api/chat-agents/bulk', { enabled, ids }));
    if (r) {
      toast(enabled ? t('{n} Agenten eingeschaltet', { n: r.changed }) : t('{n} Agenten ausgeschaltet', { n: r.changed }));
      list.reload();
    }
  };
  const toggle = (a: Agent) => (a.main ? navigate('settings/ai') : act(() => api.patch(`/api/chat-agents/${a.id}`, { enabled: !a.enabled })).then(list.reload));
  const remove = async (a: Agent) => (await confirmDialog(t('KI-Agent „{name}“ löschen? Seine Websites bekommen wieder den Haupt-Agenten.', { name: a.name }))) && act(() => api.del(`/api/chat-agents/${a.id}`)).then(list.reload);
  const duplicate = async (a: Agent) => {
    const full = await act(() => api.get<Record<string, unknown>>(`/api/chat-agents/${a.id}`));
    if (!full) return;
    const { id: _id, main: _m, sites: _s, embed: _e, knowledge_count: _k, created_at: _c, updated_at: _u, location_id: _l, ...body } = full;
    const copy = await act(() => api.post<Agent>('/api/chat-agents', { ...body, name: t('{name} (Kopie)', { name: a.name }) }), t('Kopie angelegt'));
    if (copy) list.reload();
  };
  const open = (a: Agent) => navigate(a.main ? 'settings/ai' : `ai-agents/${a.id}`);

  const card = (a: Agent) => (
    <article key={a.id} className={`ab-card${a.enabled ? '' : ' off'}`} onClick={() => open(a)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && open(a)} tabIndex={0} aria-label={a.name}>
      <div className="ab-card-top">
        <span className="ab-avatar" style={{ background: a.color || undefined }} aria-hidden="true">
          {(a.assistant_name || a.name).slice(0, 1).toUpperCase()}
        </span>
        <div className="ab-card-title">
          <strong>{a.name}</strong>
          <span className="muted">{a.main ? t('Haupt-Agent des Unterkontos') : a.updated_at ? t('Geändert {when}', { when: ago(a.updated_at) }) : ''}</span>
        </div>
        <label className={`ab-switch small${a.enabled ? ' on' : ''}`} onClick={(e) => e.stopPropagation()} title={a.enabled ? t('Aktiv') : t('Aus')}>
          <input type="checkbox" checked={a.enabled} onChange={() => toggle(a)} aria-label={t('Agent „{name}“ an oder aus', { name: a.name })} />
          <span>{a.enabled ? t('Aktiv') : t('Aus')}</span>
        </label>
      </div>
      {a.greeting && <p className="ab-card-greet">„{a.greeting}“</p>}
      <div className="ab-card-badges">
        {a.main && <Badge tone="blue">{t('Haupt-Agent')}</Badge>}
        {a.voice && (
          <Badge tone="green">
            <Icon name="mic" size={11} /> {t('Sprache')}
          </Badge>
        )}
        {!!a.knowledge_count && (
          <Badge>
            <Icon name="lesson" size={11} /> {t('{n} Wissen', { n: a.knowledge_count })}
          </Badge>
        )}
        {a.source === 'votel' && <Badge tone="purple">{'Votel.ai'}</Badge>}
        {a.source === 'website' && <Badge tone="purple">{t('Aus Website')}</Badge>}
        {a.folder && (
          <Badge>
            <Icon name="project" size={11} /> {a.folder}
          </Badge>
        )}
      </div>
      <div className="ab-card-foot" onClick={(e) => e.stopPropagation()}>
        <span className="muted ab-card-sites">
          <Icon name="website" size={13} /> {a.sites.length ? a.sites.map((s) => s.name).join(', ') : a.main ? t('alle übrigen Websites') : t('noch auf keiner Website')}
        </span>
        {!a.main && (
          <ActionMenu label={t('Aktionen für {name}', { name: a.name })} tour="agent-card-more">
            <button onClick={() => open(a)}>{t('Bearbeiten & testen')}</button>
            <button onClick={() => duplicate(a)}>{t('Duplizieren')}</button>
            <button onClick={() => setMoving(a)}>{t('In Ordner verschieben')}</button>
            <button className="danger" onClick={() => remove(a)}>
              {t('Löschen')}
            </button>
          </ActionMenu>
        )}
      </div>
    </article>
  );

  return (
    <>
      <PageHead title={t('KI-Agenten')} sub={t('Chat- und Sprach-Agenten für deine Websites – so viele du willst. Erstellen, trainieren, testen, dann auf die Website setzen.')}>
        <button className="btn" onClick={() => setCreating(true)} data-tour="agents-create">
          <Icon name="plus" size={15} /> {t('KI-Agent erstellen')}
        </button>
        <button className="btn secondary" onClick={() => navigate('settings/import')}>
          {t('Aus Votel.ai übernehmen')}
        </button>
        <button className="btn secondary" onClick={() => navigate('settings/ai')}>
          {t('KI-Modell & Schlüssel')}
        </button>
      </PageHead>
      {!list.data ? (
        <Spinner />
      ) : (
        <div className="ab-list-page">
          <div className="ab-toolbar">
            <label className="ab-search">
              <Icon name="search" size={15} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Agenten suchen …')} aria-label={t('Agenten suchen …')} />
            </label>
            <Select value={sort} onChange={(v) => setSort(v as Sort)} aria={t('Sortieren')} options={[['updated', t('Zuletzt geändert')], ['name', t('Name')], ['active', t('Aktive zuerst')]]} />
            <span className="ab-top-gap" />
            <button className="btn small secondary" onClick={() => bulk(true)} disabled={!shown.some((a) => !a.main && !a.enabled)}>
              {t('Alle einschalten')}
            </button>
            <button className="btn small secondary" onClick={() => bulk(false)} disabled={!shown.some((a) => !a.main && a.enabled)}>
              {t('Alle ausschalten')}
            </button>
            <span className="ab-viewswitch" role="group" aria-label={t('Ansicht')}>
              <button className={view === 'grid' ? 'cur' : ''} onClick={() => setViewKeep('grid')} aria-pressed={view === 'grid'} title={t('Als Karten anzeigen')}>
                <Icon name="grid" size={15} /> <span>{t('Karten')}</span>
              </button>
              <button className={view === 'list' ? 'cur' : ''} onClick={() => setViewKeep('list')} aria-pressed={view === 'list'} title={t('Als Liste anzeigen')}>
                <Icon name="list" size={15} /> <span>{t('Liste')}</span>
              </button>
            </span>
          </div>
          <div className="ab-folders" role="tablist" aria-label={t('Ordner')}>
            <button role="tab" aria-selected={folder === null} className={`ab-folder${folder === null ? ' cur' : ''}`} onClick={() => setFolder(null)}>
              {t('Alle Agenten')} <span>{agents.length}</span>
            </button>
            {folders.map((f) => (
              <button role="tab" aria-selected={folder === f} key={f} className={`ab-folder${folder === f ? ' cur' : ''}`} onClick={() => setFolder(f)}>
                <Icon name="project" size={14} /> {f} <span>{own.filter((a) => a.folder === f).length}</span>
              </button>
            ))}
            {folders.length > 0 && own.some((a) => !a.folder) && (
              <button role="tab" aria-selected={folder === ''} className={`ab-folder${folder === '' ? ' cur' : ''}`} onClick={() => setFolder('')}>
                {t('Ohne Ordner')} <span>{own.filter((a) => !a.folder).length}</span>
              </button>
            )}
          </div>
          {!own.length && (
            <div className="ab-hero">
              <Icon name="sparkles" size={22} />
              <div>
                <strong>{t('Erstelle deinen ersten eigenen KI-Agenten')}</strong>
                <p className="muted">{t('Gib die Adresse einer Website ein – der Agent liest sie, lernt das Wissen und ist in einer Minute bereit zum Testen.')}</p>
              </div>
              <button className="btn" onClick={() => setCreating(true)}>
                {t('KI-Agent erstellen')}
              </button>
            </div>
          )}
          {shown.length ? (
            <div className={view === 'grid' ? 'ab-cards' : 'ab-cards rows'}>
              {shown.map(card)}
              {folder === null && !q && (
                <button className="ab-card ab-card-new" onClick={() => setCreating(true)}>
                  <Icon name="plus" size={22} />
                  <span>{t('KI-Agent erstellen')}</span>
                </button>
              )}
            </div>
          ) : (
            <Empty>{t('Keine Agenten gefunden.')}</Empty>
          )}
        </div>
      )}
      {creating && <CreateAgentModal folder={folder || ''} onClose={() => setCreating(false)} />}
      {moving && <MoveModal agent={moving} folders={folders} onClose={() => setMoving(null)} onDone={list.reload} />}
    </>
  );
}

function MoveModal({ agent, folders, onClose, onDone }: { agent: Agent; folders: string[]; onClose: () => void; onDone: () => void }) {
  const t = useT('settings');
  const [name, setName] = useState(agent.folder ?? '');
  const save = async () => {
    const ok = await act(() => api.patch(`/api/chat-agents/${agent.id}`, { folder: name.trim() }), t('Verschoben'));
    if (ok) {
      onClose();
      onDone();
    }
  };
  return (
    <Modal
      title={t('„{name}“ in Ordner verschieben', { name: agent.name })}
      onClose={onClose}
      footer={
        <button className="btn" onClick={save}>
          {t('Verschieben')}
        </button>
      }
    >
      {!!folders.length && (
        <div className="ab-folders">
          {folders.map((f) => (
            <button key={f} className={`ab-folder${name === f ? ' cur' : ''}`} onClick={() => setName(f)}>
              <Icon name="project" size={14} /> {f}
            </button>
          ))}
          <button className={`ab-folder${name === '' ? ' cur' : ''}`} onClick={() => setName('')}>
            {t('Ohne Ordner')}
          </button>
        </div>
      )}
      <label className="ab-search" style={{ marginTop: 12 }}>
        <Icon name="project" size={15} />
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Neuer Ordner, z. B. Zahnärzte')} maxLength={60} aria-label={t('Ordner')} />
      </label>
    </Modal>
  );
}
