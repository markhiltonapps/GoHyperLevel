import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ArrowLeft, LoaderCircle, MessageSquare, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import { Icon } from '../icons';
import { api } from '../api';
import { useLocale, useT } from '../i18n';
import { useSession } from '../session';
import { Badge, Check, CodeBox, Empty, Field, Input, Select, Spinner, Tabs, Textarea, act, confirmAsk, navigate, toast, useLoad } from '../ui';
import './agents.css';

/**
 * The editor of one website AI agent (KI-Agenten → an agent), laid out like Votel.ai's agent builder: the prompt, the knowledge
 * base (own and shared), tools, voice & look and the websites it is on – and a test panel to talk to the agent before it goes on a
 * website (a quick test that stores nothing, and the real chat window with voice). Server: modules/chat-agents.ts.
 */

interface Agent {
  id: string;
  name: string;
  enabled: boolean;
  voice: boolean;
  assistant_name: string;
  persona: string;
  facts: string;
  title: string;
  greeting: string;
  color: string;
  voice_lang: string;
  folder: string;
  use_site_pages: boolean;
  use_faq_blocks: boolean;
  use_project_profile: boolean;
  use_shared_knowledge: boolean;
  source: string;
  sites: { id: string; name: string; chat_on: boolean }[];
  embed: string;
  updated_at: string;
}
interface Item {
  id: string;
  agent_id: string | null;
  kind: 'text' | 'url' | 'file';
  title: string;
  source: string;
  chars: number;
  preview: string;
  created_at: string;
}
type Section = 'prompt' | 'knowledge' | 'tools' | 'look' | 'sites';
const EDIT = ['name', 'enabled', 'voice', 'assistant_name', 'persona', 'facts', 'title', 'greeting', 'color', 'voice_lang', 'folder', 'use_site_pages', 'use_faq_blocks', 'use_project_profile', 'use_shared_knowledge'] as const;
const PERSONA_MAX = 20_000;

export function AgentBuilder({ id }: { id: string }) {
  const t = useT('settings');
  const loaded = useLoad(() => api.get<Agent>(`/api/chat-agents/${id}`), [id]);
  const [a, setA] = useState<Agent | null>(null);
  const [saved, setSaved] = useState('');
  const [section, setSection] = useState<Section>('prompt');
  const [testOpen, setTestOpen] = useState(true);
  const [note, setNote] = useState(() => {
    const n = sessionStorage.getItem('pghl.agent.note') ?? '';
    sessionStorage.removeItem('pghl.agent.note');
    return n;
  });
  useEffect(() => {
    if (!loaded.data) return;
    setA(loaded.data);
    setSaved(JSON.stringify(pickEdit(loaded.data)));
  }, [loaded.data]);
  if (id === 'main')
    return (
      <Empty action={<button className="btn" onClick={() => navigate('settings/ai')}>{t('KI-Assistent einstellen →')}</button>}>{t('Den Haupt-Agenten stellst du im KI-Assistenten ein.')}</Empty>
    );
  if (loaded.error) return <Empty>{t('KI-Agent nicht gefunden')}</Empty>;
  if (!a) return <Spinner />;
  const dirty = JSON.stringify(pickEdit(a)) !== saved;
  const set = (patch: Partial<Agent>) => setA({ ...a, ...patch });
  const save = async (quiet = false) => {
    const body = pickEdit(a);
    const r = await act(() => api.patch<Agent>(`/api/chat-agents/${a.id}`, body), quiet ? undefined : t('Gespeichert'));
    if (r) {
      setA({ ...a, ...r });
      setSaved(JSON.stringify(pickEdit(r)));
    }
    return !!r;
  };

  const nav: [Section, string, ReactNode][] = [
    ['prompt', t('Prompt'), <MessageSquare size={16} key="p" />],
    ['knowledge', t('Wissen'), <Icon name="lesson" size={16} key="k" />],
    ['tools', t('Werkzeuge & Integrationen'), <Icon name="wrench" size={16} key="t" />],
    ['look', t('Stimme & Aussehen'), <Icon name="palette" size={16} key="l" />],
    ['sites', t('Website-Widgets'), <Icon name="website" size={16} key="s" />],
  ];

  return (
    <div className={`ab-editor${testOpen ? ' with-test' : ''}`}>
      <header className="ab-top">
        <button className="btn secondary small" onClick={() => (!dirty || confirmAsk(t('Ungespeicherte Änderungen verwerfen?'))) && navigate('ai-agents')}>
          <ArrowLeft size={15} /> {t('Zurück')}
        </button>
        <span className="ab-avatar" style={{ background: a.color || undefined }} aria-hidden="true">
          {(a.assistant_name || a.name).slice(0, 1).toUpperCase()}
        </span>
        <input className="ab-name" value={a.name} onChange={(e) => set({ name: e.target.value })} aria-label={t('Name des Agenten (nur intern)')} maxLength={120} />
        <label className={`ab-switch${a.enabled ? ' on' : ''}`} title={t('Agent antwortet auf seinen Websites')}>
          <input type="checkbox" checked={a.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          <span>{a.enabled ? t('Aktiv') : t('Aus')}</span>
        </label>
        <span className="ab-top-gap" />
        <button className={`btn small${testOpen ? '' : ' secondary'}`} onClick={() => setTestOpen(!testOpen)}>
          <Icon name="mic" size={15} /> {t('Testen')}
        </button>
        <button className="btn small" onClick={() => save()} disabled={!dirty || !a.name.trim()}>
          {dirty ? t('Speichern') : t('Gespeichert')}
        </button>
      </header>
      {note && (
        <div className="ab-note" role="status">
          {note}
          <button className="icon-btn" onClick={() => setNote('')} aria-label={t('Schließen')}>
            <X size={14} />
          </button>
        </div>
      )}
      <div className="ab-body">
        <nav className="ab-nav" aria-label={t('Bereiche des Agenten')}>
          <div className="ab-nav-head">{t('Fähigkeiten des Agenten')}</div>
          {nav.map(([key, label, icon]) => (
            <button key={key} className={`ab-nav-item${section === key ? ' cur' : ''}`} onClick={() => setSection(key)} aria-current={section === key ? 'page' : undefined}>
              {icon} {label}
            </button>
          ))}
          <div className="ab-nav-foot muted">{t('Geändert {when}', { when: new Date(a.updated_at).toLocaleString() })}</div>
        </nav>
        <main className="ab-main">
          {section === 'prompt' && <PromptPane a={a} set={set} />}
          {section === 'knowledge' && <KnowledgePane a={a} set={set} />}
          {section === 'tools' && <ToolsPane a={a} set={set} />}
          {section === 'look' && <LookPane a={a} set={set} />}
          {section === 'sites' && <SitesPane a={a} reload={loaded.reload} />}
        </main>
        {testOpen && <TestPane a={a} dirty={dirty} save={() => save(true)} onClose={() => setTestOpen(false)} />}
      </div>
    </div>
  );
}

const pickEdit = (a: Agent) => Object.fromEntries(EDIT.map((k) => [k, a[k] ?? ''])) as Partial<Agent>;
type PaneProps = { a: Agent; set: (p: Partial<Agent>) => void };

function PromptPane({ a, set }: PaneProps) {
  const t = useT('settings');
  const words = a.persona.trim() ? a.persona.trim().split(/\s+/).length : 0;
  return (
    <div className="ab-pane-wide">
      <div className="ab-greet">
        <Field label={t('Begrüßung (erste Nachricht)')}>
          <Input value={a.greeting} onChange={(v) => set({ greeting: v })} maxLength={500} placeholder={t('z. B. Hallo! Ich bin Sara. Wie kann ich helfen?')} />
        </Field>
        <Field label={t('Name im Gespräch')}>
          <Input value={a.assistant_name} onChange={(v) => set({ assistant_name: v })} maxLength={60} />
        </Field>
      </div>
      <Field label={t('Prompt (Identität, Stil, Regeln, Aufgabe & Ziele)')} hint={t('Überschriften mit # gliedern den Prompt. Der Agent folgt ihm in jedem Chat und Sprachgespräch.')}>
        <Textarea className="ab-prompt" value={a.persona} onChange={(v) => set({ persona: v.slice(0, PERSONA_MAX) })} rows={22} spellCheck />
      </Field>
      <div className="ab-count muted">{t('{w} Wörter · {c} / {max} Zeichen', { w: words, c: a.persona.length.toLocaleString(), max: PERSONA_MAX.toLocaleString() })}</div>
      <Field label={t('Fakten (Preise, Öffnungszeiten, Antworten)')} hint={t('Kurze, feste Fakten. Längere Texte, Seiten und Dateien gehören ins Wissen.')}>
        <Textarea value={a.facts} onChange={(v) => set({ facts: v })} rows={8} />
      </Field>
    </div>
  );
}

function KnowledgePane({ a, set }: PaneProps) {
  const t = useT('settings');
  const list = useLoad(() => api.get<{ items: Item[]; shared: Item[]; limit_chars: number }>(`/api/chat-agents/${a.id}/knowledge`), [a.id]);
  const [mode, setMode] = useState('text');
  const [shared, setShared] = useState(false);
  const [draft, setDraft] = useState({ title: '', content: '', url: '' });
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const owner = shared ? 'shared' : a.id;
  const add = async (body: Record<string, unknown>) => {
    setBusy(true);
    const r = await act(() => api.post(`/api/chat-agents/${owner}/knowledge`, body), t('Wissen hinzugefügt'));
    setBusy(false);
    if (r) {
      setDraft({ title: '', content: '', url: '' });
      list.reload();
    }
  };
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/^text\/|json|csv|xml|markdown/.test(file.type) && !/\.(txt|md|csv|json|html?|xml|tsv)$/i.test(file.name)) return void toast(t('Bitte eine Textdatei (.txt, .md, .csv, .html). Aus PDFs und Word-Dateien den Text kopieren und als Text einfügen.'));
    if (file.size > 2_000_000) return void toast(t('Die Datei ist zu groß (höchstens 2 MB).'));
    let text = await file.text();
    if (/\.html?$/i.test(file.name)) text = new DOMParser().parseFromString(text, 'text/html').body.innerText;
    await add({ kind: 'file', source: file.name, title: file.name, content: text.slice(0, 60_000) });
    if (fileRef.current) fileRef.current.value = '';
  };
  const remove = (k: Item) => confirmAsk(t('„{title}“ aus dem Wissen löschen?', { title: k.title })) && act(() => api.del(`/api/chat-agent-knowledge/${k.id}`)).then(list.reload);
  if (!list.data) return <Spinner />;
  const used = list.data.items.reduce((n, k) => n + k.chars, 0) + (a.use_shared_knowledge ? list.data.shared.reduce((n, k) => n + k.chars, 0) : 0);
  const pct = Math.min(100, Math.round((used / list.data.limit_chars) * 100));
  const icon = (k: Item) => (k.kind === 'url' ? <Icon name="link" size={15} /> : k.kind === 'file' ? <Icon name="doc" size={15} /> : <Icon name="lesson" size={15} />);
  const row = (k: Item) => (
    <li key={k.id} className="ab-k">
      <span className="ab-k-ico">{icon(k)}</span>
      <div className="ab-k-main">
        <strong>{k.title}</strong>
        <span className="muted">
          {k.kind === 'url' ? k.source : k.kind === 'file' ? t('Datei') : t('Text')} · {t('{n} Zeichen', { n: k.chars.toLocaleString() })}
        </span>
        <p>{k.preview}</p>
      </div>
      <button className="icon-btn" onClick={() => remove(k)} aria-label={t('Löschen')}>
        <Trash2 size={15} />
      </button>
    </li>
  );
  return (
    <div className="ab-pane-wide">
      <h2>{t('Wissen')}</h2>
      <p className="muted">{t('Alles, was der Agent wissen soll: Texte, Webseiten und Dateien. Er nutzt nur dieses Wissen, seine Websites und die Fakten – und erfindet nichts dazu.')}</p>
      <div className="ab-meter" title={t('{n} von {max} Zeichen im Prompt', { n: used.toLocaleString(), max: list.data.limit_chars.toLocaleString() })}>
        <span style={{ width: `${pct}%` }} className={pct >= 100 ? 'full' : ''} />
      </div>
      <p className="muted ab-meter-label">{t('{n} von {max} Zeichen genutzt', { n: used.toLocaleString(), max: list.data.limit_chars.toLocaleString() })}{pct >= 100 ? ` – ${t('was darüber hinausgeht, liest der Agent nicht mehr')}` : ''}</p>

      <div className="card ab-add">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Tabs tabs={[['text', t('Text')], ['url', t('Webseite')], ['file', t('Datei')]]} value={mode} onChange={setMode} />
          <Check checked={shared} onChange={setShared} label={t('Für alle Agenten (gemeinsames Wissen)')} />
        </div>
        {mode === 'text' && (
          <>
            <Field label={t('Titel')}>
              <Input value={draft.title} onChange={(v) => setDraft({ ...draft, title: v })} placeholder={t('z. B. Preise 2026')} />
            </Field>
            <Field label={t('Inhalt')}>
              <Textarea value={draft.content} onChange={(v) => setDraft({ ...draft, content: v })} rows={6} placeholder={t('Fragen und Antworten, Preise, Abläufe, Richtlinien …')} />
            </Field>
            <button className="btn" disabled={busy || !draft.content.trim()} onClick={() => add({ kind: 'text', title: draft.title, content: draft.content })}>
              {t('Hinzufügen')}
            </button>
          </>
        )}
        {mode === 'url' && (
          <>
            <Field label={t('Adresse der Webseite')} hint={t('Wir lesen die Seite jetzt einmal. Ändert sie sich, einfach neu hinzufügen.')}>
              <Input value={draft.url} onChange={(v) => setDraft({ ...draft, url: v })} placeholder="https://…" />
            </Field>
            <button className="btn" disabled={busy || !draft.url.trim()} onClick={() => add({ kind: 'url', url: draft.url })}>
              {busy ? <LoaderCircle size={15} className="ab-spin" /> : null} {t('Seite lesen')}
            </button>
          </>
        )}
        {mode === 'file' && (
          <div className="ab-drop">
            <Icon name="upload" size={20} />
            <span>{t('Textdatei hochladen (.txt, .md, .csv, .html)')}</span>
            <input ref={fileRef} type="file" accept=".txt,.md,.csv,.tsv,.json,.html,.htm,.xml,text/*" onChange={(e) => void onFile(e.target.files?.[0])} aria-label={t('Datei')} />
          </div>
        )}
      </div>

      <h3>{t('Wissen dieses Agenten')}</h3>
      {list.data.items.length ? <ul className="ab-klist">{list.data.items.map(row)}</ul> : <Empty>{t('Noch kein eigenes Wissen.')}</Empty>}
      <h3>{t('Gemeinsames Wissen')}</h3>
      <Check checked={a.use_shared_knowledge} onChange={(v) => set({ use_shared_knowledge: v })} label={t('Dieser Agent nutzt das gemeinsame Wissen aller Agenten')} />
      {list.data.shared.length ? <ul className={`ab-klist${a.use_shared_knowledge ? '' : ' off'}`}>{list.data.shared.map(row)}</ul> : <p className="muted">{t('Noch kein gemeinsames Wissen.')}</p>}
    </div>
  );
}

function ToolsPane({ a, set }: PaneProps) {
  const t = useT('settings');
  return (
    <div className="ab-pane-wide">
      <h2>{t('Werkzeuge & Integrationen')}</h2>
      <div className="card">
        <h3>{t('Was der Agent liest')}</h3>
        <Check checked={a.use_site_pages} onChange={(v) => set({ use_site_pages: v })} label={t('Kennt die Texte seiner Websites')} />
        <Check checked={a.use_faq_blocks} onChange={(v) => set({ use_faq_blocks: v })} label={t('Kennt die FAQ seiner Websites')} />
        <Check checked={a.use_project_profile} onChange={(v) => set({ use_project_profile: v })} label={t('Kennt das Firmenprofil des Unterkontos')} />
        <Check checked={a.use_shared_knowledge} onChange={(v) => set({ use_shared_knowledge: v })} label={t('Nutzt das gemeinsame Wissen')} />
      </div>
      <div className="ab-tools">
        {(
          [
            [t('Kontaktdaten erfassen'), t('Fragt nach Name, E-Mail und Telefon und legt den Kontakt an.')],
            [t('Termine buchen'), t('Sucht freie Zeiten in den Kalendern, die für die KI freigegeben sind, und bucht.')],
            [t('Übergabe an das Team'), t('Gibt das Gespräch an einen Menschen, wenn der Agent nicht weiterweiß oder jemand es wünscht.')],
            [t('Kaufinteresse erkennen'), t('Legt bei Interesse eine Opportunity oder Aufgabe an und benachrichtigt das Team.')],
          ] as [string, string][]
        ).map(([title, desc]) => (
          <div className="card ab-tool" key={title}>
            <Icon name="channels" size={18} />
            <div>
              <strong>{title}</strong>
              <p className="muted">{desc}</p>
            </div>
          </div>
        ))}
      </div>
      <p className="muted">
        {t('Diese Werkzeuge, das KI-Modell und der Schlüssel gelten für alle Agenten dieses Unterkontos.')}{' '}
        <button className="link-btn" onClick={() => navigate('settings/ai')}>
          {t('KI-Assistent einstellen →')}
        </button>
      </p>
    </div>
  );
}

function LookPane({ a, set }: PaneProps) {
  const t = useT('settings');
  return (
    <div className="ab-pane-wide">
      <h2>{t('Stimme & Aussehen')}</h2>
      <div className="card">
        <Check checked={a.voice} onChange={(v) => set({ voice: v })} label={t('Besucher können mit dem Agenten sprechen')} />
        <Field label={t('Sprache der Erkennung')} hint={t('Leer: Sprache der Website bzw. des Browsers')}>
          <Input value={a.voice_lang} onChange={(v) => set({ voice_lang: v })} placeholder={t('z. B. de-DE')} />
        </Field>
        <p className="muted">{t('Die Stimme selbst (Anbieter und Sprecher) gilt für alle Agenten: Einstellungen → Live-Chat.')}</p>
      </div>
      <div className="card">
        <div className="row">
          <Field label={t('Titel des Chatfensters')}>
            <Input value={a.title} onChange={(v) => set({ title: v })} maxLength={60} />
          </Field>
          <Field label={t('Farbe')}>
            <input type="color" value={a.color || '#2563eb'} onChange={(e) => set({ color: e.target.value })} aria-label={t('Farbe')} />
          </Field>
          <Field label={t('Ordner')}>
            <Input value={a.folder} onChange={(v) => set({ folder: v })} maxLength={60} placeholder={t('z. B. Zahnärzte')} />
          </Field>
        </div>
      </div>
    </div>
  );
}

function SitesPane({ a, reload }: { a: Agent; reload: () => void }) {
  const t = useT('settings');
  const funnels = useLoad(() => api.get<any[]>('/api/funnels').catch(() => []), []);
  const sites = (funnels.data ?? []).map((f) => [f.id, f.name] as [string, string]);
  const putOn = (site: string) => site && act(() => api.post(`/api/chat-agents/${a.id}/site`, { site }), t('Auf der Website eingebaut')).then(reload);
  const takeOff = (site: string) => act(() => api.post('/api/chat-agents/main/site', { site }), t('Die Website nutzt wieder den Haupt-Agenten.')).then(reload);
  return (
    <div className="ab-pane-wide">
      <h2>{t('Website-Widgets')}</h2>
      <div className="card">
        <h3>{t('Auf deinen Websites')}</h3>
        {a.sites.length ? (
          <ul className="ab-sites">
            {a.sites.map((s) => (
              <li key={s.id}>
                <Icon name="website" size={15} /> <strong>{s.name}</strong> {s.chat_on ? <Badge tone="green">{t('Chat an')}</Badge> : <Badge>{t('Chat aus')}</Badge>}
                <button className="btn small ghost" onClick={() => takeOff(s.id)}>
                  {t('Entfernen')}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{t('Noch auf keiner Website. Teste den Agenten und setz ihn dann auf eine Website.')}</p>
        )}
        <Field label={t('Auf Website einbauen')}>
          <Select value="" onChange={putOn} aria={t('Auf Website einbauen')} placeholder={t('Website wählen …')} options={sites} />
        </Field>
      </div>
      <div className="card">
        <h3>{t('Einbau-Code für andere Websites')}</h3>
        <p className="muted">{t('Vor </body> jeder fremden Website einfügen. Für Websites aus NeatoOS reicht „Auf Website einbauen“.')}</p>
        <CodeBox text={a.embed} />
      </div>
    </div>
  );
}

interface Turn {
  role: 'user' | 'agent' | 'note';
  text: string;
}

/** Talking to the agent before it goes live: the quick test (nothing stored) and the real chat window with voice. */
function TestPane({ a, dirty, save, onClose }: { a: Agent; dirty: boolean; save: () => Promise<boolean>; onClose: () => void }) {
  const t = useT('settings');
  const locale = useLocale();
  const session = useSession();
  const [mode, setMode] = useState('quick');
  const [turns, setTurns] = useState<Turn[]>(() => (a.greeting ? [{ role: 'agent', text: a.greeting }] : []));
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [hearing, setHearing] = useState(false);
  const [frameKey, setFrameKey] = useState(0);
  const rec = useRef<any>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns, busy]);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);
  const lang = a.voice_lang || (locale === 'en' ? 'en-US' : locale === 'es' ? 'es-ES' : 'de-DE');

  const say = (text: string) => {
    if (!speak || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  };
  const send = async (text: string, voice = false) => {
    const msg = text.trim();
    if (!msg || busy) return;
    if (dirty && !(await save())) return;
    const next: Turn[] = [...turns, { role: 'user', text: msg }];
    setTurns(next);
    setInput('');
    setBusy(true);
    try {
      const r = await api.post<{ reply: string; handoff: boolean; handoff_reason: string; handoff_message?: string }>(`/api/chat-agents/${a.id}/test`, { messages: next.filter((x) => x.role !== 'note'), voice });
      const out: Turn[] = [];
      if (r.reply) out.push({ role: 'agent', text: r.reply });
      if (r.handoff) {
        if (r.handoff_message) out.push({ role: 'agent', text: r.handoff_message });
        out.push({ role: 'note', text: t('Übergabe an das Team: {why}', { why: r.handoff_reason }) });
      }
      setTurns([...next, ...out]);
      const spoken = out.filter((x) => x.role === 'agent').map((x) => x.text).join(' ');
      if (spoken) say(spoken);
    } catch (e) {
      setTurns([...next, { role: 'note', text: (e as Error).message }]);
    } finally {
      setBusy(false);
    }
  };
  const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
  const listen = () => {
    if (hearing) return rec.current?.stop();
    if (!SR) return void toast(t('Dieser Browser kann nicht zuhören – bitte Chrome oder Edge nutzen, oder den Live-Test.'));
    const r = new SR();
    r.lang = lang;
    r.interimResults = false;
    r.onresult = (e: any) => {
      const said = String(e.results?.[0]?.[0]?.transcript ?? '');
      if (said) {
        setSpeak(true);
        void send(said, true);
      }
    };
    r.onend = () => setHearing(false);
    r.onerror = () => setHearing(false);
    rec.current = r;
    setHearing(true);
    r.start();
  };
  const reset = () => {
    window.speechSynthesis?.cancel();
    setTurns(a.greeting ? [{ role: 'agent', text: a.greeting }] : []);
  };
  const frame = `/chat/${encodeURIComponent(session.locationId ?? '')}/frame?ag=${encodeURIComponent(a.id)}&l=${encodeURIComponent(locale)}&page=${encodeURIComponent('NeatoOS test')}`;

  return (
    <aside className="ab-test" aria-label={t('Agent testen')}>
      <div className="ab-test-head">
        <strong>{t('Agent testen')}</strong>
        <span className="ab-top-gap" />
        <button className="icon-btn" onClick={onClose} aria-label={t('Schließen')}>
          <X size={16} />
        </button>
      </div>
      <Tabs tabs={[['quick', t('Schnelltest')], ['live', t('Live-Test mit Stimme')]]} value={mode} onChange={setMode} />
      {mode === 'quick' ? (
        <>
          <p className="muted ab-test-hint">{t('Antwortet mit demselben Wissen wie auf der Website. Nichts wird gespeichert, kein Kontakt angelegt.')}</p>
          <div className="ab-chat">
            {!turns.length && <p className="muted">{t('Schreib oder sprich eine Frage, wie ein Besucher sie stellen würde.')}</p>}
            {turns.map((x, i) => (
              <div key={i} className={`ab-msg ${x.role}`}>
                {x.text}
              </div>
            ))}
            {busy && (
              <div className="ab-msg agent typing">
                <LoaderCircle size={14} className="ab-spin" /> {t('schreibt …')}
              </div>
            )}
            <div ref={end} />
          </div>
          <form
            className="ab-test-input"
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            <button type="button" className={`icon-btn${hearing ? ' hot' : ''}`} onClick={listen} aria-label={hearing ? t('Zuhören beenden') : t('Sprechen')} title={hearing ? t('Zuhören beenden') : t('Sprechen')}>
              {hearing ? <Icon name="micOff" size={17} /> : <Icon name="mic" size={17} />}
            </button>
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={t('Nachricht an {name} …', { name: a.assistant_name || a.name })} aria-label={t('Testnachricht')} />
            <button type="submit" className="icon-btn" disabled={busy || !input.trim()} aria-label={t('Senden')}>
              <Icon name="send" size={17} />
            </button>
          </form>
          <div className="ab-test-tools">
            <button className="btn small ghost" onClick={() => setSpeak(!speak)}>
              {speak ? <Volume2 size={14} /> : <VolumeX size={14} />} {speak ? t('Antworten werden vorgelesen') : t('Antworten vorlesen')}
            </button>
            <button className="btn small ghost" onClick={reset}>
              <Icon name="reset" size={14} /> {t('Neu beginnen')}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="muted ab-test-hint">{t('Das echte Chatfenster deiner Website – mit Mikrofon und Stimme. Dieses Gespräch landet wie jedes andere in Konversationen.')}</p>
          {a.enabled ? (
            <>
              <iframe key={frameKey} className="ab-live" src={frame} title={t('Live-Test mit Stimme')} allow="microphone; autoplay" />
              <button className="btn small ghost" onClick={() => setFrameKey(frameKey + 1)}>
                <Icon name="reset" size={14} /> {t('Neu laden')}
              </button>
            </>
          ) : (
            <Empty>{t('Der Agent ist aus. Schalte ihn oben auf „Aktiv“ und speichere, um ihn live zu testen.')}</Empty>
          )}
        </>
      )}
    </aside>
  );
}
