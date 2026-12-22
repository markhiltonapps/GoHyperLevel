import { useRef, useState } from 'react';
import { FileText, Image as ImageIcon, LayoutTemplate, Package, Palette, Plus, Trash2, Upload } from 'lucide-react';
import { api } from '../api';
import { useT } from '../i18n';
import { useSession } from '../session';
import { Badge, Copy, Empty, Field, Input, PageHead, Spinner, Tabs, Textarea, act, navigate, toast, useFileDrop, useLoad } from '../ui';
import { Later, lazyPages } from '../lazy';
import { Office } from './Office';
import { EmailGallery } from './EmailGallery';
import { SnapshotTemplates } from './SnapshotTemplates';
import './library.css';

const { TemplateGallery } = lazyPages(() => import('./site/Templates'), 'TemplateGallery');

/**
 * Library: the sub-account's assets in one place – files (Office), media (uploads and AI Studio results), website and
 * funnel templates, e-mail templates, snapshots (agency admins) and the brand kit the AI follows (modules/brand-kit.ts).
 * The tabs reuse the existing pages; nothing is copied. docs/library.md.
 */
type Tab = 'files' | 'media' | 'websites' | 'emails' | 'snapshots' | 'brand';
const TABS: Tab[] = ['files', 'media', 'websites', 'emails', 'snapshots', 'brand'];

export function Library({ tab: initial }: { tab?: string }) {
  const t = useT('library');
  const session = useSession();
  const admin = session.user?.role === 'admin';
  const [tab, setTab] = useState<Tab>(TABS.includes(initial as Tab) ? (initial as Tab) : 'files');
  const go = (v: string) => {
    setTab(v as Tab);
    navigate(`library/${v}`);
  };
  const tabs: [string, string][] = [
    ['files', t('Dateien')],
    ['media', t('Medien')],
    ['websites', t('Websites')],
    ['emails', t('E-Mails')],
    ...(admin ? ([['snapshots', t('Snapshots')]] as [string, string][]) : []),
    ['brand', t('Brand-Kit')],
  ];
  return (
    <div className="lib-page">
      <PageHead title={t('Bibliothek')} sub={t('Alles an einem Ort: Dateien, Bilder und Videos, Vorlagen und dein Brand-Kit.')} />
      <Tabs value={tab} onChange={go} tabs={tabs} />
      <div className="lib-body" data-tour={`library-${tab}`}>
        {tab === 'files' && (
          <div className="lib-embed">
            <Office />
          </div>
        )}
        {tab === 'media' && <MediaTab />}
        {tab === 'websites' && <WebsitesTab />}
        {tab === 'emails' && <EmailGallery />}
        {tab === 'snapshots' && admin && <SnapshotsTab />}
        {tab === 'brand' && <BrandKit />}
      </div>
    </div>
  );
}

// --- Media: uploaded images and PDFs plus finished AI Studio results ------------------------------------------------

type Item = { key: string; kind: 'image' | 'video' | 'audio' | 'pdf' | 'file'; name: string; url: string; when: string; source: 'upload' | 'ai' };
const kindOf = (mime: string): Item['kind'] => (mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : mime === 'application/pdf' ? 'pdf' : 'file');

const readDataUrl = (file: File) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });

async function upload(file: File) {
  const data = await readDataUrl(file);
  return api.post<{ url: string }>('/api/uploads', { name: file.name, data });
}

function MediaTab() {
  const t = useT('library');
  const [filter, setFilter] = useState<'all' | 'upload' | 'image' | 'video' | 'audio'>('all');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pickRef = useRef<(files: FileList | null) => Promise<void>>(async () => {});
  const drop = useFileDrop((files) => void pickRef.current(files), !busy);
  const uploads = useLoad(() => api.get<any[]>('/api/uploads').catch(() => []), []);
  const jobs = useLoad(() => api.get<any[]>('/api/genmedia/jobs?status=succeeded&limit=100').catch(() => []), []);
  if ((uploads.loading && !uploads.data) || (jobs.loading && !jobs.data)) return <Spinner />;
  const items: Item[] = [
    ...(uploads.data ?? []).map((u) => ({ key: `u-${u.id}`, kind: kindOf(String(u.mime)), name: String(u.name), url: String(u.url), when: String(u.created_at), source: 'upload' as const })),
    ...(jobs.data ?? []).flatMap((j) =>
      (j.results ?? []).map((r: any, i: number) => ({ key: `j-${j.id}-${i}`, kind: kindOf(String(r.mime)), name: String(j.prompt || r.name || ''), url: String(r.url), when: String(j.created_at), source: 'ai' as const })),
    ),
  ].sort((a, b) => b.when.localeCompare(a.when));
  const shown = items.filter((x) => (filter === 'all' ? true : filter === 'upload' ? x.source === 'upload' : x.source === 'ai' && x.kind === filter));
  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    let n = 0;
    for (const f of Array.from(files)) if (await act(() => upload(f))) n++;
    setBusy(false);
    if (n) {
      toast(t('{n} Datei(en) hochgeladen', { n }));
      uploads.reload();
    }
    if (input.current) input.current.value = '';
  };
  pickRef.current = pick;
  const chips: [typeof filter, string][] = [
    ['all', t('Alle')],
    ['upload', t('Hochgeladen')],
    ['image', t('KI-Bilder')],
    ['video', t('KI-Videos')],
    ['audio', t('KI-Audio')],
  ];
  return (
    <div className={`drop-area${drop.over ? ' drop-over' : ''}`} {...drop.props} data-drop-hint={t('Loslassen zum Hochladen')} data-tour="library-drop">
      <div className="lib-bar">
        <div className="actions" role="group" aria-label={t('Filter')}>
          {chips.map(([k, label]) => (
            <button key={k} type="button" className={`chip${filter === k ? ' on' : ''}`} onClick={() => setFilter(k)}>
              {label}
            </button>
          ))}
        </div>
        <div className="actions">
          <button type="button" className="btn secondary" onClick={() => navigate('ki-studio')}>
            <ImageIcon size={15} /> {t('Mit KI erstellen')}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => input.current?.click()} data-tour="library-upload">
            <Upload size={15} /> {busy ? t('Lädt hoch …') : t('Hochladen')}
          </button>
          <input ref={input} type="file" hidden multiple accept="image/png,image/jpeg,image/gif,image/webp,application/pdf" onChange={(e) => void pick(e.target.files)} />
        </div>
      </div>
      {!shown.length ? (
        <Empty>{t('Noch nichts hier. Lade Bilder oder PDFs hoch oder erstelle Bilder und Videos im KI-Studio.')}</Empty>
      ) : (
        <div className="lib-grid">
          {shown.map((x) => (
            <figure key={x.key} className="lib-card">
              <a href={x.url} target="_blank" rel="noreferrer" className="lib-thumb">
                {x.kind === 'image' ? (
                  <img src={x.url} alt={x.name} loading="lazy" />
                ) : x.kind === 'video' ? (
                  <video src={x.url} muted preload="metadata" />
                ) : x.kind === 'audio' ? (
                  <audio src={x.url} controls preload="none" />
                ) : (
                  <FileText size={36} />
                )}
              </a>
              <figcaption>
                <span className="lib-name" title={x.name}>
                  {x.name}
                </span>
                <span className="lib-meta">
                  <Badge tone={x.source === 'ai' ? 'blue' : 'gray'}>{x.source === 'ai' ? t('KI') : t('Upload')}</Badge>
                  <Copy text={x.url} label={t('Link')} />
                </span>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
      <p className="muted small lib-drop-tip">{t('Tipp: Dateien einfach hierher ziehen und loslassen.')}</p>
    </div>
  );
}

// --- Websites: the template galleries -------------------------------------------------------------------------------

function WebsitesTab() {
  const t = useT('library');
  const [open, setOpen] = useState<false | 'website' | 'funnel'>(false);
  return (
    <>
      <div className="lib-cards">
        <button type="button" className="lib-choice" onClick={() => setOpen('website')}>
          <LayoutTemplate size={22} />
          <strong>{t('Website-Vorlagen')}</strong>
          <span className="muted small">{t('Fertige Websites für viele Branchen – aussuchen, Namen geben, anpassen.')}</span>
        </button>
        <button type="button" className="lib-choice" onClick={() => setOpen('funnel')}>
          <Package size={22} />
          <strong>{t('Funnel-Vorlagen')}</strong>
          <span className="muted small">{t('Seiten, die Besucher Schritt für Schritt zu Anfrage, Termin oder Kauf führen.')}</span>
        </button>
        <button type="button" className="lib-choice" onClick={() => navigate('funnels')}>
          <FileText size={22} />
          <strong>{t('Meine Websites')}</strong>
          <span className="muted small">{t('Alle Websites und Funnels dieses Kontos bearbeiten.')}</span>
        </button>
      </div>
      {open && (
        <Later>
          <TemplateGallery only={open} onClose={() => setOpen(false)} onApplied={(r) => (setOpen(false), navigate(`funnels/${r.id}`))} />
        </Later>
      )}
    </>
  );
}

// --- Snapshots (agency admins) ---------------------------------------------------------------------------------------

function SnapshotsTab() {
  const t = useT('library');
  return (
    <>
      <p className="muted lib-lead">{t('Snapshots sind fertige Pakete (Formulare, Automationen, Agenten, Websites …), die du in ein Konto lädst. Neue Snapshots legst du unter Agentur an.')}</p>
      <div className="lib-embed">
        <SnapshotTemplates />
      </div>
      <button type="button" className="btn secondary" onClick={() => navigate('agency')} style={{ marginTop: 12 }}>
        {t('Zur Agentur')}
      </button>
    </>
  );
}

// --- Brand kit ------------------------------------------------------------------------------------------------------

type Kit = {
  name: string;
  tagline: string;
  description: string;
  website: string;
  logo_url: string;
  logo_dark_url: string;
  icon_url: string;
  colors: { name: string; hex: string }[];
  heading_font: string;
  body_font: string;
  voice: string;
  audience: string;
  words_use: string;
  words_avoid: string;
  image_style: string;
  updated_at?: string;
};
type LogoKey = 'logo_url' | 'logo_dark_url' | 'icon_url';

// i18n-ignore (font names)
const FONTS = ['Inter', 'Roboto', 'Open Sans', 'Lato', 'Montserrat', 'Poppins', 'Raleway', 'Nunito', 'Playfair Display', 'Merriweather', 'Lora', 'Source Sans 3', 'Work Sans', 'DM Sans', 'Oswald'];

export function BrandKit() {
  const t = useT('library');
  const r = useLoad(() => api.get<{ kit: Kit; can_edit: boolean }>('/api/brand-kit'), []);
  const [k, setK] = useState<Kit | null>(null);
  const [saving, setSaving] = useState(false);
  const kit = k ?? r.data?.kit ?? null;
  if (!kit) return r.error ? <Empty>{String(r.error)}</Empty> : <Spinner />;
  const edit = !!r.data?.can_edit;
  const set = (p: Partial<Kit>) => setK({ ...kit, ...p });
  const dirty = k !== null;
  const save = async () => {
    setSaving(true);
    const res = await act(() => api.put<{ kit: Kit; can_edit: boolean }>('/api/brand-kit', kit), t('Brand-Kit gespeichert'));
    setSaving(false);
    if (res) {
      setK(null);
      r.setData(res);
    }
  };
  const logo = async (key: LogoKey, file?: File) => {
    if (!file) return;
    const u = await act(() => upload(file));
    if (u) set({ [key]: u.url } as Partial<Kit>);
  };
  const color = (i: number, p: Partial<{ name: string; hex: string }>) => set({ colors: kit.colors.map((c, j) => (j === i ? { ...c, ...p } : c)) });
  const logoField = (key: LogoKey, label: string) => (
    <Field label={label}>
      <div className={`lib-logo${key === 'logo_dark_url' ? ' dark' : ''}`}>{kit[key] ? <img src={kit[key]} alt={label} /> : <span className="muted small">{t('Noch keins')}</span>}</div>
      {edit && (
        <div className="actions" style={{ marginTop: 6 }}>
          <label className="btn secondary small">
            <Upload size={14} /> {t('Hochladen')}
            <input type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp" onChange={(e) => void logo(key, e.target.files?.[0])} />
          </label>
          {kit[key] && (
            <button type="button" className="btn ghost small" onClick={() => set({ [key]: '' } as Partial<Kit>)}>
              {t('Entfernen')}
            </button>
          )}
        </div>
      )}
    </Field>
  );
  return (
    <div className="lib-brand" data-tour="brand-kit">
      <p className="muted lib-lead">
        <Palette size={15} /> {t('Einmal festlegen, überall genutzt: Der KI-Assistent, die Website-KI und das KI-Studio halten sich an dein Brand-Kit – bei Texten, E-Mails, Posts, Websites und Bildern.')}
      </p>
      {!edit && <p className="small muted">{t('Nur Personen mit Zugriff auf die Einstellungen können das Brand-Kit ändern.')}</p>}
      <fieldset disabled={!edit} className="lib-brand-grid">
        <section className="card">
          <h3>{t('Marke')}</h3>
          <Field label={t('Markenname')}>
            <Input value={kit.name} onChange={(v) => set({ name: v })} />
          </Field>
          <Field label={t('Slogan')}>
            <Input value={kit.tagline} onChange={(v) => set({ tagline: v })} />
          </Field>
          <Field label={t('Worum es geht')} hint={t('Ein paar Sätze: was du anbietest und für wen.')}>
            <Textarea value={kit.description} onChange={(v) => set({ description: v })} rows={3} />
          </Field>
          <Field label={t('Website')}>
            <Input value={kit.website} onChange={(v) => set({ website: v })} placeholder="https://" />
          </Field>
        </section>
        <section className="card">
          <h3>{t('Logos')}</h3>
          <div className="grid3">
            {logoField('logo_url', t('Logo (hell)'))}
            {logoField('logo_dark_url', t('Logo (dunkel)'))}
            {logoField('icon_url', t('Icon'))}
          </div>
        </section>
        <section className="card">
          <h3>{t('Farben')}</h3>
          <div className="lib-colors">
            {kit.colors.map((c, i) => (
              <div key={i} className="lib-color">
                <input type="color" value={c.hex} onChange={(e) => color(i, { hex: e.target.value })} aria-label={t('Farbe')} />
                <Input value={c.name} onChange={(v) => color(i, { name: v })} placeholder={t('z. B. Hauptfarbe')} />
                <code>{c.hex}</code>
                {edit && (
                  <button type="button" className="btn ghost small" aria-label={t('Farbe entfernen')} onClick={() => set({ colors: kit.colors.filter((_, j) => j !== i) })}>
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
            {edit && kit.colors.length < 10 && (
              <button type="button" className="btn secondary small" onClick={() => set({ colors: [...kit.colors, { name: kit.colors.length ? '' : t('Hauptfarbe'), hex: '#2563eb' }] })}>
                <Plus size={14} /> {t('Farbe hinzufügen')}
              </button>
            )}
          </div>
        </section>
        <section className="card">
          <h3>{t('Schriften')}</h3>
          <datalist id="lib-fonts">
            {FONTS.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
          <div className="grid2">
            <Field label={t('Überschriften')}>
              <Input value={kit.heading_font} onChange={(v) => set({ heading_font: v })} list="lib-fonts" placeholder="Montserrat" /> {/* i18n-ignore (font name) */}
            </Field>
            <Field label={t('Fließtext')}>
              <Input value={kit.body_font} onChange={(v) => set({ body_font: v })} list="lib-fonts" placeholder="Inter" /> {/* i18n-ignore (font name) */}
            </Field>
          </div>
          {(kit.heading_font || kit.body_font) && (
            <div className="lib-font-sample">
              <strong style={{ fontFamily: kit.heading_font || undefined }}>{kit.name || t('Deine Überschrift')}</strong>
              <span style={{ fontFamily: kit.body_font || undefined }}>{kit.tagline || t('So sieht dein Fließtext aus.')}</span>
            </div>
          )}
        </section>
        <section className="card">
          <h3>{t('Tonalität')}</h3>
          <Field label={t('So klingt deine Marke')} hint={t('z. B. freundlich, direkt, ohne Fachchinesisch, per Du')}>
            <Textarea value={kit.voice} onChange={(v) => set({ voice: v })} rows={3} />
          </Field>
          <Field label={t('Zielgruppe')}>
            <Textarea value={kit.audience} onChange={(v) => set({ audience: v })} rows={2} />
          </Field>
          <div className="grid2">
            <Field label={t('Gern verwenden')}>
              <Textarea value={kit.words_use} onChange={(v) => set({ words_use: v })} rows={2} />
            </Field>
            <Field label={t('Nie verwenden')}>
              <Textarea value={kit.words_avoid} onChange={(v) => set({ words_avoid: v })} rows={2} />
            </Field>
          </div>
        </section>
        <section className="card">
          <h3>{t('Bildstil für KI-Bilder')}</h3>
          <Field label={t('Wie sollen Bilder aussehen?')} hint={t('z. B. helle Fotos mit natürlichem Licht, echte Menschen, viel Weißraum, keine Cartoons')}>
            <Textarea value={kit.image_style} onChange={(v) => set({ image_style: v })} rows={3} />
          </Field>
        </section>
      </fieldset>
      {edit && (
        <div className="lib-save">
          {kit.updated_at && !dirty && <span className="muted small">{t('Gespeichert')}</span>}
          <button type="button" className="btn" disabled={!dirty || saving} onClick={() => void save()} data-tour="brand-kit-save">
            {saving ? t('Speichert …') : t('Brand-Kit speichern')}
          </button>
        </div>
      )}
    </div>
  );
}
