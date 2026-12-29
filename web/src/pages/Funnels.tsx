import { Suspense, useState, type ReactNode } from 'react';
import { Icon } from '../icons';
import { lazyPages } from '../lazy';
import { api, dt } from '../api';
import { useSession } from '../session';
import { DomainBadge } from './Agency';
import { BlogTab } from './Blog';
import { AbTestTab, useRunningTests } from './AbTests';
import { act, ActionMenu, Badge, Check, confirmDialog, Empty, Field, Input, Link, Modal, navigate, PageHead, Select, Spinner, Stat, Tabs, Textarea, tileLink, toast, useLoad } from '../ui';
import { QrButton } from '../QrCode';
import { useT } from '../i18n';
import { MoreFields, useSimple } from '../areas/fields';
import './agents.css';
import './site/sites-list.css';

// The page editor, the design, collections, redirects, statistics, accessibility check and the template gallery load as their own chunks
// (web/src/pages/site): none of it is part of the first download.
const { SiteEditor } = lazyPages(() => import('./site/Editor'), 'SiteEditor');
const { DesignTab } = lazyPages(() => import('./site/Design'), 'DesignTab');
const { CmsTab } = lazyPages(() => import('./site/Cms'), 'CmsTab');
const { RedirectsTab } = lazyPages(() => import('./site/Redirects'), 'RedirectsTab');
const { A11yTab } = lazyPages(() => import('./site/A11y'), 'A11yTab');
const { AnalyticsTab } = lazyPages(() => import('./site/Analytics'), 'AnalyticsTab');
const { TemplateGallery } = lazyPages(() => import('./site/Templates'), 'TemplateGallery');
// Funnel & Website AI: "Mit KI erstellen" and the banner of an unpublished AI draft (docs/site-ai.md).
const { SiteAiCreate } = lazyPages(() => import('./site/AiCreate'), 'SiteAiCreate');
const { SiteAiDraftBanner } = lazyPages(() => import('./site/AiPanel'), 'SiteAiDraftBanner');
// "Create New Website" (four ways to start), copying existing websites by address, folder names (docs/sites.md#websites-list).
const { CreateWebsiteModal, CopySiteModal, FolderNameModal, CreateFunnelModal } = lazyPages(() => import('./site/SiteCreate'), 'CreateWebsiteModal', 'CopySiteModal', 'FolderNameModal', 'CreateFunnelModal');
// Funnel builder: the steps of a funnel, where each page leads, draft/publish (docs/sites.md#funnel-builder).
const { FlowTab } = lazyPages(() => import('./site/Flow'), 'FlowTab');
// The editor of a copied website: live preview, AI changes, code, versions (docs/sites.md#copied-websites).
const { StaticSiteEditor } = lazyPages(() => import('./site/StaticEditor'), 'StaticSiteEditor');
// SEO-Check, structured data, password protection, URL text and own fonts (docs/sites.md#seo-check).
const { SiteSeoTab, SiteFonts } = lazyPages(() => import('./SiteSeo'), 'SiteSeoTab', 'SiteFonts');

const Later = ({ children }: { children: ReactNode }) => <Suspense fallback={<Spinner />}>{children}</Suspense>;

/** `endpoints` lets other editors reuse the builder (A/B variants); `extra` replaces the live link. */
function PageBuilder(props: { page: any; funnel: any; onSaved: () => void; endpoints?: { save: string; preview: string }; extra?: ReactNode; focusBlock?: string }) {
  return (
    <Later>
      <SiteEditor {...props} />
    </Later>
  );
}

export function FunnelEditor({ id }: { id: string }) {
  const t = useT('sites');
  const session = useSession();
  const funnel = useLoad(() => api.get(`/api/funnels/${id}`), [id]);
  const chatAgents = useLoad(() => api.get<{ agents: { id: string; name: string }[] }>('/api/chat-agents').catch(() => ({ agents: [] })), []);
  const domainInfo = useLoad(() => api.get('/api/domain-info'), []);
  const [pageId, setPageId] = useState('');
  const [tab, setTab] = useState(() => {
    const q = new URLSearchParams(location.search).get('tab') ?? '';
    return ['flow', 'blog', 'design', 'cms', 'redirects', 'stats', 'a11y', 'seo', 'settings'].includes(q) ? q : 'pages';
  });
  const [focusBlock, setFocusBlock] = useState('');
  const [newPage, setNewPage] = useState('');
  const [pageTab, setPageTab] = useState('content');
  const testing = useRunningTests(id);
  const simple = useSimple();
  if (!funnel.data) return <Spinner />;
  const f = funnel.data;
  // A copied website is edited file by file: live preview, AI changes, code and versions (site/StaticEditor.tsx).
  if (f.kind === 'static')
    return (
      <Later>
        <StaticSiteEditor funnel={f} reload={funnel.reload} agents={chatAgents.data?.agents ?? []} serverIp={domainInfo.data?.server_ip} autoHttps={!!domainInfo.data?.agent} />
      </Later>
    );
  const page = f.pages.find((p: any) => p.id === pageId) ?? f.pages[0];
  const s = f.settings ?? {};
  const saveSettings = (patch: any) => act(() => api.patch(`/api/funnels/${id}`, patch), t('Gespeichert')).then(() => funnel.reload());

  return (
    <>
      <PageHead title={f.name} sub={<a href={f.url} target="_blank" rel="noreferrer">{f.url}</a>}>
        <QrButton url={f.url} title={t('Funnel {name}', { name: f.name })} />
        <Link to="funnels" className="btn secondary">
          {t('← Übersicht')}
        </Link>
      </PageHead>
      <Later>
        <SiteAiDraftBanner funnelId={id} />
      </Later>
      <Tabs
        tabs={[
          ...(f.kind === 'funnel' || (s.flows?.length ?? 0) > 0 ? [['flow', t('Funnel-Schritte')] as [string, string]] : []),
          ['pages', t('Seiten')],
          ['design', t('Design')],
          ...(f.kind === 'website' ? [['blog', t('Blog')] as [string, string], ['cms', t('Inhalte (CMS)')] as [string, string], ['redirects', t('Weiterleitungen')] as [string, string]] : []),
          ['stats', t('Statistik')],
          ['a11y', t('Barrierefreiheit')],
          ['seo', t('SEO & Zugang')],
          ['settings', t('Einstellungen & Domain')],
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'flow' && (
        <Later>
          <FlowTab
            funnel={f}
            onChanged={funnel.reload}
            onOpenPage={(pid) => {
              setPageId(pid);
              setPageTab('content');
              setTab('pages');
            }}
          />
        </Later>
      )}
      {tab === 'blog' && <BlogTab funnel={f} />}
      {tab === 'design' && (
        <Later>
          <DesignTab funnel={f} onSaved={funnel.reload} />
          <SiteFonts funnelId={f.id} />
        </Later>
      )}
      {tab === 'seo' && (
        <Later>
          <SiteSeoTab funnel={f} />
        </Later>
      )}
      {tab === 'cms' && (
        <Later>
          <CmsTab funnel={f} onChanged={funnel.reload} />
        </Later>
      )}
      {tab === 'redirects' && (
        <Later>
          <RedirectsTab funnel={f} />
        </Later>
      )}
      {tab === 'stats' && (
        <Later>
          <AnalyticsTab funnel={f} />
        </Later>
      )}
      {tab === 'a11y' && (
        <Later>
          <A11yTab
            funnel={f}
            onChanged={funnel.reload}
            onOpenPage={(pid, blockId) => {
              setPageId(pid);
              setFocusBlock(blockId ?? '');
              setPageTab('content');
              setTab('pages');
            }}
          />
        </Later>
      )}
      {tab === 'pages' && (
        <>
          <div className="row" style={{ marginBottom: 12, alignItems: 'center' }} data-tour="funnel-pages">
            {f.pages.map((p: any, i: number) => (
              <button key={p.id} className={`btn small ${p.id === page?.id ? '' : 'secondary'}`} onClick={() => setPageId(p.id)}>
                {i + 1}. {p.name} <span style={{ fontWeight: 400 }}>({t.plural(p.views, { other: '{n} Aufrufe' })})</span>
                {testing.has(p.id) && <span className="ab-dot" title={t('A/B-Test läuft')}>{t('A/B')}</span>}
              </button>
            ))}
            <div style={{ width: 180 }}>
              <Input value={newPage} onChange={setNewPage} placeholder={t('Neue Seite…')} />
            </div>
            <button
              className="btn small secondary"
              disabled={!newPage}
              onClick={async () => {
                const p = await act(() => api.post(`/api/funnels/${id}/pages`, { name: newPage }));
                if (p) {
                  setNewPage('');
                  await funnel.reload();
                  setPageId(p.id);
                }
              }}
            >
              {t('+ Seite')}
            </button>
            {page && f.pages.length > 1 && (
              <button className="btn small ghost" onClick={async () => (await confirmDialog(t('Seite „{name}“ löschen?', { name: page.name }))) && (await act(() => api.del(`/api/funnel-pages/${page.id}`))) && (setPageId(''), funnel.reload())}>
                {t('Seite löschen')}
              </button>
            )}
          </div>
          {page && (
            <div className="row" style={{ marginBottom: 12, alignItems: 'center' }}>
              <span className="muted">{t('Pfad:')}</span>
              <div style={{ width: 200 }}>
                <Input
                  value={page.slug}
                  aria-label={t('Pfad der Seite')}
                  onChange={(v) => funnel.setData({ ...f, pages: f.pages.map((p: any) => (p.id === page.id ? { ...p, slug: v } : p)) })}
                  onBlur={() => act(() => api.patch(`/api/funnel-pages/${page.id}`, { slug: page.slug })).then(() => funnel.reload())}
                />
              </div>
              <span className="muted small">{page.url}</span>
              <QrButton url={page.url} title={t('Seite {name}', { name: page.name ?? page.title ?? '' }).trim()} />
            </div>
          )}
          {page && <Tabs tabs={[['content', t('Inhalt')], ['ab', testing.has(page.id) ? `${t('A/B-Test')} ●` : t('A/B-Test')]]} value={pageTab} onChange={setPageTab} />}
          {page && pageTab === 'ab' ? (
            <AbTestTab
              page={page}
              funnel={f}
              onPageChanged={funnel.reload}
              renderEditor={(variant, back) => (
                <PageBuilder
                  page={variant}
                  funnel={f}
                  onSaved={() => {}}
                  endpoints={{ save: `/api/ab-variants/${variant.id}`, preview: `/api/ab-variants/${variant.id}/preview` }}
                  extra={
                    <button className="btn secondary" onClick={back}>
                      {t('← Zurück zum Test')}
                    </button>
                  }
                />
              )}
            />
          ) : page ? (
            <PageBuilder page={page} funnel={f} onSaved={funnel.reload} focusBlock={focusBlock} />
          ) : (
            <Empty>{t('Keine Seiten.')}</Empty>
          )}
        </>
      )}
      {tab === 'settings' && (
        <div className="card" style={{ maxWidth: 760 }}>
          <Field label="Name">
            <Input value={f.name} onChange={(v) => funnel.setData({ ...f, name: v })} onBlur={() => saveSettings({ name: f.name })} />
          </Field>
          <Field label={t('Pfad')} hint={`${location.origin}/p/${f.slug}`}>
            <Input value={f.slug} onChange={(v) => funnel.setData({ ...f, slug: v })} onBlur={() => saveSettings({ slug: f.slug })} />
          </Field>
          <Field
            tour="funnel-domain"
            label={t('Eigene Domain')}
            hint={
              <>
                {t('Beim Domain-Anbieter einen A-Record für')} <code>@</code> {t('und')} <code>www</code> {t('auf')} <code>{domainInfo.data?.server_ip || t('die Server-IP')}</code>
                {/* the English catalog has the verb before the address */}
                {t(' setzen.')}{' '}
                {domainInfo.data?.agent ? t('HTTPS richtet sich danach in wenigen Minuten von selbst ein.') : t('Danach die Domain im Proxy eintragen (README „Eigene Domains“).')}
              </>
            }
          >
            <Input value={f.domain} onChange={(v) => funnel.setData({ ...f, domain: v })} onBlur={() => saveSettings({ domain: f.domain ?? '' })} placeholder={t('meine-seite.de')} />
          </Field>
          {f.domain && (
            <p style={{ marginTop: -6 }}>
              <DomainBadge status={f.domain_status} /> <span className="muted small">{f.domain_status?.message}</span>{' '}
              <a href="#" onClick={(e) => (e.preventDefault(), funnel.reload())}>
                {t('aktualisieren')}
              </a>
            </p>
          )}
          <Field label={t('Markenfarbe')}>
            <input type="color" value={s.color || '#2563eb'} onChange={(e) => funnel.setData({ ...f, settings: { ...s, color: e.target.value } })} onBlur={() => saveSettings({ settings: { color: s.color } })} />
          </Field>
          <Field label={t('Beschreibung für Google & Social Media')}>
            <Textarea value={s.description} onChange={(v) => funnel.setData({ ...f, settings: { ...s, description: v } })} rows={2} />
          </Field>
          {/* Einfach-Modus: font, sharing details, favicon, footer, chat and tracking code behind one toggle */}
          <MoreFields id="funnel-settings" values={[s.font, s.site_name, s.og_image, s.noindex, s.favicon, s.head_code, s.footer_text, s.chat_widget]}>
            <div className="grid2">
              <Field label={t('Schrift (CSS)')}>
                <Input value={s.font} onChange={(v) => funnel.setData({ ...f, settings: { ...s, font: v } })} placeholder={t('Georgia')} />
              </Field>
              <Field label={t('Favicon-URL')}>
                <Input value={s.favicon} onChange={(v) => funnel.setData({ ...f, settings: { ...s, favicon: v } })} />
              </Field>
            </div>
            <div className="grid2">
              <Field label={t('Name der Seite (og:site_name)')}>
                <Input value={s.site_name} onChange={(v) => funnel.setData({ ...f, settings: { ...s, site_name: v } })} />
              </Field>
              <Field label={t('Standard-Vorschaubild')}>
                <Input value={s.og_image} onChange={(v) => funnel.setData({ ...f, settings: { ...s, og_image: v } })} placeholder="https://…" />
              </Field>
            </div>
            <Check checked={!!s.noindex} onChange={(v) => funnel.setData({ ...f, settings: { ...s, noindex: v } })} label={t('Ganze Website vor Google verbergen (z. B. während des Aufbaus)')} />
            <p className="muted small">
              {t('Automatisch dabei:')} <a href={`${f.url}/sitemap.xml`} target="_blank" rel="noreferrer">sitemap.xml</a> {t('und')} <a href={`${f.url}/robots.txt`} target="_blank" rel="noreferrer">robots.txt</a> {t('– bei Google Search Console die Sitemap einreichen.')}
            </p>
            <Field label={t('Fußzeile (z. B. [Impressum](/p/slug/impressum) · [Datenschutz](…))')}>
              <Input value={s.footer_text} onChange={(v) => funnel.setData({ ...f, settings: { ...s, footer_text: v } })} />
            </Field>
            <Check checked={!!s.chat_widget} onChange={(v) => funnel.setData({ ...f, settings: { ...s, chat_widget: v } })} label={t('Live-Chat anzeigen (einschalten unter Einstellungen → Live-Chat)')} />
            {!!s.chat_widget && (chatAgents.data?.agents.length ?? 0) > 1 && (
              <Field label={t('KI-Agent dieser Website')} hint={t('Eigene Agenten anlegen unter KI-Agenten (Menü links).')}>
                <Select value={s.chat_agent_id || 'main'} onChange={(v) => funnel.setData({ ...f, settings: { ...s, chat_agent_id: v === 'main' ? '' : v } })} aria={t('KI-Agent dieser Website')} options={(chatAgents.data?.agents ?? []).map((a) => [a.id, a.name] as [string, string])} />
              </Field>
            )}
            {/* raw code: Profi only – unless it already holds something */}
            {(!simple || s.head_code) && (
              <Field label={t('Code im <head> (Tracking, Meta-Pixel, Plausible…)')}>
                <Textarea className="mono" value={s.head_code} onChange={(v) => funnel.setData({ ...f, settings: { ...s, head_code: v } })} rows={5} />
              </Field>
            )}
          </MoreFields>
          <div className="actions">
            <button className="btn" onClick={() => saveSettings({ settings: f.settings })}>
              {t('Speichern')}
            </button>
            {session.locations.length > 1 && (
              <div style={{ width: 220 }}>
                <Select
                  value=""
                  placeholder={t('In anderen Kunden kopieren…')}
                  options={session.locations.filter((l) => l.id !== session.locationId).map((l) => [l.id, l.name])}
                  onChange={async (target) => {
                    if (!target) return;
                    const r = await act(() => api.post(`/api/funnels/${id}/copy`, { location_id: target }));
                    const to = String(session.locations.find((l) => l.id === target)?.name);
                    if (r) toast(r.blog_posts ? t('Kopiert nach {name} (mit {forms} Formularen, {calendars} Kalendern, {posts} Blog-Beiträgen)', { name: to, forms: r.forms.length, calendars: r.calendars.length, posts: r.blog_posts }) : t('Kopiert nach {name} (mit {forms} Formularen, {calendars} Kalendern)', { name: to, forms: r.forms.length, calendars: r.calendars.length }));
                  }}
                />
              </div>
            )}
            <button className="btn danger" onClick={async () => (await confirmDialog(t('Funnel mit allen Seiten löschen?'))) && (await act(() => api.del(`/api/funnels/${id}`))) && navigate('funnels')}>
              {t('Löschen')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

type SiteFolder = { id: string; name: string; position: number };
type Kind = 'all' | 'website' | 'funnel' | 'static';

/** A live look at the site, scaled down; loads when the card scrolls into view and is not counted as a visit. */
function SiteThumb({ url }: { url: string }) {
  const t = useT('sites');
  const src = `${url}${url.includes('?') ? '&' : '?'}__thumb=1`;
  return (
    <div className="sl-thumb" aria-hidden="true">
      <iframe src={src} loading="lazy" tabIndex={-1} title={t('Vorschau')} sandbox="allow-scripts" referrerPolicy="no-referrer" />
    </div>
  );
}

/**
 * The websites list: key figures, folders, search and filters, a card per site with a live preview, and "Create New Website" with
 * its four ways to start (site/SiteCreate.tsx). Copied websites (kind "static") open the AI editor for copied sites.
 */
export function Funnels() {
  const t = useT('sites');
  const list = useLoad(() => api.get<any[]>('/api/funnels'), []);
  const folderList = useLoad(() => api.get<SiteFolder[]>('/api/site-folders').catch(() => [] as SiteFolder[]), []);
  const folders = folderList.data ?? [];
  const [folder, setFolderState] = useState<string | null>(() => localStorage.getItem('pghl.sites.folder') || null);
  const setFolder = (v: string | null) => (setFolderState(v), v === null ? localStorage.removeItem('pghl.sites.folder') : localStorage.setItem('pghl.sites.folder', v));
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const [sort, setSort] = useState('updated');
  const [view, setViewState] = useState(() => localStorage.getItem('pghl.sites.view') === 'list' ? 'list' : 'grid');
  const setView = (v: string) => (setViewState(v), localStorage.setItem('pghl.sites.view', v));
  const [create, setCreate] = useState<null | 'menu' | 'blank' | 'copy' | 'refresh'>(null);
  const [refreshUrls, setRefreshUrls] = useState<string[]>([]);
  const [gallery, setGallery] = useState<false | 'all' | 'funnel'>(false);
  const [funnelNew, setFunnelNew] = useState(false);
  const [aiCreate, setAiCreate] = useState(false);
  const [naming, setNaming] = useState<null | { id?: string; name: string }>(null);
  const [moving, setMoving] = useState<any>(null);
  const [f, setF] = useState({ name: '', kind: 'website', template: 'website' });

  const all = list.data ?? [];
  // "Update all copies": every copied website (in the open folder) fetched again from its original address
  const copiedFrom = (xs: any[]) => [...new Set(xs.filter((x) => x.kind === 'static' && x.settings?.copied_from).map((x) => String(x.settings.copied_from)))];
  const refreshAll = async (urls: string[]) => {
    if (!urls.length) return;
    if (!((await confirmDialog(t.plural(urls.length, { one: 'Die kopierte Website neu vom Original holen? Änderungen, die du hier daran gemacht hast, werden dabei ersetzt.', other: 'Alle {n} kopierten Websites neu von ihren Originalen holen? Änderungen, die du hier daran gemacht hast, werden dabei ersetzt.' }))))) return;
    setRefreshUrls(urls);
    setCreate('refresh');
  };
  // A folder that was deleted elsewhere: back to all.
  const curFolder = folder && folder !== 'none' && !folders.some((x) => x.id === folder) && folderList.data ? null : folder;
  const inFolder = (x: any) => (curFolder === null ? true : curFolder === 'none' ? !x.folder_id : x.folder_id === curFolder);
  const needle = q.trim().toLowerCase();
  const shown = all
    .filter(inFolder)
    .filter((x) => kind === 'all' || (kind === 'website' ? x.kind === 'website' || x.kind === 'static' : x.kind === kind))
    .filter((x) => !needle || [x.name, x.domain, x.slug].some((v) => String(v ?? '').toLowerCase().includes(needle)))
    .sort((a, b) => (sort === 'name' ? String(a.name).localeCompare(String(b.name)) : sort === 'views' ? (b.views ?? 0) - (a.views ?? 0) : String(b.updated_at).localeCompare(String(a.updated_at))));
  const sum = (k: string, rows = all) => rows.reduce((n, x) => n + (Number(x[k]) || 0), 0);
  const kindLabel = (x: any) => (x.kind === 'static' ? t('Kopierte Website') : x.kind === 'website' ? t('Website') : t('Funnel'));
  const reloadAll = () => (list.reload(), folderList.reload());

  const removeFolder = async (fo: SiteFolder) => {
    if (!((await confirmDialog(t('Ordner „{name}“ löschen? Die Websites darin bleiben erhalten.', { name: fo.name }))))) return;
    if (await act(() => api.del(`/api/site-folders/${fo.id}`))) (setFolder(null), reloadAll());
  };
  const removeSite = async (x: any) => {
    if (!((await confirmDialog(t('„{name}“ mit allen Seiten löschen?', { name: x.name }))))) return;
    if (await act(() => api.del(`/api/funnels/${x.id}`), t('Gelöscht'))) list.reload();
  };
  const duplicate = async (x: any) => {
    if (await act(() => api.post(`/api/funnels/${x.id}/copy`, {}), t('Kopie angelegt'))) list.reload();
  };
  const current = folders.find((x) => x.id === curFolder);

  const card = (x: any) => (
    <article key={x.id} className="sl-card" {...tileLink(`funnels/${x.id}`)} aria-label={x.name}>
      {view === 'grid' ? x.pages ? <SiteThumb url={x.url} /> : <div className="sl-thumb"><span className="sl-thumb-none"><Icon name={x.kind === 'funnel' ? 'funnels' : 'website'} size={28} /></span></div> : null}
      <div className="sl-body">
        <div className="sl-title">
          <strong title={x.name}>{x.name}</strong>
          <Badge tone={x.kind === 'static' ? 'blue' : x.kind === 'website' ? 'green' : 'gray'}>{kindLabel(x)}</Badge>
        </div>
        <div className="sl-meta">
          <span>
            <Icon name="file" size={12} /> {t.plural(x.pages ?? 0, { one: '{n} Seite', other: '{n} Seiten' })}
          </span>
          <span>
            <Icon name="eye" size={12} /> {t.plural(x.views ?? 0, { one: '{n} Aufruf', other: '{n} Aufrufe' })}
          </span>
          <span>{dt(x.updated_at)}</span>
          {x.folder_id && curFolder === null && (
            <span>
              <Icon name="project" size={12} /> {folders.find((fo) => fo.id === x.folder_id)?.name}
            </span>
          )}
        </div>
        <div className="sl-foot">
          <span className="sl-url muted">
            {x.domain ? (
              <>
                <Icon name="link" size={12} /> {x.domain} <DomainBadge status={x.domain_status} />
              </>
            ) : (
              String(x.url ?? '').replace(/^https?:\/\//, '')
            )}
          </span>
          <ActionMenu label={t('Aktionen für {name}', { name: x.name })}>
            <button onClick={() => navigate(`funnels/${x.id}`)}>{x.kind === 'static' ? t('Mit KI bearbeiten') : t('Bearbeiten')}</button>
            <a href={x.url} target="_blank" rel="noreferrer" role="menuitem">
              {t('Website ansehen')}
            </a>
            <button onClick={() => setMoving(x)}>{t('In Ordner verschieben')}</button>
            <button onClick={() => duplicate(x)}>{t('Duplizieren')}</button>
            <button className="danger" onClick={() => removeSite(x)}>
              {t('Löschen')}
            </button>
          </ActionMenu>
        </div>
      </div>
    </article>
  );

  return (
    <>
      <PageHead title={t('Websites & Funnels')} sub={t('Websites, Landingpages und Funnels – mit KI erstellen, aus Vorlagen starten oder bestehende Websites kopieren')}>
        <button className="btn" data-tour="funnels-new" onClick={() => setCreate('menu')}>
          <Icon name="plus" size={15} /> {t('Neue Website erstellen')}
        </button>
        <button className="btn secondary" data-tour="funnels-funnel" onClick={() => setFunnelNew(true)}>
          <Icon name="funnels" size={15} /> {t('Funnel bauen')}
        </button>
        <button className="btn secondary" data-tour="funnels-copy" onClick={() => setCreate('copy')}>
          <Icon name="copy" size={15} /> {t('Website kopieren')}
        </button>
        <button className="btn secondary" data-tour="funnels-templates" onClick={() => setGallery('all')}>
          {t('Vorlagen ansehen')}
        </button>
      </PageHead>
      {gallery && (
        <Later>
          <TemplateGallery only={gallery === 'funnel' ? 'funnel' : undefined} onClose={() => setGallery(false)} onApplied={(r) => (setGallery(false), navigate(`funnels/${r.id}`))} />
        </Later>
      )}
      {aiCreate && (
        <Later>
          <SiteAiCreate onClose={() => setAiCreate(false)} onCreated={(r) => (setAiCreate(false), navigate(`funnels/${r.funnel_id}`))} />
        </Later>
      )}
      {funnelNew && (
        <Later>
          <CreateFunnelModal
            sites={all.map((x: any) => ({ id: x.id, name: x.name, kind: x.kind }))}
            folder={curFolder && curFolder !== 'none' ? curFolder : null}
            onClose={() => setFunnelNew(false)}
            onTemplates={() => (setFunnelNew(false), setGallery('funnel'))}
            onCreated={(r) => (setFunnelNew(false), navigate(`funnels/${r.funnel_id}?tab=flow`))}
          />
        </Later>
      )}
      {create === 'menu' && (
        <Later>
          <CreateWebsiteModal
            onClose={() => setCreate(null)}
            onAi={() => (setCreate(null), setAiCreate(true))}
            onTemplate={() => (setCreate(null), setGallery('all'))}
            onFunnel={() => (setCreate(null), setFunnelNew(true))}
            onCopy={() => setCreate('copy')}
            onBlank={() => setCreate('blank')}
          />
        </Later>
      )}
      {create === 'refresh' && (
        <Later>
          <CopySiteModal folders={folders} refresh={refreshUrls} onClose={() => (setCreate(null), list.reload())} onDone={list.reload} />
        </Later>
      )}
      {create === 'copy' && (
        <Later>
          <CopySiteModal folders={folders} folder={curFolder && curFolder !== 'none' ? curFolder : ''} onClose={() => (setCreate(null), list.reload())} onDone={list.reload} />
        </Later>
      )}
      {naming && (
        <Later>
          <FolderNameModal
            title={naming.id ? t('Ordner umbenennen') : t('Neuer Ordner')}
            initial={naming.name}
            onClose={() => setNaming(null)}
            onSave={async (name) => {
              const r = naming.id ? await act(() => api.patch(`/api/site-folders/${naming.id}`, { name })) : await act(() => api.post<SiteFolder>('/api/site-folders', { name }));
              if (r && !naming.id) setFolder((r as SiteFolder).id);
              folderList.reload();
            }}
          />
        </Later>
      )}
      {moving && <MoveSiteModal site={moving} folders={folders} onClose={() => setMoving(null)} onDone={list.reload} />}
      {list.loading && !list.data ? (
        <Spinner />
      ) : (
        <div className="sl-page">
          {all.length > 0 && (
            <div className="sl-stats" data-tour="funnels-stats">
              <Stat label={t('Websites')} value={all.filter((x) => x.kind !== 'funnel').length} />
              <Stat label={t('Funnels')} value={all.filter((x) => x.kind === 'funnel').length} />
              <Stat label={t('Seiten')} value={sum('pages').toLocaleString()} />
              <Stat label={t('Aufrufe')} value={sum('views').toLocaleString()} />
            </div>
          )}
          <div className="ab-toolbar">
            <label className="ab-search">
              <Icon name="search" size={15} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Websites suchen …')} aria-label={t('Websites suchen …')} />
            </label>
            <Select value={kind} onChange={(v) => setKind(v as Kind)} aria={t('Art')} options={[['all', t('Alle Arten')], ['website', t('Websites')], ['static', t('Kopierte Websites')], ['funnel', t('Funnels')]]} />
            <Select value={sort} onChange={setSort} aria={t('Sortieren')} options={[['updated', t('Zuletzt geändert')], ['name', t('Name')], ['views', t('Meiste Aufrufe')]]} />
            <span className="ab-top-gap" />
            {current && (
              <span className="sl-folder-acts">
                <button className="btn small secondary" onClick={() => setNaming({ id: current.id, name: current.name })}>
                  {t('Ordner umbenennen')}
                </button>
                <button className="btn small secondary" onClick={() => removeFolder(current)}>
                  {t('Ordner löschen')}
                </button>
              </span>
            )}
            {copiedFrom(all.filter(inFolder)).length > 0 && (
              <button className="btn small secondary" data-tour="funnels-refresh" onClick={() => void refreshAll(copiedFrom(all.filter(inFolder)))} title={t('Holt jede kopierte Website noch einmal von ihrer Originaladresse – neue Inhalte kommen dazu, ohne doppelte Websites')}>
                <Icon name="refresh" size={14} /> {t('Alle Kopien aktualisieren')}
              </button>
            )}
            <span className="ab-viewswitch" role="group" aria-label={t('Ansicht')}>
              <button className={view === 'grid' ? 'cur' : ''} onClick={() => setView('grid')} aria-pressed={view === 'grid'} title={t('Als Karten anzeigen')}>
                <Icon name="grid" size={15} /> <span>{t('Karten')}</span>
              </button>
              <button className={view === 'list' ? 'cur' : ''} onClick={() => setView('list')} aria-pressed={view === 'list'} title={t('Als Liste anzeigen')}>
                <Icon name="list" size={15} /> <span>{t('Liste')}</span>
              </button>
            </span>
          </div>
          <div className="ab-folders" role="tablist" aria-label={t('Ordner')} data-tour="funnels-folders">
            <button role="tab" aria-selected={curFolder === null} className={`ab-folder${curFolder === null ? ' cur' : ''}`} onClick={() => setFolder(null)}>
              {t('Alle')} <span>{all.length}</span>
            </button>
            {folders.map((fo) => (
              <button role="tab" aria-selected={curFolder === fo.id} key={fo.id} className={`ab-folder${curFolder === fo.id ? ' cur' : ''}`} onClick={() => setFolder(fo.id)}>
                <Icon name="project" size={14} /> {fo.name} <span>{all.filter((x) => x.folder_id === fo.id).length}</span>
              </button>
            ))}
            {folders.length > 0 && (
              <button role="tab" aria-selected={curFolder === 'none'} className={`ab-folder${curFolder === 'none' ? ' cur' : ''}`} onClick={() => setFolder('none')}>
                {t('Ohne Ordner')} <span>{all.filter((x) => !x.folder_id).length}</span>
              </button>
            )}
            <button className="ab-folder" onClick={() => setNaming({ name: '' })}>
              <Icon name="plus" size={13} /> {t('Neuer Ordner')}
            </button>
          </div>
          {!all.length ? (
            <Empty
              learn
              action={
                <>
                  <button className="btn" onClick={() => setCreate('menu')}>
                    {t('Neue Website erstellen')}
                  </button>{' '}
                  <button className="btn secondary" onClick={() => setCreate('copy')}>
                    {t('Website kopieren')}
                  </button>
                </>
              }
            >
              {t('Noch keine Website. Bau eine mit KI oder einer Vorlage – oder kopiere eine Seite, die du schon hast.')}
            </Empty>
          ) : shown.length ? (
            <div className={view === 'grid' ? 'sl-cards' : 'sl-cards rows'} data-tour="funnels-list">
              {shown.map(card)}
              {!needle && kind === 'all' && (
                <button className="sl-card sl-card-new" onClick={() => setCreate('menu')}>
                  <Icon name="plus" size={22} />
                  <span>{t('Neue Website erstellen')}</span>
                </button>
              )}
            </div>
          ) : (
            <Empty>{t('Keine Websites gefunden.')}</Empty>
          )}
        </div>
      )}
      {create === 'blank' && (
        <Modal
          title={t('Neuer Funnel / Website')}
          onClose={() => setCreate(null)}
          footer={
            <button
              className="btn"
              onClick={async () => {
                const r = await act(() => api.post('/api/funnels', { ...f, name: f.name || t('Neuer Funnel'), folder_id: curFolder && curFolder !== 'none' ? curFolder : null }));
                if (r) {
                  toast(t('Angelegt'));
                  navigate(`funnels/${r.id}`);
                }
              }}
            >
              {t('Anlegen')}
            </button>
          }
        >
          <Field label="Name" tour="funnel-name">
            <Input value={f.name} onChange={(v) => setF({ ...f, name: v })} autoFocus />
          </Field>
          <Field label={t('Art')} tour="funnel-kind">
            <Select value={f.kind} onChange={(v) => setF({ ...f, kind: v, template: v === 'website' ? 'website' : 'leadmagnet' })} options={[['funnel', t('Funnel')], ['website', t('Website')]]} />
          </Field>
          <Field label={t('Vorlage')} tour="funnel-template">
            <Select
              value={f.template}
              onChange={(v) => setF({ ...f, template: v })}
              options={[
                ['leadmagnet', t('Lead-Magnet (Opt-in + Danke)')],
                ['booking', t('Terminbuchung')],
                ['website', t('Website (Start, Impressum, Datenschutz)')],
                ['blank', t('Leer')],
              ]}
            />
          </Field>
        </Modal>
      )}
    </>
  );
}

function MoveSiteModal({ site, folders, onClose, onDone }: { site: any; folders: SiteFolder[]; onClose: () => void; onDone: () => void }) {
  const t = useT('sites');
  const [to, setTo] = useState<string>(site.folder_id ?? '');
  const [name, setName] = useState('');
  const save = async () => {
    let target = to;
    if (name.trim()) {
      const fo = await act(() => api.post<SiteFolder>('/api/site-folders', { name: name.trim() }));
      if (!fo) return;
      target = fo.id;
    }
    if (await act(() => api.patch(`/api/funnels/${site.id}`, { folder_id: target || null }), t('Verschoben'))) (onClose(), onDone());
  };
  return (
    <Modal
      title={t('„{name}“ in Ordner verschieben', { name: site.name })}
      onClose={onClose}
      footer={
        <button className="btn" onClick={save}>
          {t('Verschieben')}
        </button>
      }
    >
      <div className="ab-folders">
        {folders.map((fo) => (
          <button key={fo.id} className={`ab-folder${to === fo.id && !name ? ' cur' : ''}`} onClick={() => (setTo(fo.id), setName(''))}>
            <Icon name="project" size={14} /> {fo.name}
          </button>
        ))}
        <button className={`ab-folder${to === '' && !name ? ' cur' : ''}`} onClick={() => (setTo(''), setName(''))}>
          {t('Ohne Ordner')}
        </button>
      </div>
      <label className="ab-search" style={{ marginTop: 12 }}>
        <Icon name="plus" size={15} />
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Oder neuer Ordner, z. B. Kunden-Demos')} maxLength={80} aria-label={t('Neuer Ordner')} />
      </label>
    </Modal>
  );
}
