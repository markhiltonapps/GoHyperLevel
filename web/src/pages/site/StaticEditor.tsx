import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../icons';
import { api, dt } from '../../api';
import { useT } from '../../i18n';
import { act, Check, confirmDialog, Empty, Field, Input, Link, navigate, PageHead, Select, Spinner, Tabs, Textarea, toast, useLoad } from '../../ui';
import { DomainBadge } from '../Agency';
import './sites-list.css';
import './static-editor.css';

type FileInfo = { path: string; type: string; size: number; views: number; updated_at: string; text: boolean; page: boolean };
type Version = { id: string; path: string; note: string; created_at: string; size: number; absent: boolean };
type Change = { summary: string; version_id: string; path: string; at: string };

/** "/about/index.html" → "/about" – the address a page is reached at. */
const prettyPath = (p: string) => p.replace(/\/index\.html$/, '').replace(/\.html$/, '') || '/';

/**
 * The editor of a copied website (server/modules/site-copy.ts). Mostly AI: pick a page, say what should change, see it in the live
 * preview, undo with one click. Beside that: the code of any text file, pictures, the version history and the site's settings.
 */
export function StaticSiteEditor({ funnel, reload, agents, serverIp, autoHttps }: { funnel: any; reload: () => void; agents: { id: string; name: string }[]; serverIp?: string; autoHttps: boolean }) {
  const t = useT('sites');
  const f = funnel;
  const files = useLoad(() => api.get<FileInfo[]>(`/api/static-sites/${f.id}/files`), [f.id]);
  const [tab, setTab] = useState('ai');
  const [path, setPath] = useState('/index.html');
  const [stamp, setStamp] = useState(0);
  const pages = (files.data ?? []).filter((x) => x.page);
  const cur = pages.find((p) => p.path === path) ?? pages[0];
  const pagePath = cur?.path ?? '/index.html';
  const previewUrl = `${f.url}${prettyPath(pagePath) === '/' ? '' : prettyPath(pagePath)}?__thumb=1&v=${stamp}`;
  const refresh = () => (setStamp(Date.now()), files.reload());

  return (
    <>
      <PageHead title={f.name} sub={<a href={f.url} target="_blank" rel="noreferrer">{f.url}</a>}>
        <a className="btn" href={f.url} target="_blank" rel="noreferrer">
          <Icon name="external" size={15} /> {t('Website ansehen')}
        </a>
        <Link to="funnels" className="btn secondary">
          {t('← Übersicht')}
        </Link>
      </PageHead>
      <Tabs
        tabs={[
          ['ai', t('Mit KI bearbeiten')],
          ['code', t('Code & Bilder')],
          ['versions', t('Versionen')],
          ['settings', t('Einstellungen & Domain')],
        ]}
        value={tab}
        onChange={setTab}
      />
      {!files.data ? (
        <Spinner />
      ) : tab === 'ai' ? (
        <AiEdit funnel={f} pages={pages} pagePath={pagePath} setPath={setPath} previewUrl={previewUrl} onChanged={refresh} />
      ) : tab === 'code' ? (
        <CodeEdit funnel={f} files={files.data} onChanged={refresh} />
      ) : tab === 'versions' ? (
        <Versions funnel={f} files={files.data} onChanged={refresh} />
      ) : (
        <StaticSettings funnel={f} reload={reload} agents={agents} serverIp={serverIp} autoHttps={autoHttps} />
      )}
    </>
  );
}

function AiEdit({ funnel, pages, pagePath, setPath, previewUrl, onChanged }: { funnel: any; pages: FileInfo[]; pagePath: string; setPath: (p: string) => void; previewUrl: string; onChanged: () => void }) {
  const t = useT('sites');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [changes, setChanges] = useState<Change[]>([]);
  const [width, setWidth] = useState<'desktop' | 'phone'>('desktop');
  const ideas = [t('Ändere die Telefonnummer überall auf …'), t('Schreibe die große Überschrift neu: …'), t('Ändere die Hauptfarbe der Knöpfe auf …'), t('Füge vor der Fußzeile einen Abschnitt mit Kundenstimmen hinzu'), t('Ersetze die Adresse und die Öffnungszeiten durch …')];

  const run = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const r = await act(() => api.post<{ changed: boolean; summary: string; version_id?: string; edits?: number }>(`/api/static-sites/${funnel.id}/ai`, { path: pagePath, instruction: text.trim() }));
      if (!r) return;
      if (r.changed && r.version_id) {
        setChanges((c) => [{ summary: r.summary, version_id: r.version_id!, path: pagePath, at: new Date().toISOString() }, ...c]);
        setText('');
        onChanged();
        toast(t('Geändert'));
      } else toast(r.summary || t('Nichts geändert'));
    } finally {
      setBusy(false);
    }
  };
  const undo = async (c: Change) => {
    if (await act(() => api.post(`/api/static-sites/${funnel.id}/versions/${c.version_id}/restore`), t('Rückgängig gemacht'))) {
      setChanges((list) => list.filter((x) => x !== c));
      onChanged();
    }
  };

  return (
    <div className="se-layout">
      <div className="se-side card">
        {pages.length > 1 && (
          <Field label={t('Seite')}>
            <Select value={pagePath} onChange={setPath} aria={t('Seite')} options={pages.map((p) => [p.path, prettyPath(p.path)] as [string, string])} />
          </Field>
        )}
        <Field label={t('Was soll sich ändern?')}>
          <Textarea
            value={text}
            onChange={setText}
            rows={5}
            placeholder={t('z. B. „Ändere die Überschrift auf … und mach den Knopf grün“')}
            onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && run()}
            disabled={busy}
          />
        </Field>
        <button className="btn ai" onClick={run} disabled={busy || !text.trim()} data-tour="static-ai-run">
          {busy ? (
            <>
              <span className="ab-spin">
                <Icon name="refresh" size={15} />
              </span>{' '}
              {t('Die KI arbeitet …')}
            </>
          ) : (
            <>
              <Icon name="ai" size={15} /> {t('Änderung umsetzen')}
            </>
          )}
        </button>
        <div className="se-ideas">
          <span className="muted small">{t('Ideen:')}</span>
          {ideas.map((i) => (
            <button key={i} type="button" className="ab-folder" onClick={() => setText(i)}>
              {i}
            </button>
          ))}
        </div>
        {changes.length > 0 && (
          <div className="se-changes">
            <strong className="small">{t('Änderungen in dieser Sitzung')}</strong>
            {changes.map((c) => (
              <div key={c.version_id} className="se-change">
                <span className="small">
                  {c.summary} <span className="muted">· {prettyPath(c.path)}</span>
                </span>
                <button className="btn small secondary" onClick={() => undo(c)}>
                  <Icon name="undo" size={13} /> {t('Rückgängig')}
                </button>
              </div>
            ))}
          </div>
        )}
        <p className="muted small" style={{ marginBottom: 0 }}>
          {t('Jede Änderung wird als Version gespeichert – unter „Versionen“ lässt sich jeder Stand wiederherstellen.')}
        </p>
      </div>
      <div className="se-preview">
        <div className="se-preview-bar">
          <span className="muted small">{prettyPath(pagePath)}</span>
          <span className="ab-top-gap" />
          <span className="ab-viewswitch" role="group" aria-label={t('Ansicht')}>
            <button className={width === 'desktop' ? 'cur' : ''} onClick={() => setWidth('desktop')} aria-pressed={width === 'desktop'}>
              {t('Desktop')}
            </button>
            <button className={width === 'phone' ? 'cur' : ''} onClick={() => setWidth('phone')} aria-pressed={width === 'phone'}>
              {t('Handy')}
            </button>
          </span>
        </div>
        <div className={`se-frame ${width}`}>
          <iframe key={previewUrl} src={previewUrl} title={t('Vorschau')} sandbox="allow-scripts allow-popups" />
        </div>
      </div>
    </div>
  );
}

function CodeEdit({ funnel, files, onChanged }: { funnel: any; files: FileInfo[]; onChanged: () => void }) {
  const t = useT('sites');
  const textFiles = files.filter((x) => x.text);
  const images = files.filter((x) => x.type.startsWith('image/'));
  const [path, setPath] = useState(textFiles.find((x) => x.path === '/index.html')?.path ?? textFiles[0]?.path ?? '');
  const doc = useLoad(() => (path ? api.get<{ text: string | null }>(`/api/static-sites/${funnel.id}/file?path=${encodeURIComponent(path)}`) : Promise.resolve({ text: '' })), [path]);
  const [draft, setDraft] = useState<string | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState('');
  useEffect(() => setDraft(null), [path]);
  const value = draft ?? doc.data?.text ?? '';

  const save = async () => {
    if (draft === null) return;
    if (await act(() => api.put(`/api/static-sites/${funnel.id}/file`, { path, text: draft, note: 'Code bearbeitet' }), t('Gespeichert'))) { // i18n-ignore – stored note, shown translated in Versions
      setDraft(null);
      doc.reload();
      onChanged();
    }
  };
  const sendImage = async (file: File, to: string) => {
    if (file.size > 15 * 1024 * 1024) return toast(t('Die Datei ist zu groß (höchstens 15 MB)'));
    const data = await new Promise<string>((ok, fail) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result));
      r.onerror = fail;
      r.readAsDataURL(file);
    });
    const dest = to || `/images/${file.name.replace(/[^\w.-]+/g, '-')}`;
    if (await act(() => api.put(`/api/static-sites/${funnel.id}/file`, { path: dest, base64: data, note: 'Bild hochgeladen' }), t('Bild gespeichert: {path}', { path: dest }))) onChanged(); // i18n-ignore – stored note
  };

  return (
    <div className="se-code">
      <div className="card">
        <div className="row" style={{ alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <div style={{ minWidth: 260 }}>
            <Select value={path} onChange={async (v) => (draft === null || (await confirmDialog(t('Ungespeicherte Änderungen verwerfen?')))) && setPath(v)} aria={t('Datei')} options={textFiles.map((x) => [x.path, x.path] as [string, string])} />
          </div>
          <span className="ab-top-gap" />
          <button className="btn" onClick={save} disabled={draft === null}>
            {t('Speichern')}
          </button>
        </div>
        {doc.loading && !doc.data ? <Spinner /> : <textarea className="mono se-textarea" value={value} onChange={(e) => setDraft(e.target.value)} spellCheck={false} aria-label={t('Code')} />}
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>{t('Bilder')}</h3>
        <p className="muted small">{t('Ein Bild ersetzen: gleiches Bild anklicken und eine neue Datei wählen – die Seiten zeigen danach das neue Bild. Neue Bilder landen unter /images/.')}</p>
        <input
          ref={upload}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void sendImage(file, target);
            e.target.value = '';
          }}
        />
        <div className="se-images">
          {images.map((x) => (
            <button key={x.path} type="button" className="se-image" title={t('{path} ersetzen', { path: x.path })} onClick={() => (setTarget(x.path), upload.current?.click())}>
              <img src={`${funnel.url}${x.path}?__thumb=1`} alt="" loading="lazy" />
              <span className="small">{x.path.split('/').pop()}</span>
            </button>
          ))}
          <button type="button" className="se-image add" onClick={() => (setTarget(''), upload.current?.click())}>
            <Icon name="upload" size={20} />
            <span className="small">{t('Neues Bild hochladen')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function Versions({ funnel, files, onChanged }: { funnel: any; files: FileInfo[]; onChanged: () => void }) {
  const t = useT('sites');
  const [path, setPath] = useState('');
  const list = useLoad(() => api.get<Version[]>(`/api/static-sites/${funnel.id}/versions${path ? `?path=${encodeURIComponent(path)}` : ''}`), [path]);
  const options = useMemo(() => [['', t('Alle Dateien')] as [string, string], ...files.map((x) => [x.path, x.path] as [string, string])], [files, t]);
  // The notes are stored in the source language (server/modules/site-copy.ts and the code editor above).
  const notes: Record<string, string> = { Bearbeitet: t('Bearbeitet'), 'Code bearbeitet': t('Code bearbeitet'), 'Bild hochgeladen': t('Bild hochgeladen'), Gelöscht: t('Gelöscht'), 'Vor dem Zurücksetzen': t('Vor dem Zurücksetzen') };
  const noteText = (n: string) => (n.startsWith('KI: ') ? t('KI: {text}', { text: n.slice(4) }) : (notes[n] ?? n));
  const restore = async (v: Version) => {
    if (!((await confirmDialog(t('{path} auf den Stand vom {date} zurücksetzen?', { path: v.path, date: dt(v.created_at) }))))) return;
    if (await act(() => api.post(`/api/static-sites/${funnel.id}/versions/${v.id}/restore`), t('Wiederhergestellt'))) (list.reload(), onChanged());
  };
  return (
    <div className="card" style={{ maxWidth: 900 }}>
      <div style={{ maxWidth: 320, marginBottom: 10 }}>
        <Select value={path} onChange={setPath} aria={t('Datei')} options={options} />
      </div>
      {!list.data ? (
        <Spinner />
      ) : !list.data.length ? (
        <Empty>{t('Noch keine Änderungen – jede Änderung wird hier als Version festgehalten.')}</Empty>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>{t('Datei')}</th>
              <th>{t('Stand vor der Änderung')}</th>
              <th>{t('Zeit')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.data.map((v) => (
              <tr key={v.id}>
                <td className="mono small">{v.path}</td>
                <td className="small">{v.absent ? t('(Datei gab es noch nicht)') : noteText(v.note)}</td>
                <td className="small muted">{dt(v.created_at)}</td>
                <td style={{ textAlign: 'right' }}>
                  <button className="btn small secondary" onClick={() => restore(v)}>
                    <Icon name="history" size={13} /> {t('Wiederherstellen')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function StaticSettings({ funnel, reload, agents, serverIp, autoHttps }: { funnel: any; reload: () => void; agents: { id: string; name: string }[]; serverIp?: string; autoHttps: boolean }) {
  const t = useT('sites');
  const [f, setF] = useState(funnel);
  useEffect(() => setF(funnel), [funnel]);
  const s = f.settings ?? {};
  const save = (patch: any) => act(() => api.patch(`/api/funnels/${f.id}`, patch), t('Gespeichert')).then(() => reload());
  const recopy = async () => {
    if (!((await confirmDialog(t('Die Website noch einmal von {url} kopieren? Änderungen, die hier gemacht wurden, werden dabei überschrieben.', { url: s.copied_from }))))) return;
    if (await act(() => api.post('/api/site-copy', { urls: [s.copied_from], replace_chat: true }), t('Wird neu kopiert – in einer Minute fertig'))) setTimeout(reload, 8000);
  };
  return (
    <div className="card" style={{ maxWidth: 760 }}>
      <Field label="Name">
        <Input value={f.name} onChange={(v) => setF({ ...f, name: v })} onBlur={() => save({ name: f.name })} />
      </Field>
      <Field label={t('Pfad')} hint={`${location.origin}/p/${f.slug}`}>
        <Input value={f.slug} onChange={(v) => setF({ ...f, slug: v })} onBlur={() => save({ slug: f.slug })} />
      </Field>
      <Field
        tour="funnel-domain"
        label={t('Eigene Domain')}
        hint={
          <>
            {t('Beim Domain-Anbieter einen A-Record für')} <code>@</code> {t('und')} <code>www</code> {t('auf')} <code>{serverIp || t('die Server-IP')}</code>
            {t(' setzen.')} {autoHttps ? t('HTTPS richtet sich danach in wenigen Minuten von selbst ein.') : t('Danach die Domain im Proxy eintragen (README „Eigene Domains“).')}
          </>
        }
      >
        <Input value={f.domain} onChange={(v) => setF({ ...f, domain: v })} onBlur={() => save({ domain: f.domain ?? '' })} placeholder={t('meine-seite.de')} />
      </Field>
      {f.domain && (
        <p style={{ marginTop: -6 }}>
          <DomainBadge status={f.domain_status} /> <span className="muted small">{f.domain_status?.message}</span>
        </p>
      )}
      <Check checked={!!s.chat_widget} onChange={(v) => save({ settings: { chat_widget: v } })} label={t('Live-Chat anzeigen (einschalten unter Einstellungen → Live-Chat)')} />
      {!!s.chat_widget && agents.length > 1 && (
        <Field label={t('KI-Agent dieser Website')} hint={t('Eigene Agenten anlegen unter KI-Agenten (Menü links).')}>
          <Select value={s.chat_agent_id || 'main'} onChange={(v) => save({ settings: { chat_agent_id: v === 'main' ? '' : v } })} aria={t('KI-Agent dieser Website')} options={agents.map((a) => [a.id, a.name] as [string, string])} />
        </Field>
      )}
      <Check checked={!!s.noindex} onChange={(v) => save({ settings: { noindex: v } })} label={t('Ganze Website vor Google verbergen (z. B. während des Aufbaus)')} />
      {s.copied_from && (
        <p className="muted small">
          {t('Kopiert von')} <a href={s.copied_from} target="_blank" rel="noreferrer">{s.copied_from}</a>
          {s.copied_at && ` · ${dt(s.copied_at)}`}
        </p>
      )}
      <div className="actions">
        {s.copied_from && (
          <button className="btn secondary" onClick={recopy}>
            <Icon name="refresh" size={15} /> {t('Neu vom Original kopieren')}
          </button>
        )}
        <button className="btn danger" onClick={async () => ((await confirmDialog(t('„{name}“ mit allen Seiten löschen?', { name: f.name })))) && (await act(() => api.del(`/api/funnels/${f.id}`))) && navigate('funnels')}>
          {t('Löschen')}
        </button>
      </div>
    </div>
  );
}
