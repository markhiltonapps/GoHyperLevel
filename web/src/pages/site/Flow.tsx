import { useState } from 'react';
import { Icon } from '../../icons';
import { api } from '../../api';
import { useT } from '../../i18n';
import { act, Badge, confirmDialog, Empty, Select, Spinner, toast, useLoad } from '../../ui';
import { CreateFunnelModal } from './SiteCreate';
import './sites-list.css';

/**
 * Website → "Funnel-Schritte" (docs/sites.md#funnel-builder): the funnels of a site as a row of steps – which page comes after
 * which, the yes/no way of upsell and downsell pages, the form, product or calendar of each step, the check what is still
 * missing, the test link, and publish / back to draft. Server: server/modules/funnel-flows.ts.
 */

type Step = { page_id: string; type: string; next?: string; accepted?: string; declined?: string; page: { id: string; name: string; url: string } | null; form_id: string; product_id: string; calendar_slug: string };
type Flow = { id: string; name: string; archetype: string; status: 'draft' | 'live'; steps: Step[]; checks: { level: 'error' | 'warning'; code: string; page_id?: string; message: string }[]; can_publish: boolean; url: string | null; test_url: string | null };

const TYPE_LABELS: Record<string, string> = {
  landing: 'Landingpage',
  optin: 'Eintragung',
  sales: 'Verkaufsseite',
  upsell: 'Zusatzangebot',
  downsell: 'Alternativangebot',
  booking: 'Termin buchen',
  webinar: 'Webinar-Anmeldung',
  thankyou: 'Danke',
};
const OFFER = ['upsell', 'downsell'];

export function FlowTab({ funnel, onOpenPage, onChanged }: { funnel: any; onOpenPage: (pageId: string) => void; onChanged: () => void }) {
  const t = useT('sites');
  const flows = useLoad(() => api.get<Flow[]>(`/api/funnels/${funnel.id}/flows`), [funnel.id]);
  const lists = useLoad(
    () =>
      Promise.all([api.get<any[]>('/api/forms').catch(() => []), api.get<any[]>('/api/products').catch(() => []), api.get<any[]>('/api/calendars').catch(() => [])]).then(([forms, products, calendars]) => ({
        forms: forms.filter((f: any) => f.kind !== 'survey'),
        products,
        calendars,
      })),
    [],
  );
  const [creating, setCreating] = useState(false);
  if (!flows.data) return <Spinner />;
  const replace = (f: Flow) => flows.setData((flows.data ?? []).map((x) => (x.id === f.id ? f : x)));

  return (
    <div className="ff-tab">
      <p className="muted" style={{ marginTop: 0, maxWidth: 760 }}>
        {t('Hier legst du fest, welche Seite nach welcher kommt. Buttons mit dem Link „Funnel: nächster Schritt“ führen automatisch zur nächsten Seite, ein Formular nach dem Absenden auch. Texte und Bilder änderst du unter Seiten.')}
      </p>
      {!flows.data.length && (
        <Empty
          action={
            <button className="btn" onClick={() => setCreating(true)}>
              <Icon name="funnels" size={15} /> {t('Funnel erstellen')}
            </button>
          }
        >
          {t('Diese Website hat noch keinen Funnel. Leg einen an – die Seiten kommen dazu, die Website selbst bleibt, wie sie ist.')}
        </Empty>
      )}
      {flows.data.map((f) => (
        <FlowCard key={f.id} funnelId={funnel.id} flow={f} lists={lists.data} onOpenPage={onOpenPage} onFlow={replace} onChanged={() => (flows.reload(), onChanged())} />
      ))}
      {flows.data.length > 0 && (
        <button className="btn secondary" onClick={() => setCreating(true)}>
          {t('+ Weiterer Funnel in dieser Website')}
        </button>
      )}
      {creating && (
        <CreateFunnelModal
          sites={[{ id: funnel.id, name: funnel.name, kind: funnel.kind }]}
          siteId={funnel.id}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            flows.reload();
            onChanged();
          }}
        />
      )}
    </div>
  );
}

function FlowCard({ funnelId, flow, lists, onOpenPage, onFlow, onChanged }: { funnelId: string; flow: Flow; lists?: { forms: any[]; products: any[]; calendars: any[] }; onOpenPage: (id: string) => void; onFlow: (f: Flow) => void; onChanged: () => void }) {
  const t = useT('sites');
  const [addType, setAddType] = useState('');
  const base = `/api/funnels/${funnelId}/flows/${flow.id}`;
  const live = flow.status === 'live';
  const errors = flow.checks.filter((c) => c.level === 'error');
  const warnings = flow.checks.filter((c) => c.level === 'warning');
  const others = (id: string) => flow.steps.filter((s) => s.page_id !== id).map((s) => [s.page_id, s.page?.name ?? '?'] as [string, string]);
  const plain = (s: Step) => ({ page_id: s.page_id, type: s.type, next: s.next, accepted: s.accepted, declined: s.declined });

  const saveSteps = async (steps: ReturnType<typeof plain>[]) => {
    const r = await act(() => api.patch<Flow>(base, { steps }));
    if (r) onFlow(r);
  };
  const route = (s: Step, key: 'next' | 'accepted' | 'declined', v: string) => saveSteps(flow.steps.map((x) => (x.page_id === s.page_id ? { ...plain(x), [key]: v || undefined } : plain(x))));
  const move = (i: number, d: -1 | 1) => {
    const steps = flow.steps.map(plain);
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    [steps[i], steps[j]] = [steps[j], steps[i]];
    return saveSteps(steps);
  };
  const connect = async (s: Step, body: Record<string, string>) => {
    const r = await act(() => api.put<Flow>(`${base}/steps/${s.page_id}/connect`, body));
    if (r) onFlow(r);
  };
  const publish = async (on: boolean) => {
    if (!on && !(await confirmDialog(t('Funnel zurück auf Entwurf setzen? Besucher sehen seine Seiten dann nicht mehr.')))) return;
    const r = await act(() => api.post<Flow>(`${base}/publish`, { live: on }), on ? t('Funnel ist live') : t('Funnel ist wieder Entwurf'));
    if (r) onFlow(r);
  };
  const remove = async (s: Step) => {
    if (!(await confirmDialog(t('„{name}“ aus dem Funnel nehmen und die Seite löschen?', { name: s.page?.name ?? '' })))) return;
    const r = await act(() => api.del<Flow>(`${base}/steps/${s.page_id}?delete_page=1`));
    if (r) (onFlow(r), onChanged());
  };
  const add = async (type: string) => {
    setAddType('');
    if (!type) return;
    const r = await act(() => api.post<Flow>(`${base}/steps`, { type }));
    if (r) (onFlow(r), onChanged());
  };
  const dropFlow = async () => {
    if (!(await confirmDialog(t('Funnel „{name}“ mit seinen Seiten löschen?', { name: flow.name })))) return;
    if (await act(() => api.del(`${base}?delete_pages=1`))) onChanged();
  };
  // The check comes as a code (server/modules/funnel-flows.ts checksOf), so it reads in the app's language.
  const checkText = (c: Flow['checks'][number]) => {
    const name = flow.steps.find((s) => s.page_id === c.page_id)?.page?.name ?? '';
    const texts: Record<string, string> = {
      form: t('„{name}“: Formular wählen.', { name }),
      product: t('„{name}“: Produkt wählen.', { name }),
      calendar: t('„{name}“: Kalender wählen.', { name }),
      route: t('„{name}“: Wohin geht es danach?', { name }),
      route_yes: t('„{name}“: Wohin geht es nach „Ja“?', { name }),
      route_no: t('„{name}“: Wohin geht es nach „Nein danke“?', { name }),
      no_button: t('„{name}“: Kein Button führt zum nächsten Schritt. Gib einem Button den Link „Funnel: nächster Schritt“.', { name }),
      unreached: t('„{name}“: Kein Schritt führt hierher.', { name }),
      no_thanks: t('Keine Danke-Seite: Besucher wissen am Ende nicht, wie es weitergeht.'),
      empty: t('Der Funnel hat noch keine Seite.'),
      page_missing: t('Eine Seite des Funnels wurde gelöscht – entferne den Schritt.'),
    };
    return texts[c.code] ?? c.message;
  };
  const copy = (u: string) => void navigator.clipboard?.writeText(u).then(() => toast(t('Link kopiert')));

  return (
    <section className="card ff-card" aria-label={flow.name}>
      <div className="ff-head">
        <div className="ff-title">
          <h3>{flow.name}</h3>
          <span className="muted small">{live ? t('Live – Besucher sehen ihn.') : t('Entwurf – für Besucher unsichtbar, nur über den Testlink.')}</span>
        </div>
        <Badge tone={live ? 'green' : 'yellow'}>{live ? t('Live') : t('Entwurf')}</Badge>
        <div className="ff-actions">
          {flow.test_url && (
            <a className="btn small secondary" href={flow.test_url} target="_blank" rel="noreferrer" title={t('Den Funnel durchklicken – Käufe werden nur simuliert, Formulare speichern echte Einträge.')}>
              <Icon name="eye" size={14} /> {t('Testen')}
            </a>
          )}
          {live && flow.url && (
            <button className="btn small secondary" onClick={() => copy(flow.url!)}>
              <Icon name="link" size={14} /> {t('Link kopieren')}
            </button>
          )}
          {live ? (
            <button className="btn small secondary" onClick={() => publish(false)}>
              {t('Zurück auf Entwurf')}
            </button>
          ) : (
            <button className="btn small" onClick={() => publish(true)} disabled={!flow.can_publish} title={flow.can_publish ? undefined : t('Erst die rot markierten Punkte erledigen')}>
              {t('Veröffentlichen')}
            </button>
          )}
          <button className="btn small ghost" onClick={dropFlow} aria-label={t('Funnel löschen')} title={t('Funnel löschen')}>
            <Icon name="trash" size={14} />
          </button>
        </div>
      </div>

      {(errors.length > 0 || warnings.length > 0) && (
        <ul className="ff-checks">
          {[...errors, ...warnings].map((c, i) => (
            <li key={i} className={c.level}>
              <Icon name={c.level === 'error' ? 'fail' : 'flag'} size={14} /> <span>{checkText(c)}</span>
              {c.page_id && flow.steps.some((s) => s.page_id === c.page_id && s.page) && (
                <button className="link" onClick={() => onOpenPage(c.page_id!)}>
                  {t('Seite öffnen')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!errors.length && !live && (
        <p className="ff-ready">
          <Icon name="ok" size={14} /> {t('Alles da – teste den Funnel und veröffentliche ihn.')}
        </p>
      )}

      <ol className="ff-steps-list">
        {flow.steps.map((s, i) => (
          <li key={s.page_id} className="ff-step">
            <span className="ff-num" aria-hidden="true">
              {i + 1}
            </span>
            <div className="ff-step-main">
              <div className="ff-step-title">
                <strong>{s.page?.name ?? t('Seite fehlt')}</strong>
                {s.page?.name !== t(TYPE_LABELS[s.type] ?? s.type) && <span className="ff-type">{t(TYPE_LABELS[s.type] ?? s.type)}</span>}
              </div>
              <div className="ff-step-fields">
                {['optin', 'webinar'].includes(s.type) && (
                  <label>
                    <span>{t('Formular')}</span>
                    <Select value={s.form_id} onChange={(v) => connect(s, { form_id: v })} aria={t('Formular')} placeholder={t('– Formular wählen –')} options={(lists?.forms ?? []).map((f: any) => [f.id, f.name] as [string, string])} />
                  </label>
                )}
                {['sales', 'upsell', 'downsell'].includes(s.type) && (
                  <label>
                    <span>{t('Produkt')}</span>
                    <Select value={s.product_id} onChange={(v) => connect(s, { product_id: v })} aria={t('Produkt')} placeholder={t('– Produkt wählen –')} options={(lists?.products ?? []).map((p: any) => [p.id, p.name] as [string, string])} />
                  </label>
                )}
                {s.type === 'booking' && (
                  <label>
                    <span>{t('Kalender')}</span>
                    <Select value={s.calendar_slug} onChange={(v) => connect(s, { calendar_slug: v })} aria={t('Kalender')} placeholder={t('– Kalender wählen –')} options={(lists?.calendars ?? []).map((c: any) => [c.slug, c.name] as [string, string])} />
                  </label>
                )}
                {OFFER.includes(s.type) ? (
                  <>
                    <label>
                      <span>{t('Bei „Ja“ weiter zu')}</span>
                      <Select value={s.accepted ?? ''} onChange={(v) => route(s, 'accepted', v)} aria={t('Bei „Ja“ weiter zu')} placeholder={t('– wählen –')} options={others(s.page_id)} />
                    </label>
                    <label>
                      <span>{t('Bei „Nein danke“ weiter zu')}</span>
                      <Select value={s.declined ?? ''} onChange={(v) => route(s, 'declined', v)} aria={t('Bei „Nein danke“ weiter zu')} placeholder={t('– wählen –')} options={others(s.page_id)} />
                    </label>
                  </>
                ) : s.type !== 'thankyou' ? (
                  <label>
                    <span>{t('Danach weiter zu')}</span>
                    <Select value={s.next ?? ''} onChange={(v) => route(s, 'next', v)} aria={t('Danach weiter zu')} placeholder={t('– wählen –')} options={others(s.page_id)} />
                  </label>
                ) : (
                  <span className="muted small ff-end">{t('Letzte Seite – hier endet der Funnel.')}</span>
                )}
              </div>
            </div>
            <div className="ff-step-actions">
              {s.page && (
                <button className="btn small secondary" onClick={() => onOpenPage(s.page_id)}>
                  <Icon name="edit" size={14} /> {t('Seite bearbeiten')}
                </button>
              )}
              <button className="btn small ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label={t('Nach oben')} title={t('Nach oben')}>
                <Icon name="up" size={14} />
              </button>
              <button className="btn small ghost" onClick={() => move(i, 1)} disabled={i === flow.steps.length - 1} aria-label={t('Nach unten')} title={t('Nach unten')}>
                <Icon name="down" size={14} />
              </button>
              {flow.steps.length > 1 && (
                <button className="btn small ghost" onClick={() => remove(s)} aria-label={t('Schritt entfernen')} title={t('Schritt entfernen')}>
                  <Icon name="trash" size={14} />
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
      <div className="row" style={{ alignItems: 'center' }}>
        <div style={{ width: 240 }}>
          <Select value={addType} onChange={add} aria={t('Seite hinzufügen')} placeholder={t('+ Seite hinzufügen …')} options={Object.entries(TYPE_LABELS).map(([k, v]) => [k, t(v)] as [string, string])} />
        </div>
        <span className="muted small">{t('Neue Seiten kommen vor die Danke-Seite.')}</span>
      </div>
    </section>
  );
}
