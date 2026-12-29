import { useEffect, useState } from 'react';
import { Icon, type IconName } from '../../icons';
import { api } from '../../api';
import { useT } from '../../i18n';
import { act, Check, Field, Input, Modal, navigate, Select, Textarea, toast } from '../../ui';
import './sites-list.css';

/**
 * "Create New Website": one popup with the ways to start – build with AI, build a funnel (the template gallery showing funnels only),
 * start from a template, copy an existing website (any public address, e.g. a site from another page builder), or start blank. Copying runs in the background on the server
 * (server/modules/site-copy.ts); the dialog shows each site's progress and opens the copy when it is ready.
 */
export function CreateWebsiteModal({ onClose, onAi, onTemplate, onFunnel, onCopy, onBlank }: { onClose: () => void; onAi: () => void; onTemplate: () => void; onFunnel: () => void; onCopy: () => void; onBlank: () => void }) {
  const t = useT('sites');
  const choices: { icon: IconName; title: string; text: string; go: () => void; tour: string; tone?: string }[] = [
    { icon: 'ai', title: t('Mit KI erstellen'), text: t('Beschreibe das Unternehmen – die KI baut die ganze Website mit Texten und Bildern.'), go: onAi, tour: 'site-create-ai', tone: 'ai' },
    { icon: 'funnels', title: t('Funnel bauen'), text: t('Eine Seitenfolge mit einem Ziel: Leads sammeln, Termine buchen, Webinar-Anmeldungen oder Verkäufe. Vorlage wählen, Texte anpassen, fertig.'), go: onFunnel, tour: 'site-create-funnel', tone: 'funnel' },
    { icon: 'website', title: t('Aus Vorlage starten'), text: t('Eine fertige Vorlage aussuchen und anpassen.'), go: onTemplate, tour: 'site-create-template' },
    { icon: 'copy', title: t('Bestehende Website kopieren'), text: t('Adresse einfügen – die Website wird Seite für Seite genau so übernommen, wie sie ist.'), go: onCopy, tour: 'site-create-copy' },
    { icon: 'plus', title: t('Leer anfangen'), text: t('Mit einer leeren Website oder einem Funnel beginnen.'), go: onBlank, tour: 'site-create-blank' },
  ];
  return (
    <Modal title={t('Neue Website erstellen')} onClose={onClose} wide>
      <div className="sl-choices">
        {choices.map((c) => (
          <button key={c.tour} type="button" className={`sl-choice${c.tone ? ` ${c.tone}` : ''}`} data-tour={c.tour} onClick={c.go}>
            <span className="sl-choice-icon">
              <Icon name={c.icon} size={22} />
            </span>
            <strong>{c.title}</strong>
            <span className="muted small">{c.text}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

interface CopyItem {
  url: string;
  status: 'queued' | 'copying' | 'done' | 'failed';
  funnel_id?: string;
  name?: string;
  pages: number;
  files: number;
  updated?: boolean;
  skipped?: number;
  error?: string;
}
interface CopyJob {
  id: string;
  items: CopyItem[];
  started_at: string;
  finished_at?: string;
}

/** Copy one or more websites by address; shows the progress of this job until every site is copied. */
/**
 * Copy websites by address. With `refresh` (the "Update all copies" button) it starts right away with the addresses of the
 * copies – the server matches each address to its copy and replaces that copy's files (docs/sites.md#copied-websites).
 */
export function CopySiteModal({ folders, folder, refresh, onClose, onDone }: { folders: { id: string; name: string }[]; folder?: string | null; refresh?: string[]; onClose: () => void; onDone: () => void }) {
  const t = useT('sites');
  const [urls, setUrls] = useState((refresh ?? []).join('\n'));
  const [folderId, setFolderId] = useState(folder || '');
  const [replaceChat, setReplaceChat] = useState(true);
  const [job, setJob] = useState<CopyJob | null>(null);
  const running = !!job && !job.finished_at;

  useEffect(() => {
    if (!job || job.finished_at) return;
    const timer = setInterval(async () => {
      const all = await api.get<CopyJob[]>('/api/site-copy/jobs').catch(() => null);
      const mine = all?.find((j) => j.id === job.id);
      if (!mine) return;
      setJob(mine);
      if (mine.finished_at) onDone();
    }, 1500);
    return () => clearInterval(timer);
  }, [job, onDone]);

  const start = async () => {
    const list = urls
      .split(/[\s,]+/)
      .map((u) => u.trim())
      .filter(Boolean);
    if (!list.length) return toast(t('Bitte mindestens eine Adresse angeben'));
    const r = await act(() => api.post<CopyJob>('/api/site-copy', { urls: list, folder_id: folderId || null, replace_chat: replaceChat }));
    if (r) setJob(r);
  };
  useEffect(() => {
    if (refresh?.length) void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when opened for a refresh
  }, []);

  const done = job?.items.filter((i) => i.status === 'done').length ?? 0;
  const status = (i: CopyItem) =>
    i.status === 'done' ? (i.updated ? t('aktualisiert') : t('fertig')) : i.status === 'failed' ? t('fehlgeschlagen') : i.status === 'copying' ? t('wird kopiert …') : t('wartet');

  return (
    <Modal
      title={refresh ? t('Kopien vom Original aktualisieren') : t('Bestehende Website kopieren')}
      onClose={onClose}
      wide
      footer={
        job ? (
          <button className="btn" onClick={onClose}>
            {running ? t('Im Hintergrund weiterlaufen lassen') : t('Fertig')}
          </button>
        ) : (
          <button className="btn" onClick={start} data-tour="site-copy-start">
            <Icon name="copy" size={15} /> {t('Kopieren')}
          </button>
        )
      }
    >
      {!job ? (
        <>
          <p className="muted" style={{ marginTop: 0 }}>
            {t('Füge die Adresse der Website ein – mehrere Adressen gehen auch, eine pro Zeile. Seiten, Bilder, Schriften und Styles werden kopiert; die Kopie sieht genauso aus wie das Original. Ist die Adresse schon kopiert, wird die Kopie aktualisiert.')}
          </p>
          <Field label={t('Adressen der Websites')}>
            <Textarea value={urls} onChange={setUrls} rows={6} placeholder={'https://example.com\nhttps://another-site.com'} autoFocus /> {/* i18n-ignore */}
          </Field>
          {folders.length > 0 && (
            <Field label={t('Ordner')}>
              <Select value={folderId} onChange={setFolderId} aria={t('Ordner')} options={[['', t('Ohne Ordner')], ...folders.map((f) => [f.id, f.name] as [string, string])]} />
            </Field>
          )}
          <Check checked={replaceChat} onChange={setReplaceChat} label={t('Das Chat-Widget der alten Plattform durch meinen KI-Agenten ersetzen')} />
          <p className="muted small">{t('Bis zu 200 Adressen auf einmal, 60 Seiten und 500 Dateien pro Website. Kopiere nur Websites, die dir gehören oder die du verwenden darfst.')}</p>
        </>
      ) : (
        <>
          <p style={{ marginTop: 0 }}>
            <strong>{refresh ? t('{done} von {n} Websites aktualisiert', { done, n: job.items.length }) : t('{done} von {n} Websites kopiert', { done, n: job.items.length })}</strong>
            {running && <span className="muted"> · {t('Du kannst dieses Fenster schließen, das Kopieren läuft weiter.')}</span>}
          </p>
          <div className="sl-copy-list">
            {job.items.map((i) => (
              <div key={i.url} className={`sl-copy-row ${i.status}`}>
                <span className="sl-copy-dot" aria-hidden="true" />
                <div className="sl-copy-main">
                  <strong>{i.name || i.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</strong>
                  <span className="muted small">
                    {status(i)}
                    {(i.status === 'copying' || i.status === 'done') && ` · ${t.plural(i.pages, { one: '{n} Seite', other: '{n} Seiten' })} · ${t.plural(i.files, { one: '{n} Datei', other: '{n} Dateien' })}`}
                    {i.error && ` · ${i.error}`}
                  </span>
                </div>
                {i.status === 'done' && i.funnel_id && (
                  <button className="btn small secondary" onClick={() => (onClose(), navigate(`funnels/${i.funnel_id}`))}>
                    {t('Öffnen')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}

/** New folder / rename folder. */
export function FolderNameModal({ title, initial = '', onClose, onSave }: { title: string; initial?: string; onClose: () => void; onSave: (name: string) => Promise<unknown> }) {
  const t = useT('sites');
  const [name, setName] = useState(initial);
  const save = async () => {
    if (!name.trim()) return;
    await onSave(name.trim());
    onClose();
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <button className="btn" onClick={save} disabled={!name.trim()}>
          {t('Speichern')}
        </button>
      }
    >
      <Field label="Name">
        <Input value={name} onChange={setName} maxLength={80} autoFocus onKeyDown={(e) => e.key === 'Enter' && save()} placeholder={t('z. B. Kunden-Demos')} />
      </Field>
    </Modal>
  );
}

/** The funnel types of "Create a funnel" (server/modules/funnel-flows.ts ARCHETYPE_STEPS) with the pages each one starts with. */
const FUNNEL_TYPES: { key: string; icon: IconName; title: string; text: string; steps: string[] }[] = [
  { key: 'leadmagnet', icon: 'email', title: 'Lead-Magnet', text: 'E-Mail-Adressen sammeln mit einem kostenlosen Leitfaden, einer Checkliste oder einem Rabatt.', steps: ['Eintragung', 'Danke'] },
  { key: 'booking', icon: 'calendars', title: 'Termin buchen', text: 'Besucher buchen ein Erstgespräch oder eine Beratung.', steps: ['Landingpage', 'Termin buchen', 'Danke'] },
  { key: 'webinar', icon: 'webinar', title: 'Webinar', text: 'Anmeldungen für ein Live-Training oder Webinar.', steps: ['Webinar-Anmeldung', 'Danke'] },
  { key: 'tripwire', icon: 'cart', title: 'Kleines Angebot mit Zusatzangebot', text: 'Ein günstiges Produkt verkaufen, danach ein Zusatzangebot und eine kleinere Alternative.', steps: ['Verkaufsseite', 'Zusatzangebot', 'Alternativangebot', 'Danke'] },
  { key: 'vsl', icon: 'play', title: 'Video-Verkaufsseite', text: 'Ein Video erklärt das Angebot, darunter der Kauf-Button.', steps: ['Verkaufsseite', 'Danke'] },
  { key: 'blank', icon: 'plus', title: 'Leer', text: 'Eine Seite und eine Danke-Seite – den Rest baust du selbst.', steps: ['Landingpage', 'Danke'] },
];

/**
 * "Create a funnel" (docs/sites.md#funnel-builder): name, where it lives (a new funnel site or inside an existing website), the type,
 * and – when the type needs it – the form, calendar or products. The funnel starts as a draft that visitors can't see; the steps
 * editor (site/Flow.tsx) opens next.
 */
export function CreateFunnelModal({ sites, siteId, folder, onClose, onCreated, onTemplates }: { sites: { id: string; name: string; kind: string }[]; siteId?: string; folder?: string | null; onClose: () => void; onCreated: (r: { funnel_id: string; flow: any }) => void; onTemplates?: () => void }) {
  const t = useT('sites');
  const [name, setName] = useState('');
  const [where, setWhere] = useState<'new' | 'existing'>(siteId ? 'existing' : 'new');
  const [site, setSite] = useState(siteId ?? '');
  const [type, setType] = useState('leadmagnet');
  const [formId, setFormId] = useState('new');
  const [calendar, setCalendar] = useState('');
  const [product, setProduct] = useState('');
  const [upsell, setUpsell] = useState('');
  const [downsell, setDownsell] = useState('');
  const [busy, setBusy] = useState(false);
  const [lists, setLists] = useState<{ forms: any[]; calendars: any[]; products: any[] }>({ forms: [], calendars: [], products: [] });
  useEffect(() => {
    void Promise.all([api.get<any[]>('/api/forms').catch(() => []), api.get<any[]>('/api/calendars').catch(() => []), api.get<any[]>('/api/products').catch(() => [])]).then(([forms, calendars, products]) =>
      setLists({ forms: forms.filter((f: any) => f.kind !== 'survey'), calendars, products }),
    );
  }, []);
  const chosen = FUNNEL_TYPES.find((x) => x.key === type)!;
  const later = t('– später wählen –');
  const productOptions = [['', later] as [string, string], ...lists.products.map((p: any) => [p.id, p.name] as [string, string])];
  const websites = sites.filter((s) => s.kind !== 'static');
  const ready = !!name.trim() && (where === 'new' || !!site);

  const create = async () => {
    if (!ready || busy) return;
    setBusy(true);
    const r = await act(() =>
      api.post<{ funnel_id: string; flow: any }>('/api/funnel-flows', {
        name: name.trim(),
        archetype: type,
        site_id: where === 'existing' ? site : undefined,
        folder_id: where === 'new' ? folder || undefined : undefined,
        form_id: ['leadmagnet', 'webinar'].includes(type) ? formId : undefined,
        calendar_slug: type === 'booking' ? calendar || undefined : undefined,
        product_id: ['tripwire', 'vsl'].includes(type) ? product || undefined : undefined,
        upsell_product_id: type === 'tripwire' ? upsell || undefined : undefined,
        downsell_product_id: type === 'tripwire' ? downsell || undefined : undefined,
      }),
    );
    setBusy(false);
    if (r) {
      toast(t('Funnel angelegt – als Entwurf, für Besucher noch unsichtbar.'));
      onCreated(r);
    }
  };

  return (
    <Modal
      title={t('Funnel erstellen')}
      onClose={onClose}
      wide
      footer={
        <>
          {onTemplates && (
            <button className="btn ghost" onClick={onTemplates}>
              {t('Lieber eine fertige Funnel-Vorlage')}
            </button>
          )}
          <button className="btn" onClick={create} disabled={!ready || busy} data-tour="funnel-create">
            <Icon name="funnels" size={15} /> {busy ? t('Wird angelegt …') : t('Funnel erstellen')}
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        {t('Ein Funnel ist eine kurze Folge von Seiten mit einem Ziel. Du wählst die Art, NeatoOS legt die Seiten an und verbindet sie. Danach passt du die Texte an und veröffentlichst.')}
      </p>
      <Field label={t('Name des Funnels')}>
        <Input value={name} onChange={setName} maxLength={120} autoFocus placeholder={t('z. B. Kostenlose Checkliste')} />
      </Field>
      <Field label={t('Wo soll er hin?')}>
        <div className="row" role="radiogroup" aria-label={t('Wo soll er hin?')}>
          <button type="button" role="radio" aria-checked={where === 'new'} className={`btn small ${where === 'new' ? '' : 'secondary'}`} onClick={() => setWhere('new')}>
            {t('Neue Funnel-Website')}
          </button>
          <button type="button" role="radio" aria-checked={where === 'existing'} className={`btn small ${where === 'existing' ? '' : 'secondary'}`} onClick={() => setWhere('existing')} disabled={!websites.length}>
            {t('In eine bestehende Website')}
          </button>
        </div>
      </Field>
      {where === 'existing' && (
        <Field label={t('Website')} hint={t('Die Seiten kommen dazu, die Website selbst bleibt, wie sie ist.')}>
          <Select value={site} onChange={setSite} aria={t('Website')} placeholder={t('Website wählen …')} options={websites.map((s) => [s.id, s.name] as [string, string])} />
        </Field>
      )}
      <div className="field">
        <span className="label">{t('Art des Funnels')}</span>
        <div className="sl-choices ff-types" role="radiogroup" aria-label={t('Art des Funnels')}>
          {FUNNEL_TYPES.map((x) => (
            <button key={x.key} type="button" role="radio" aria-checked={type === x.key} className={`sl-choice${type === x.key ? ' on' : ''}`} onClick={() => setType(x.key)} data-tour={`funnel-type-${x.key}`}>
              <span className="sl-choice-icon">
                <Icon name={x.icon} size={20} />
              </span>
              <strong>{t(x.title)}</strong>
              <span className="muted small">{t(x.text)}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="ff-steps" aria-label={t('Seiten des Funnels')}>
        {chosen.steps.map((s, i) => (
          <span key={s}>
            {i > 0 && <span className="ff-arrow" aria-hidden="true">→</span>}
            <span className="ff-chip">{t(s)}</span>
          </span>
        ))}
      </p>
      {['leadmagnet', 'webinar'].includes(type) && (
        <Field label={t('Formular')} hint={t('Das Formular sammelt Name und E-Mail. Nach dem Absenden geht es zur nächsten Seite.')}>
          <Select value={formId} onChange={setFormId} aria={t('Formular')} options={[['new', t('Neues Formular anlegen (Vorname, E-Mail)')], ...lists.forms.map((f: any) => [f.id, f.name] as [string, string])]} />
        </Field>
      )}
      {type === 'booking' && (
        <Field label={t('Kalender')} hint={lists.calendars.length ? undefined : t('Noch kein Kalender – du kannst ihn später unter Kalender anlegen und hier wählen.')}>
          <Select value={calendar} onChange={setCalendar} aria={t('Kalender')} options={[['', later], ...lists.calendars.map((c: any) => [c.slug, c.name] as [string, string])]} />
        </Field>
      )}
      {['tripwire', 'vsl'].includes(type) && (
        <div className={type === 'tripwire' ? 'grid3' : ''}>
          <Field label={t('Produkt')}>
            <Select value={product} onChange={setProduct} aria={t('Produkt')} options={productOptions} />
          </Field>
          {type === 'tripwire' && (
            <>
              <Field label={t('Zusatzangebot')}>
                <Select value={upsell} onChange={setUpsell} aria={t('Zusatzangebot')} options={productOptions} />
              </Field>
              <Field label={t('Alternativangebot')}>
                <Select value={downsell} onChange={setDownsell} aria={t('Alternativangebot')} options={productOptions} />
              </Field>
            </>
          )}
        </div>
      )}
      {['tripwire', 'vsl'].includes(type) && !lists.products.length && <p className="muted small">{t('Noch keine Produkte – lege sie unter Zahlungen → Produkte an und wähle sie danach in den Funnel-Schritten.')}</p>}
      <p className="ff-note">
        <Icon name="eye" size={15} /> {t('Der Funnel startet als Entwurf: Besucher sehen ihn erst, wenn du ihn veröffentlichst. Mit dem Testlink probierst du ihn vorher aus – Käufe werden dabei nur simuliert.')}
      </p>
    </Modal>
  );
}
