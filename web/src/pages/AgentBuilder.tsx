import { type DragEvent as RDragEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { ArrowLeft, LoaderCircle, MessageSquare, Trash2, X } from 'lucide-react';
import { Icon } from '../icons';
import { api } from '../api';
import { useT } from '../i18n';
import { Badge, Check, CodeBox, Empty, Field, Input, Select, Spinner, Tabs, Textarea, act, confirmDialog, navigate, toast, useLoad } from '../ui';
import { TestPane } from './AgentTest';
import { uploadDoc } from './agentLive';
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
  tts_voice: string;
  live_voice: string;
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
const EDIT = ['name', 'enabled', 'voice', 'assistant_name', 'persona', 'facts', 'title', 'greeting', 'color', 'voice_lang', 'tts_voice', 'live_voice', 'folder', 'use_site_pages', 'use_faq_blocks', 'use_project_profile', 'use_shared_knowledge'] as const;
const PERSONA_MAX = 20_000;
const DOC_TYPES = /\.(pdf|docx|docm|txt|md|markdown|csv|tsv|json|html?|xml|rtf|log)$/i;
const DOC_ACCEPT = '.pdf,.docx,.docm,.txt,.md,.csv,.tsv,.json,.html,.htm,.xml,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/*';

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
        <button className="btn secondary small" onClick={async () => (!dirty || (await confirmDialog(t('Ungespeicherte Änderungen verwerfen?')))) && navigate('ai-agents')}>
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
  const [drag, setDrag] = useState(false);
  const [reading, setReading] = useState('');
  /** PDFs, Word and text files – read on the server (several at once, one after another). */
  const onFiles = async (files: FileList | File[] | null | undefined) => {
    const docs = [...(files ?? [])];
    if (fileRef.current) fileRef.current.value = '';
    for (const file of docs) {
      if (!DOC_TYPES.test(file.name)) {
        toast(t('„{name}“: bitte PDF, Word (.docx) oder eine Textdatei.', { name: file.name }));
        continue;
      }
      if (file.size > 15 * 1024 * 1024) {
        toast(t('„{name}“ ist zu groß (höchstens 15 MB).', { name: file.name }));
        continue;
      }
      setReading(file.name);
      try {
        const r = await uploadDoc(owner, file);
        toast(r.truncated ? t('„{name}“ hinzugefügt – sehr lang, nur der Anfang wurde übernommen.', { name: file.name }) : r.read_by === 'ai' ? t('„{name}“ hinzugefügt (von der KI gelesen).', { name: file.name }) : t('„{name}“ hinzugefügt.', { name: file.name }));
      } catch (e) {
        toast(`${file.name}: ${(e as Error).message}`);
      }
    }
    setReading('');
    if (docs.length) list.reload();
  };
  const dropProps = {
    onDragOver: (e: RDragEvent) => {
      if (![...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault();
      setDrag(true);
    },
    onDragLeave: (e: RDragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false);
    },
    onDrop: (e: RDragEvent) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      setDrag(false);
      setMode('file');
      void onFiles(e.dataTransfer.files);
    },
  };
  const remove = async (k: Item) => (await confirmDialog(t('„{title}“ aus dem Wissen löschen?', { title: k.title }))) && act(() => api.del(`/api/chat-agent-knowledge/${k.id}`)).then(list.reload);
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
    <div className={`ab-pane-wide ab-dropzone${drag ? ' drag' : ''}`} {...dropProps}>
      {drag && <div className="ab-drop-cover">{t('Dateien hier ablegen – PDF, Word oder Text')}</div>}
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
          <div className={`ab-drop${reading ? ' busy' : ''}`}>
            {reading ? <LoaderCircle size={20} className="ab-spin" /> : <Icon name="upload" size={20} />}
            <span>{reading ? t('Lese „{name}“ …', { name: reading }) : t('PDF, Word (.docx) oder Textdatei hierher ziehen oder klicken – bis 15 MB, mehrere auf einmal')}</span>
            <input ref={fileRef} type="file" multiple disabled={!!reading} accept={DOC_ACCEPT} onChange={(e) => void onFiles(e.target.files)} aria-label={t('Datei')} />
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
        <Field label={t('Sprache des Agenten')} hint={t('In dieser Sprache hört der Agent zu und spricht. Automatisch: Sprache der Website bzw. des Browsers.')}>
          <Select value={LANGS.some(([v]) => v === a.voice_lang) ? a.voice_lang : a.voice_lang ? 'other' : ''} onChange={(v) => v !== 'other' && set({ voice_lang: v })} aria={t('Sprache des Agenten')} options={[['', t('Automatisch')], ...LANGS, ...(a.voice_lang && !LANGS.some(([v]) => v === a.voice_lang) ? ([['other', a.voice_lang]] as [string, string][]) : [])]} />
        </Field>
      </div>
      <VoicePicker a={a} set={set} />
      <div className="card">
        <h3>{t('Aussehen')}</h3>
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

const LANGS: [string, string][] = [
  ['en-US', 'English (US)'],
  ['en-GB', 'English (UK)'],
  ['en-AU', 'English (Australia)'],
  ['es-ES', 'Español (España)'],
  ['es-MX', 'Español (México)'],
  ['de-DE', 'Deutsch'], // i18n-ignore (language names in their own language)
  ['fr-FR', 'Français'], // i18n-ignore (language names in their own language)
  ['it-IT', 'Italiano'], // i18n-ignore (language names in their own language)
  ['pt-BR', 'Português (Brasil)'],
  ['pt-PT', 'Português (Portugal)'],
  ['nl-NL', 'Nederlands'], // i18n-ignore (language names in their own language)
  ['pl-PL', 'Polski'], // i18n-ignore (language names in their own language)
  ['tr-TR', 'Türkçe'], // i18n-ignore (language names in their own language)
  ['ja-JP', '日本語'],
  ['zh-CN', '中文'],
  ['hi-IN', 'हिन्दी'],
];

interface LiveVoice {
  id: string;
  gender: 'male' | 'female';
  tone: string;
}
interface ProviderVoice {
  id: string;
  name: string;
  lang?: string;
  gender?: string;
  preview?: string;
}

/** Which voice the agent speaks with: the realtime voice (Gemini Live) and the voice of the sub-account's speech provider. */
function VoicePicker({ a, set }: PaneProps) {
  const t = useT('settings');
  const info = useLoad(() => api.get<{ realtime: boolean; tts: boolean; tts_provider: string; live_voices: LiveVoice[] }>(`/api/chat-agents/${a.id}/voice`), [a.id]);
  const [kind, setKind] = useState<'live' | 'tts' | ''>('');
  const [gender, setGender] = useState('all');
  const [q, setQ] = useState('');
  const [playing, setPlaying] = useState('');
  const audio = useRef<HTMLAudioElement | null>(null);
  const lang = a.voice_lang || '';
  const voices = useLoad(
    () => (info.data?.tts ? api.get<{ voices: ProviderVoice[]; connection: { label: string } }>(`/api/voice/voices${lang ? `?language=${encodeURIComponent(lang)}` : ''}`).catch(() => ({ voices: [] as ProviderVoice[], connection: { label: '' } })) : Promise.resolve(null)),
    [info.data?.tts, lang],
  );
  useEffect(() => () => audio.current?.pause(), []);
  if (!info.data) return <Spinner />;
  const tab = kind || (info.data.realtime || !info.data.tts ? 'live' : 'tts');
  const name = a.assistant_name || a.name;
  const preview = async (k: 'live' | 'tts', voice: ProviderVoice | LiveVoice) => {
    audio.current?.pause();
    const key = `${k}:${voice.id}`;
    if (playing === key) return setPlaying('');
    setPlaying(key);
    try {
      const url = 'preview' in voice && voice.preview ? voice.preview : (await api.post<{ audio: string }>('/api/chat-agents/voice-preview', { kind: k, voice: voice.id, name, language: lang })).audio;
      const el = new Audio(url);
      audio.current = el;
      el.onended = el.onerror = () => setPlaying((p) => (p === key ? '' : p));
      await el.play();
    } catch (e) {
      setPlaying('');
      toast((e as Error).message);
    }
  };
  const isMale = (g?: string) => /^m(ale)?$|männlich|masculin/i.test(g ?? '');
  const isFemale = (g?: string) => /^f(emale)?$|weiblich|femenin/i.test(g ?? '');
  const genderOk = (g?: string) => gender === 'all' || (gender === 'male' ? isMale(g) : isFemale(g));
  const gLabel = (g?: string) => (isMale(g) ? t('Männlich') : isFemale(g) ? t('Weiblich') : t('Neutral'));
  const card = (k: 'live' | 'tts', v: ProviderVoice | LiveVoice, title: string, sub: string, selected: boolean, pick: () => void) => (
    <div key={v.id} className={`ab-voice${selected ? ' on' : ''}`}>
      <button className="ab-voice-play" onClick={() => void preview(k, v)} aria-label={t('Anhören: {name}', { name: title })} title={t('Anhören')}>
        {playing === `${k}:${v.id}` ? <LoaderCircle size={16} className="ab-spin" /> : <Icon name="play" size={16} />}
      </button>
      <button className="ab-voice-pick" onClick={pick} aria-pressed={selected}>
        <strong>{title}</strong>
        <span className="muted">{sub}</span>
      </button>
      {selected && <Icon name="check" size={16} />}
    </div>
  );
  const live = info.data.live_voices.filter((v) => genderOk(v.gender));
  const provider = (voices.data?.voices ?? []).filter((v) => genderOk(v.gender) && (!q || `${v.name} ${v.id} ${v.lang ?? ''}`.toLowerCase().includes(q.toLowerCase()))).slice(0, 120);
  return (
    <div className="card">
      <h3>{t('Stimme des Agenten')}</h3>
      <p className="muted">{t('Wähle, wie der Agent klingt – männlich oder weiblich, ruhig oder lebhaft. Auf ▶ tippen zum Anhören.')}</p>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <Tabs
          tabs={[
            ['live', t('Echtzeit-Stimme')],
            ['tts', info.data.tts_provider ? t('Stimme von {provider}', { provider: info.data.tts_provider }) : t('Standard-Stimme')],
          ]}
          value={tab}
          onChange={(v) => setKind(v as 'live' | 'tts')}
        />
        <Tabs
          tabs={[
            ['all', t('Alle')],
            ['female', t('Weiblich')],
            ['male', t('Männlich')],
          ]}
          value={gender}
          onChange={setGender}
        />
      </div>
      {tab === 'live' ? (
        <>
          <p className="muted">
            {info.data.realtime
              ? t('Für Gespräche in Echtzeit (Website und Test): antwortet sofort und lässt sich unterbrechen.')
              : t('Die Echtzeit-Stimme braucht eine Verbindung „Google Gemini“ mit API-Schlüssel (Einstellungen → KI-Anbieter). Bis dahin spricht der Agent mit der Standard-Stimme.')}
          </p>
          <div className="ab-voices">
            {card('live', { id: '', gender: 'male', tone: '' }, t('Standard'), t('Stimme des Unterkontos'), !a.live_voice, () => set({ live_voice: '' }))}
            {live.map((v) => card('live', v, v.id, `${gLabel(v.gender)} · ${v.tone}`, a.live_voice === v.id, () => set({ live_voice: v.id })))}
          </div>
        </>
      ) : info.data.tts ? (
        <>
          <Field label={t('Stimme suchen')}>
            <Input value={q} onChange={setQ} placeholder={t('Name, Sprache …')} />
          </Field>
          {!voices.data ? (
            <Spinner />
          ) : (
            <div className="ab-voices">
              {card('tts', { id: '', name: '' }, t('Standard'), t('Stimme des Unterkontos'), !a.tts_voice, () => set({ tts_voice: '' }))}
              {provider.map((v) => card('tts', v, v.name || v.id, [gLabel(v.gender), v.lang].filter(Boolean).join(' · '), a.tts_voice === v.id, () => set({ tts_voice: v.id })))}
              {a.tts_voice && !(voices.data.voices ?? []).some((v) => v.id === a.tts_voice) && card('tts', { id: a.tts_voice, name: a.tts_voice }, a.tts_voice, t('Gewählt'), true, () => undefined)}
            </div>
          )}
          {voices.data && !voices.data.voices.length && (
            <Field label={t('Stimmen-ID')} hint={t('Dieser Anbieter liefert keine Liste – die ID der Stimme hier eintragen.')}>
              <Input value={a.tts_voice} onChange={(v) => set({ tts_voice: v })} maxLength={160} />
            </Field>
          )}
        </>
      ) : (
        <p className="muted">
          {t('Noch kein Sprach-Anbieter eingerichtet – der Agent spricht mit der Stimme des Browsers.')}{' '}
          <button className="link-btn" onClick={() => navigate('settings/voice')}>
            {t('Stimme einrichten →')}
          </button>
        </p>
      )}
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
