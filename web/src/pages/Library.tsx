import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Download, ExternalLink, File as FileIcon, FileArchive, Folder as FolderIcon, FolderInput, FolderPlus, LayoutGrid, Link2, MoreHorizontal, List as ListIcon, FileAudio, FileCode, FileImage, FileSpreadsheet, FileText, FileVideo, Image as ImageIcon, LayoutTemplate, Package, Palette, Pencil, Plus, Presentation, Trash2, Upload } from 'lucide-react';
import { ago, api } from '../api';
import { useT } from '../i18n';
import { useSession } from '../session';
import { Badge, Copy, Empty, Field, Input, Modal, PageHead, Spinner, Tabs, Textarea, act, confirmDialog, navigate, toast, toastError, useFileDrop, useLoad, promptDialog } from '../ui';
import { Later, lazyPages } from '../lazy';
import { postBytes, sizeLabel, type OfficeFileRow } from './office-kit';
import { EmailGallery } from './EmailGallery';
import { Menu } from './CollabKit';
import { SnapshotTemplates } from './SnapshotTemplates';
import './library.css';

const { TemplateGallery } = lazyPages(() => import('./site/Templates'), 'TemplateGallery');

/**
 * Library: the sub-account's assets in one place – files of any type (Office documents plus the library file store,
 * modules/library-files.ts), media (uploads, AI Studio results, audio and video), website and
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
        {tab === 'files' && <FilesTab />}
        {tab === 'media' && <MediaTab />}
        {tab === 'websites' && <WebsitesTab />}
        {tab === 'emails' && <EmailGallery />}
        {tab === 'snapshots' && admin && <SnapshotsTab />}
        {tab === 'brand' && <BrandKit />}
      </div>
    </div>
  );
}

// --- Files: every file of the account, any type ---------------------------------------------------------------------

type LibFile = { id: string; name: string; mime: string; kind: 'image' | 'audio' | 'video' | 'pdf' | 'document' | 'other'; size: number; created_by_name: string; created_at: string; url: string };
type Listing = { files: LibFile[]; used: number; quota: number; max_file: number };
type Folder = { id: string; name: string; count: number };
type FolderListing = { folders: Folder[]; placement: Record<string, string> };
const VIEW_KEY = 'pghl.library.view';
const DRAG_TYPE = 'application/x-pghl-library';
type Row = { key: string; name: string; size: number; when: string; who: string; icon: ReactElement; typeLabel: string; office?: OfficeFileRow; lib?: LibFile };

const OFFICE_MAX = 25 * 1024 * 1024;
const OFFICE_EXT = ['docx', 'xlsx', 'pptx', 'pdf'] as const;
const extOf = (name: string) => (/\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1] ?? '').toLowerCase();

/** Word, Excel, PowerPoint and PDF go to Office (editable, with versions); anything else – or bigger than Office takes – to the file store. */
async function storeFile(f: File): Promise<{ office?: OfficeFileRow; lib?: LibFile }> {
  const ext = extOf(f.name);
  if ((OFFICE_EXT as readonly string[]).includes(ext) && f.size <= OFFICE_MAX) return { office: await postBytes<OfficeFileRow>('/api/office/files', f, { name: f.name, kind: ext }) };
  return { lib: await postBytes<LibFile>('/api/library-files', f, { name: f.name }) };
}

function iconFor(kind: string, ext: string) {
  if (ext === 'docx' || ext === 'doc' || ext === 'odt' || ext === 'rtf' || ext === 'txt' || ext === 'md') return <FileText size={18} className="lib-ic doc" />;
  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv' || ext === 'ods') return <FileSpreadsheet size={18} className="lib-ic sheet" />;
  if (ext === 'pptx' || ext === 'ppt' || ext === 'odp' || ext === 'key') return <Presentation size={18} className="lib-ic slides" />;
  if (ext === 'zip' || ext === 'rar' || ext === '7z' || ext === 'gz') return <FileArchive size={18} className="lib-ic" />;
  if (ext === 'html' || ext === 'htm' || ext === 'css' || ext === 'js' || ext === 'json' || ext === 'xml') return <FileCode size={18} className="lib-ic code" />;
  if (kind === 'image') return <FileImage size={18} className="lib-ic media" />;
  if (kind === 'audio') return <FileAudio size={18} className="lib-ic media" />;
  if (kind === 'video') return <FileVideo size={18} className="lib-ic media" />;
  if (kind === 'pdf') return <FileText size={18} className="lib-ic pdf" />;
  return <FileIcon size={18} className="lib-ic" />;
}

type ImportJob = { running: boolean; total: number; done: number; imported: number; skipped: number; failed: number; bytes: number; errors: { path: string; error: string }[] };
type ImportItem = { path: string; url: string; size?: number };

/** Import a file list (JSON: path + download link per file) – e.g. a library moved from another platform. modules/library-files.ts. */
function ImportDialog({ onClose }: { onClose: () => void }) {
  const t = useT('library');
  const [items, setItems] = useState<ImportItem[] | null>(null);
  const [job, setJob] = useState<ImportJob | null>(null);
  const [busy, setBusy] = useState(false);
  const pickerRef = useRef<HTMLInputElement>(null);
  // An import that is already running (started earlier, or in another tab) shows its progress right away.
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      const r = await api.get<{ job: ImportJob | null }>('/api/library-files/import').catch(() => null);
      if (stop) return;
      if (r?.job) setJob(r.job);
      if (r?.job?.running) setTimeout(() => void tick(), 2000);
    };
    void tick();
    return () => {
      stop = true;
    };
  }, [busy]);
  const read = async (f: File | undefined) => {
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      const list: ImportItem[] = (Array.isArray(j) ? j : j?.items ?? []).filter((x: any) => x && typeof x.path === 'string' && typeof x.url === 'string');
      if (!list.length) throw new Error(t('In der Datei steht keine Datei mit Pfad und Download-Link.'));
      setItems(list);
      setJob(null);
    } catch (e) {
      toastError(e instanceof SyntaxError ? new Error(t('Das ist keine gültige Dateiliste (JSON).')) : e);
    }
  };
  const start = async () => {
    if (!items) return;
    const r = await act(() => api.post<{ job: ImportJob }>('/api/library-files/import', { items }));
    if (r) (setJob(r.job), setItems(null), setBusy((b) => !b));
  };
  const known: Record<string, string> = {
    'Download-Link abgelaufen': t('Download-Link abgelaufen'),
    'Dateiname fehlt': t('Dateiname fehlt'),
    'Datei ist leer': t('Datei ist leer'),
    'Speicher der Bibliothek ist voll': t('Speicher der Bibliothek ist voll'),
    'Antwort zu groß': t('Datei ist größer als erlaubt'),
    'Zeitüberschreitung': t('Zeitüberschreitung'),
  };
  const importError = (msg: string) => known[msg] ?? msg;
  const total = items?.reduce((n, it) => n + (Number(it.size) || 0), 0) ?? 0;
  const pct = job && job.total ? Math.round((job.done / job.total) * 100) : 0;
  return (
    <Modal
      title={t('Dateiliste importieren')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn secondary" onClick={onClose}>
            {job?.running ? t('Im Hintergrund weiterlaufen lassen') : t('Schließen')}
          </button>
          {items && (
            <button type="button" className="btn" onClick={() => void start()}>
              <Download size={15} /> {t('{n} Dateien importieren', { n: items.length })}
            </button>
          )}
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        {t('Holt viele Dateien auf einmal in die Bibliothek – zum Beispiel deine Bibliothek aus einem früheren System. Die Liste (JSON) nennt pro Datei ihren Ordnerpfad und einen Download-Link; die Ordner werden hier angelegt. Dateien, die schon importiert wurden, werden übersprungen.')}
      </p>
      {!job?.running && (
        <div style={{ margin: '12px 0' }}>
          <button type="button" className="btn secondary" onClick={() => pickerRef.current?.click()}>
            <Upload size={15} /> {t('Liste auswählen')}
          </button>
          <input ref={pickerRef} type="file" hidden accept=".json,application/json" onChange={(e) => void read(e.target.files?.[0])} aria-label={t('Liste auswählen')} />
          {items && (
            <span className="muted" style={{ marginLeft: 10 }}>
              {t('{n} Dateien', { n: items.length })}
              {total > 0 && ` · ${sizeLabel(total)}`}
            </span>
          )}
        </div>
      )}
      {job && (
        <div className="lib-import" aria-live="polite">
          <div className="lib-import-bar">
            <span style={{ width: `${pct}%` }} />
          </div>
          <p>
            {job.running ? t('Importiert … {done} von {total}', { done: job.done, total: job.total }) : t('Fertig: {imported} importiert, {skipped} schon da, {failed} fehlgeschlagen', { imported: job.imported, skipped: job.skipped, failed: job.failed })}
            {job.bytes > 0 && <span className="muted"> · {sizeLabel(job.bytes)}</span>}
          </p>
          {job.errors.length > 0 && (
            <details>
              <summary>{t('Fehlgeschlagen ({n})', { n: job.failed })}</summary>
              <ul className="lib-import-errors">
                {job.errors.map((e) => (
                  <li key={e.path}>
                    <code>{e.path}</code> – {importError(e.error)}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {!job.running && job.failed > 0 && <p className="muted">{t('Abgelaufene Links? Hol dir eine neue Liste und importiere sie noch einmal – nur die fehlenden Dateien werden geladen.')}</p>}
        </div>
      )}
    </Modal>
  );
}

function FilesTab() {
  const t = useT('library');
  const session = useSession();
  const canImport = session.user.role === 'admin' || !session.user.permissions || session.user.permissions.includes('settings');
  const [importing, setImporting] = useState(false);
  const [moving, setMoving] = useState<Row | null>(null);
  const [merging, setMerging] = useState<Folder | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const pickRef = useRef<(files: FileList | null) => Promise<void>>(async () => {});
  const drop = useFileDrop((files) => void pickRef.current(files), !busy);
  const office = useLoad(() => api.get<OfficeFileRow[]>('/api/office/files').catch(() => [] as OfficeFileRow[]), []);
  const lib = useLoad(() => api.get<Listing>('/api/library-files'), []);
  // Folders (one level): '' = all files; the grid shows pictures and videos as previews (remembered in this browser).
  const folders = useLoad(() => api.get<FolderListing>('/api/library-folders').catch(() => ({ folders: [], placement: {} }) as FolderListing), []);
  const [folder, setFolder] = useState('');
  const [view, setViewState] = useState<'list' | 'grid'>(() => (localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list'));
  const [dropOn, setDropOn] = useState<string | null>(null);
  if ((office.loading && !office.data) || (lib.loading && !lib.data)) return <Spinner />;
  const reload = () => (office.reload(), lib.reload(), folders.reload());
  const setView = (v: 'list' | 'grid') => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* private mode: only for this visit */
    }
  };
  const fl = folders.data ?? { folders: [], placement: {} };
  const current = fl.folders.find((f) => f.id === folder);
  const moveTo = async (keys: string[], target: string) => {
    if (!keys.length) return;
    const r = await act(() => api.put<FolderListing & { moved: number }>('/api/library-folders/place', { keys, folder: target }));
    if (r) {
      folders.reload();
      const name = fl.folders.find((f) => f.id === target)?.name;
      toast(name ? t('In „{name}“ verschoben', { name }) : t('Aus dem Ordner genommen'));
    }
  };
  const newFolder = async () => {
    const name = (await promptDialog(t('Name des neuen Ordners'), { confirm: t('Ordner anlegen') }))?.trim();
    if (!name) return;
    const f = await act(() => api.post<Folder>('/api/library-folders', { name }));
    if (f) (folders.reload(), setFolder(f.id));
  };
  const renameFolder = async (f: Folder) => {
    const name = (await promptDialog(t('Neuer Name'), { value: f.name }))?.trim();
    if (name && name !== f.name && (await act(() => api.patch(`/api/library-folders/${f.id}`, { name })))) folders.reload();
  };
  const deleteFolder = async (f: Folder) => {
    if (!(await confirmDialog(t('Ordner „{name}“ löschen? Die Dateien darin bleiben erhalten und stehen dann unter „Alle Dateien“.', { name: f.name })))) return;
    if (await act(() => api.del(`/api/library-folders/${f.id}`))) (setFolder(''), folders.reload());
  };
  // Two folders with the same kind of files become one: the files move over, the emptied folder goes.
  const mergeFolder = async (from: Folder, into: Folder) => {
    setMerging(null);
    const r = await act(() => api.post<{ moved: number }>(`/api/library-folders/${from.id}/merge`, { into: into.id }));
    if (r) (toast(t('„{from}“ ist jetzt in „{into}“.', { from: from.name, into: into.name })), setFolder(into.id), folders.reload());
  };
  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files);
    let n = 0;
    let last: OfficeFileRow | undefined;
    const keys: string[] = [];
    for (const [i, f] of list.entries()) {
      setBusy(list.length > 1 ? t('Lädt hoch … ({i} von {n})', { i: i + 1, n: list.length }) : t('Lädt hoch …'));
      try {
        const r = await storeFile(f);
        last = r.office ?? last;
        keys.push(r.lib ? `l-${r.lib.id}` : `o-${r.office!.id}`);
        n++;
      } catch (e) {
        toastError(e);
      }
    }
    // uploaded while a folder is open: into that folder
    if (folder && keys.length) await api.put('/api/library-folders/place', { keys, folder }).catch(toastError);
    setBusy('');
    if (input.current) input.current.value = '';
    if (n) toast(t('{n} Datei(en) hochgeladen', { n }));
    reload();
    if (n === 1 && list.length === 1 && last) navigate(`office/${last.id}`);
  };
  pickRef.current = pick;
  const create = async (kind: 'docx' | 'xlsx' | 'pptx') => {
    const name = { docx: t('Neues Dokument'), xlsx: t('Neue Tabelle'), pptx: t('Neue Präsentation') }[kind];
    const r = await act(() => api.post<OfficeFileRow>('/api/office/files', { kind, name }));
    if (r) navigate(`office/${r.id}`);
  };
  const rename = async (f: LibFile) => {
    const name = (await promptDialog(t('Neuer Name'), { value: f.name }))?.trim();
    if (name && name !== f.name && (await act(() => api.patch(`/api/library-files/${f.id}`, { name })))) lib.reload();
  };
  const remove = async (r: Row) => {
    if (!(await confirmDialog(t('„{name}“ löschen?', { name: r.name })))) return;
    const ok = r.lib ? await act(() => api.del(`/api/library-files/${r.lib!.id}`)) : await act(() => api.del(`/api/office/files/${r.office!.id}`));
    if (ok) reload();
  };
  const OFFICE_LABEL: Record<string, string> = { docx: t('Word'), xlsx: t('Excel'), pptx: t('PowerPoint'), pdf: t('PDF') };
  const rows: Row[] = [
    ...(office.data ?? []).map((o) => ({ key: `o-${o.id}`, name: o.name, size: o.size, when: o.updated_at ?? o.created_at, who: o.updated_by_name || o.created_by_name, icon: iconFor(o.kind === 'pdf' ? 'pdf' : 'document', o.kind), typeLabel: OFFICE_LABEL[o.kind] ?? o.kind, office: o })),
    ...(lib.data?.files ?? []).map((f) => ({ key: `l-${f.id}`, name: f.name, size: f.size, when: f.created_at, who: f.created_by_name, icon: iconFor(f.kind, extOf(f.name)), typeLabel: extOf(f.name).toUpperCase() || t('Datei'), lib: f })),
  ].sort((a, b) => String(b.when).localeCompare(String(a.when)));
  const needle = q.trim().toLowerCase();
  const inFolder = folder ? rows.filter((r) => fl.placement[r.key] === folder) : rows;
  const shown = needle ? inFolder.filter((r) => r.name.toLowerCase().includes(needle)) : inFolder;
  const drag = (r: Row) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(DRAG_TYPE, r.key);
      e.dataTransfer.effectAllowed = 'move';
    },
  });
  const dropTarget = (target: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.stopPropagation();
      setDropOn(target);
    },
    onDragLeave: () => setDropOn(null),
    onDrop: (e: React.DragEvent) => {
      const key = e.dataTransfer.getData(DRAG_TYPE);
      if (!key) return;
      e.preventDefault();
      e.stopPropagation();
      setDropOn(null);
      void moveTo([key], target);
    },
  });
  const moveSelect = (r: Row) =>
    fl.folders.length > 0 && (
      <select className="lib-move" value={fl.placement[r.key] ?? ''} onChange={(e) => void moveTo([r.key], e.target.value)} aria-label={t('In Ordner verschieben')} title={t('In Ordner verschieben')}>
        <option value="">{t('Kein Ordner')}</option>
        {fl.folders.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
    );
  const openRow = (r: Row) => (r.office ? () => navigate(`office/${r.office!.id}`) : undefined);
  /** The actions of a preview tile, behind one "⋯" (the tile itself stays picture, name and size). */
  const tileMenu = (r: Row) => (
    <Menu
      title={t('Aktionen')}
      className="btn ghost small lib-tile-more"
      trigger={<MoreHorizontal size={16} />}
      items={[
        { label: r.office ? t('Öffnen und bearbeiten') : t('Öffnen'), icon: <ExternalLink size={15} />, onClick: () => (r.office ? navigate(`office/${r.office.id}`) : window.open(r.lib!.url, '_blank', 'noopener')) },
        { label: t('Link kopieren'), icon: <Link2 size={15} />, hidden: !r.lib, onClick: () => void navigator.clipboard?.writeText(r.lib!.url).then(() => toast(t('Link kopiert'))) },
        { label: t('Herunterladen'), icon: <Download size={15} />, hidden: !r.lib, href: r.lib?.url },
        { label: t('Umbenennen'), icon: <Pencil size={15} />, hidden: !r.lib, onClick: () => void rename(r.lib!) },
        { label: t('In Ordner verschieben …'), icon: <FolderInput size={15} />, hidden: !fl.folders.length, onClick: () => setMoving(r) },
        { sep: true, label: '' },
        { label: t('Löschen'), icon: <Trash2 size={15} />, danger: true, onClick: () => void remove(r) },
      ]}
    />
  );
  const l = lib.data;
  return (
    <div className={`drop-area${drop.over ? ' drop-over' : ''}`} {...drop.props} data-drop-hint={t('Loslassen zum Hochladen')} data-tour="library-files-drop">
      {importing && <ImportDialog onClose={() => (setImporting(false), reload())} />}
      {moving && (
        <Modal title={t('In Ordner verschieben')} onClose={() => setMoving(null)}>
          <p className="muted" style={{ marginTop: 0 }}>{moving.name}</p>
          <div className="lib-move-list">
            {[{ id: '', name: t('Kein Ordner') }, ...fl.folders].map((f) => (
              <button key={f.id || 'none'} type="button" className={`btn secondary${(fl.placement[moving.key] ?? '') === f.id ? ' on' : ''}`} onClick={() => (void moveTo([moving.key], f.id), setMoving(null))}>
                <FolderIcon size={15} /> {f.name}
              </button>
            ))}
          </div>
        </Modal>
      )}
      {merging && (
        <Modal title={t('Ordner zusammenführen')} onClose={() => setMerging(null)}>
          <p className="muted" style={{ marginTop: 0 }}>{t('Die Dateien aus „{name}“ kommen in den Ordner, den du wählst. Danach ist „{name}“ weg – Dateien werden nicht gelöscht.', { name: merging.name })}</p>
          <div className="lib-move-list">
            {fl.folders
              .filter((f) => f.id !== merging.id)
              .map((f) => (
                <button key={f.id} type="button" className="btn secondary" onClick={() => void mergeFolder(merging, f)}>
                  <FolderIcon size={15} /> {f.name}
                </button>
              ))}
          </div>
        </Modal>
      )}
      <div className="lib-bar">
        <input type="search" className="lib-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Dateien suchen …')} aria-label={t('Dateien suchen …')} />
        <div className="actions">
          <button type="button" className="btn secondary" onClick={() => void create('docx')}>
            <FileText size={15} /> {t('Dokument')}
          </button>
          <button type="button" className="btn secondary" onClick={() => void create('xlsx')}>
            <FileSpreadsheet size={15} /> {t('Tabelle')}
          </button>
          <button type="button" className="btn secondary" onClick={() => void create('pptx')}>
            <Presentation size={15} /> {t('Präsentation')}
          </button>
          <button type="button" className="btn" disabled={!!busy} onClick={() => input.current?.click()} data-tour="library-files-upload">
            <Upload size={15} /> {busy || t('Hochladen')}
          </button>
          <input ref={input} type="file" hidden multiple onChange={(e) => void pick(e.target.files)} aria-label={t('Hochladen')} />
          {canImport && (
            <button type="button" className="btn secondary" onClick={() => setImporting(true)} data-tour="library-import">
              <Package size={15} /> {t('Dateiliste importieren')}
            </button>
          )}
          <div className="seg lib-view" role="group" aria-label={t('Ansicht')}>
            <button type="button" className={`btn ghost small${view === 'list' ? ' on' : ''}`} aria-pressed={view === 'list'} onClick={() => setView('list')} title={t('Liste')} aria-label={t('Liste')}>
              <ListIcon size={15} />
            </button>
            <button type="button" className={`btn ghost small${view === 'grid' ? ' on' : ''}`} aria-pressed={view === 'grid'} onClick={() => setView('grid')} title={t('Vorschaubilder')} aria-label={t('Vorschaubilder')}>
              <LayoutGrid size={15} />
            </button>
          </div>
        </div>
      </div>
      <div className="lib-folders" role="tablist" aria-label={t('Ordner')} data-tour="library-folders">
        <button type="button" role="tab" aria-selected={!folder} className={`chip lib-folder${!folder ? ' on' : ''}${dropOn === '' ? ' drop' : ''}`} onClick={() => setFolder('')} {...dropTarget('')}>
          {t('Alle Dateien')} <span className="muted">{rows.length}</span>
        </button>
        {fl.folders.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={folder === f.id} className={`chip lib-folder${folder === f.id ? ' on' : ''}${dropOn === f.id ? ' drop' : ''}`} onClick={() => setFolder(f.id)} {...dropTarget(f.id)}>
            <FolderIcon size={14} /> {f.name} <span className="muted">{rows.filter((r) => fl.placement[r.key] === f.id).length}</span>
          </button>
        ))}
        <button type="button" className="btn ghost small" onClick={() => void newFolder()}>
          <FolderPlus size={14} /> {t('Neuer Ordner')}
        </button>
        {current && (
          <>
            <button type="button" className="btn ghost small" onClick={() => void renameFolder(current)} title={t('Ordner umbenennen')}>
              <Pencil size={13} /> {t('Umbenennen')}
            </button>
            {fl.folders.length > 1 && (
              <button type="button" className="btn ghost small" onClick={() => setMerging(current)} title={t('Ordner zusammenführen')}>
                <FolderInput size={13} /> {t('Zusammenführen mit …')}
              </button>
            )}
            <button type="button" className="btn ghost small" onClick={() => void deleteFolder(current)} title={t('Ordner löschen')}>
              <Trash2 size={13} /> {t('Ordner löschen')}
            </button>
          </>
        )}
        {fl.folders.length > 0 && <span className="muted small lib-folder-tip">{t('Tipp: Dateien auf einen Ordner ziehen.')}</span>}
      </div>
      {!shown.length ? (
        <Empty>{needle ? t('Keine passenden Dateien.') : t('Noch keine Dateien. Zieh beliebige Dateien hierher – Musik, Videos, Bilder, PDFs, Word, Excel, Webseiten, ZIP … – oder klick auf „Hochladen“.')}</Empty>
      ) : view === 'grid' ? (
        <div className="lib-grid lib-file-grid">
          {shown.map((r) => (
            <figure key={r.key} className="lib-card" {...drag(r)}>
              {r.lib ? (
                <a className="lib-thumb" href={r.lib.url} target="_blank" rel="noreferrer" aria-label={r.name}>
                  {r.lib.kind === 'image' ? (
                    <img src={r.lib.url} alt="" loading="lazy" draggable={false} />
                  ) : r.lib.kind === 'video' ? (
                    <video src={`${r.lib.url}#t=0.5`} preload="metadata" muted playsInline />
                  ) : (
                    <span className="lib-thumb-ic">{r.icon}</span>
                  )}
                </a>
              ) : (
                <button type="button" className="lib-thumb" onClick={openRow(r)} aria-label={r.name}>
                  <span className="lib-thumb-ic">{r.icon}</span>
                </button>
              )}
              <figcaption>
                <span className="lib-card-name" title={r.name}>
                  {r.name}
                </span>
                {r.lib?.kind === 'audio' && <audio src={r.lib.url} controls preload="none" />}
                <span className="lib-card-foot">
                  <span className="muted small lib-card-meta">
                    {r.typeLabel} · {sizeLabel(r.size)} · {ago(r.when)}
                  </span>
                  {tileMenu(r)}
                </span>
              </figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <div className="lib-table-wrap">
          <table className="lib-table">
            <thead>
              <tr>
                <th>{t('Name')}</th>
                <th className="lib-hide-sm">{t('Art')}</th>
                <th className="lib-hide-sm">{t('Größe')}</th>
                <th className="lib-hide-sm">{t('Geändert')}</th>
                <th aria-label={t('Aktionen')} />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} {...drag(r)}>
                  <td>
                    {r.office ? (
                      <button type="button" className="lib-file-name" onClick={() => navigate(`office/${r.office!.id}`)}>
                        {r.icon} <span>{r.name}</span>
                      </button>
                    ) : (
                      <a className="lib-file-name" href={r.lib!.url} target="_blank" rel="noreferrer">
                        {r.icon} <span>{r.name}</span>
                      </a>
                    )}
                    {r.lib?.kind === 'audio' && <audio className="lib-inline-audio" src={r.lib.url} controls preload="none" />}
                  </td>
                  <td className="lib-hide-sm">
                    <Badge tone={r.office ? 'blue' : 'gray'}>{r.typeLabel}</Badge>
                  </td>
                  <td className="lib-hide-sm muted small">{sizeLabel(r.size)}</td>
                  <td className="lib-hide-sm muted small">
                    {ago(r.when)} {r.who && <span>· {r.who}</span>}
                  </td>
                  <td className="lib-row-actions">
                    {r.office ? (
                      <button type="button" className="btn ghost small" onClick={() => navigate(`office/${r.office!.id}`)} title={t('Öffnen und bearbeiten')}>
                        <ExternalLink size={14} /> <span className="lib-hide-sm">{t('Öffnen')}</span>
                      </button>
                    ) : (
                      <>
                        <Copy text={r.lib!.url} label={t('Link')} />
                        <a className="btn ghost small lib-hide-sm" href={r.lib!.url} download={r.lib!.name} title={t('Herunterladen')} aria-label={t('Herunterladen')}>
                          <Download size={14} />
                        </a>
                        <button type="button" className="btn ghost small lib-hide-sm" onClick={() => void rename(r.lib!)} title={t('Umbenennen')} aria-label={t('Umbenennen')}>
                          <Pencil size={14} />
                        </button>
                      </>
                    )}
                    {moveSelect(r)}
                    <button type="button" className="btn ghost small" onClick={() => void remove(r)} title={t('Löschen')} aria-label={t('Löschen')}>
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small lib-drop-tip">
        {t('Jede Art von Datei ist erlaubt (bis {max} pro Datei). Word, Excel, PowerPoint und PDF kannst du direkt im Browser bearbeiten; Webseiten (HTML) und andere Dateien werden zum Herunterladen gespeichert.', { max: sizeLabel(l?.max_file ?? 0) })}
        {l && <> {t('Belegt: {used} von {quota}.', { used: sizeLabel(l.used), quota: sizeLabel(l.quota) })}</>}
      </p>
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

/** Website images (PNG, JPG, GIF, WebP, PDF up to 8 MB) go to the uploads the page editors use; audio, video and the rest to the file store. */
async function upload(file: File): Promise<{ url: string }> {
  if (/^(image\/(png|jpeg|gif|webp)|application\/pdf)$/.test(file.type) && file.size <= 8 * 1024 * 1024) {
    const data = await readDataUrl(file);
    return api.post<{ url: string }>('/api/uploads', { name: file.name, data });
  }
  return postBytes<{ url: string }>('/api/library-files', file, { name: file.name });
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
  const lib = useLoad(() => api.get<Listing>('/api/library-files').catch(() => null), []);
  if ((uploads.loading && !uploads.data) || (jobs.loading && !jobs.data) || (lib.loading && !lib.data)) return <Spinner />;
  const items: Item[] = [
    ...(uploads.data ?? []).map((u) => ({ key: `u-${u.id}`, kind: kindOf(String(u.mime)), name: String(u.name), url: String(u.url), when: String(u.created_at), source: 'upload' as const })),
    ...(lib.data?.files ?? []).filter((f) => f.kind === 'image' || f.kind === 'audio' || f.kind === 'video').map((f) => ({ key: `l-${f.id}`, kind: kindOf(f.mime), name: f.name, url: f.url, when: f.created_at, source: 'upload' as const })),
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
      lib.reload();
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
          <input ref={input} type="file" hidden multiple accept="image/*,audio/*,video/*,application/pdf" onChange={(e) => void pick(e.target.files)} />
        </div>
      </div>
      {!shown.length ? (
        <Empty>{t('Noch nichts hier. Lade Bilder, Musik oder Videos hoch oder erstelle welche im KI-Studio.')}</Empty>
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
