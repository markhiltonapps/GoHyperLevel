import { useState, type ReactNode } from 'react';
import { api, dt } from '../api';
import { Icon } from '../icons';
import { useSession } from '../session';
import { Badge, Check, Empty, Field, Input, Select, Spinner, Stat, Textarea, act, confirmDialog, toast, useLoad } from '../ui';
import { useT } from '../i18n';

/**
 * Google review management (docs/reputation.md#google-review-management): the panel per sub-account under
 * Einstellungen → Bewertungen (mode, consent, pause, queue, report, log, disconnect) and the agency page with the
 * approval queue of every customer and the setup checklist. Every rule is enforced by the server
 * (server/modules/review-manager.ts); these screens only show and ask.
 */

type Mode = 'off' | 'draft' | 'approve' | 'auto';
type Tx = ReturnType<typeof useT>;

const modeLabels = (tx: Tx): [Mode, string][] => [
  ['off', tx('Aus')],
  ['draft', tx('Nur Entwürfe')],
  ['approve', tx('Erst freigeben')],
  ['auto', tx('Automatisch 4–5★')],
];
const modeName = (tx: Tx, m: string) => modeLabels(tx).find((x) => x[0] === m)?.[1] ?? m;

const reasonText = (tx: Tx, r: string) =>
  r.startsWith('quality:')
    ? tx('Entwurf prüfen (Länge oder Form)')
    : (
        {
          low_rating: tx('1–3 Sterne'),
          complaint: tx('Enthält Kritik'),
          healthcare: tx('Gesundheitsmodus'),
          no_auto_consent: tx('Keine Erlaubnis für automatische Antworten'),
          no_draft: tx('Noch kein Entwurf'),
          mode_changed: tx('Modus geändert'),
          not_connected: tx('Google nicht verbunden'),
        } as Record<string, string>
      )[r] ?? tx('Freigabe nötig');

const actionText = (tx: Tx, a: string) =>
  (
    ({
      posted: tx('Veröffentlicht'),
      queued: tx('Zur Freigabe'),
      scheduled: tx('Für automatische Antwort eingeplant'),
      drafted: tx('Entwurf geschrieben'),
      skipped: tx('Übersprungen'),
      error: tx('Fehler'),
      consent: tx('Zustimmung'),
      setting: tx('Einstellung'),
      offboarded: tx('Google getrennt'),
    }) as Record<string, string>
  )[a] ?? a;

const Stars = ({ n }: { n: number }) => (
  <span aria-label={`${n}/5`} style={{ color: n <= 3 ? 'var(--red, #c0392b)' : 'var(--yellow, #d4a017)' }}>
    {'★'.repeat(n)}
    <span className="muted">{'★'.repeat(Math.max(0, 5 - n))}</span>
  </span>
);

/** One waiting review with Approve / Edit / Skip. `agency`: the agency queue (works across sub-accounts). */
function QueueItem({ r, agency, onDone }: { r: any; agency?: boolean; onDone: () => void }) {
  const tx = useT('reviews');
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState<string>(r.reply_draft ?? '');
  const [busy, setBusy] = useState(false);
  const base = agency ? `/api/agency/review-queue/${r.id}` : `/api/google-reviews/${r.id}`;
  const approve = async () => {
    if (!text.trim()) return toast(tx('Es gibt noch keinen Antworttext – erst einen Entwurf schreiben'));
    setBusy(true);
    const ok = await act(() => api.post(`${base}/approve`, { text }), tx('Antwort bei Google veröffentlicht'));
    setBusy(false);
    if (ok) onDone();
  };
  const skip = async () => {
    setBusy(true);
    const ok = await act(() => api.post(`${base}/skip`, {}));
    setBusy(false);
    if (ok) onDone();
  };
  return (
    <div className="card" style={{ marginBottom: 10 }} data-tour="review-queue-item">
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <Stars n={r.rating} /> <strong>{r.author}</strong>
        {r.healthcare && <Badge tone="purple">{tx('Gesundheitsmodus')}</Badge>}
        {agency && !r.consent && <Badge tone="red">{tx('Keine Zustimmung')}</Badge>}
        <Badge tone={r.rating <= 3 ? 'red' : 'yellow'}>{reasonText(tx, r.queue_reason)}</Badge>
        <span className="muted small">{r.published_at ? dt(r.published_at) : ''}</span>
      </div>
      {/* The review is the reviewer's text: shown as plain text only. */}
      <p style={{ whiteSpace: 'pre-wrap', margin: '8px 0' }}>{r.text || <span className="muted">{tx('(ohne Text – nur Sterne)')}</span>}</p>
      {edit ? (
        <Textarea value={text} onChange={setText} rows={4} aria-label={tx('Antwort')} />
      ) : (
        <p className="small" style={{ whiteSpace: 'pre-wrap', background: 'var(--surface-2, rgba(0,0,0,.04))', padding: 8, borderRadius: 8 }}>
          {text || <span className="muted">{tx('Noch kein Entwurf – „Bearbeiten“ und selbst schreiben.')}</span>}
        </p>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn" disabled={busy} onClick={approve}>
          <Icon name="check" size={14} /> {tx('Freigeben')}
        </button>
        <button className="btn secondary" disabled={busy} onClick={() => setEdit(!edit)}>
          {edit ? tx('Fertig') : tx('Bearbeiten')}
        </button>
        <button className="btn secondary" disabled={busy} onClick={skip}>
          {tx('Überspringen')}
        </button>
        {r.link && (
          <a className="btn secondary" href={r.link} target="_blank" rel="noopener noreferrer">
            {tx('Bei Google ansehen')}
          </a>
        )}
      </div>
    </div>
  );
}

function ReportView({ r }: { r: any }) {
  const tx = useT('reviews');
  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 8 }}>
        <Stat label={tx('Neue Bewertungen')} value={r.new_reviews} />
        <Stat label={tx('Durchschnitt')} value={r.average_rating ?? '–'} />
        <Stat
          label={tx('Antworten veröffentlicht')}
          value={r.replies_posted}
          sub={tx('{a} automatisch · {b} freigegeben · {c} von Hand', { a: String(r.replies_by.auto), b: String(r.replies_by.approved), c: String(r.replies_by.manual) })}
        />
        <Stat label={tx('Antwortzeit')} value={r.reply_time_hours == null ? '–' : tx('{h} Std.', { h: String(r.reply_time_hours) })} />
        <Stat label={tx('1–3 Sterne')} value={r.low_star_reviews} />
        <Stat label={tx('Fehler')} value={r.errors} />
      </div>
      <p className="muted small">{tx('Die letzten 30 Tage, live berechnet. Nur eine Vorschau – der Bericht wird nie von allein an Kunden geschickt.')}</p>
    </>
  );
}

/** Einstellungen → Bewertungen: the review management of this sub-account. */
export function ReviewManagementPanel() {
  const tx = useT('reviews');
  const session = useSession();
  const admin = session.user.role === 'admin';
  const m = useLoad(() => api.get<any>('/api/google-reviews/management'), [session.locationId]);
  const queue = useLoad(() => api.get<any[]>('/api/google-reviews/queue'), [session.locationId]);
  const [view, setView] = useState<'' | 'report' | 'log'>('');
  const report = useLoad(() => (view === 'report' ? api.get<any>('/api/google-reviews/report') : Promise.resolve(null)), [view, session.locationId]);
  const logs = useLoad(() => (view === 'log' ? api.get<any[]>('/api/google-reviews/log') : Promise.resolve(null)), [view, session.locationId]);
  const [agree, setAgree] = useState(false);
  const [agreeAuto, setAgreeAuto] = useState(false);
  const [who, setWho] = useState({ name: '', email: '', note: '' });
  const [gone, setGone] = useState<any>(null);
  if (!m.data) return <Spinner />;
  const v = m.data;
  const consent = v.consent;
  const save = async (body: Record<string, unknown>, ok?: string) => {
    const r = await act(() => api.put('/api/google-reviews/management', body), ok);
    if (r) m.setData(r);
  };
  const giveConsent = async () => {
    const r = await act(() => api.post('/api/google-reviews/consent', { agree: true, auto: agreeAuto, ...(admin ? who : {}) }), tx('Zustimmung gespeichert'));
    if (r) {
      m.setData(r);
      setAgree(false);
    }
  };
  const withdraw = async () => {
    if (!(await confirmDialog(tx('Zustimmung widerrufen? Danach veröffentlicht die Agentur keine Antworten mehr für dieses Unternehmen.'), { confirm: tx('Widerrufen'), danger: true }))) return;
    const r = await act(() => api.del('/api/google-reviews/consent'));
    if (r) m.setData(r);
  };
  const offboard = async () => {
    const ok = await confirmDialog(tx('Google trennen? Alle Aufträge stoppen sofort, die gespeicherte Google-Anmeldung und die Google-Bewertungen werden gelöscht, die Zustimmung endet.'), {
      confirm: tx('Trennen'),
      danger: true,
      typed: tx('TRENNEN'),
    });
    if (!ok) return;
    const r = await act(() => api.post<any>('/api/google-reviews/offboard', { confirm: true }));
    if (!r) return;
    toast(tx('Google getrennt'));
    setGone(r);
    void m.reload();
    void queue.reload();
  };
  return (
    <div className="card" style={{ maxWidth: 720 }} data-tour="review-management">
      <h2>
        <Icon name="reviews" size={18} /> {tx('Bewertungs-Management')}{' '}
        {v.paused || v.paused_all ? (
          <Badge tone="yellow">{tx('pausiert')}</Badge>
        ) : v.stopped_reason ? (
          <Badge tone="red">{tx('gestoppt')}</Badge>
        ) : (
          <Badge tone={v.mode === 'off' ? 'gray' : 'green'}>{modeName(tx, v.mode)}</Badge>
        )}
      </h2>
      <p className="muted small">{tx('Wie auf neue Google-Bewertungen geantwortet wird. Gilt für Bewertungen aus dem verbundenen Unternehmensprofil.')}</p>

      {v.stopped_reason && (
        <div className="notice red" role="alert" style={{ marginBottom: 12 }}>
          {tx('Automatische Antworten gestoppt nach einem Google-Fehler ({reason}). Nichts wird automatisch veröffentlicht, bis die Agentur fortsetzt.', { reason: v.stopped_reason })}{' '}
          {admin && (
            <button className="btn small" onClick={() => save({ resume: true }, tx('Fortgesetzt'))}>
              {tx('Fortsetzen')}
            </button>
          )}
        </div>
      )}
      {v.business?.needs_reconnect && (
        <p className="notice red" role="alert">
          {tx('Die Google-Anmeldung ist abgelaufen. Oben unter „Google-Unternehmensprofil“ neu verbinden – bis dahin wird nichts veröffentlicht.')}
        </p>
      )}
      {v.paused_all && <p className="notice">{tx('Die Agentur hat alle automatischen Antworten pausiert.')}</p>}

      <Field
        label={tx('Antwortmodus')}
        hint={admin ? tx('Automatisch braucht die ausdrückliche Erlaubnis des Inhabers. 1–3 Sterne, Kritik und der Gesundheitsmodus gehen immer zur Freigabe.') : tx('Legt die Agentur fest.')}
      >
        {admin ? <Select value={v.mode} onChange={(mode) => save({ mode })} options={modeLabels(tx)} aria={tx('Antwortmodus')} /> : <strong>{modeName(tx, v.mode)}</strong>}
      </Field>
      {admin && (
        <>
          <Check
            checked={v.healthcare}
            onChange={(healthcare) => save({ healthcare })}
            label={tx('Gesundheitsmodus (Praxis, Klinik, Therapie): nie bestätigen, dass jemand Patient war; keine Besuche, Behandlungen, Personal, Abrechnung oder Versicherung erwähnen; jede Antwort freigeben')}
          />
          {v.mode === 'auto' && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Field label={tx('Abstand (Minuten)')}>
                <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <Input type="number" min={1} value={v.gap_min} onChange={(x) => save({ gap_min: Number(x) })} style={{ width: 70 }} aria-label={tx('Kleinster Abstand')} />–
                  <Input type="number" min={1} value={v.gap_max} onChange={(x) => save({ gap_max: Number(x) })} style={{ width: 70 }} aria-label={tx('Größter Abstand')} />
                </span>
              </Field>
              <Field label={tx('Höchstens pro Tag')}>
                <Input type="number" min={1} value={v.run_cap} onChange={(x) => save({ run_cap: Number(x) })} style={{ width: 80 }} />
              </Field>
            </div>
          )}
        </>
      )}
      <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {!v.paused ? (
          <button className="btn secondary" onClick={() => save({ paused: true }, tx('Pausiert'))}>
            {tx('Pausieren')}
          </button>
        ) : admin ? (
          <button className="btn secondary" onClick={() => save({ paused: false }, tx('Fortgesetzt'))}>
            {tx('Fortsetzen')}
          </button>
        ) : (
          <span className="muted small">{tx('Pausiert – fortsetzen kann die Agentur.')}</span>
        )}
      </p>

      <h3>{tx('Zustimmung des Inhabers')}</h3>
      {consent.reply ? (
        <p className="small">
          <Badge tone="green">{consent.auto ? tx('Antworten und automatische Antworten') : tx('Antworten')}</Badge> {tx('von {name} am {date}', { name: consent.granted_by_name, date: dt(consent.granted_at) })}
          {consent.method === 'written' && <> · {tx('schriftlich: {note}', { note: consent.note })}</>}{' '}
          <button className="btn secondary small" onClick={withdraw}>
            {tx('Widerrufen')}
          </button>
        </p>
      ) : (
        <p className="muted small">{tx('Noch keine Zustimmung. Ohne sie veröffentlicht die Agentur keine Antworten für dieses Unternehmen.')}</p>
      )}
      {(!consent.reply || !consent.auto) && (
        <div className="card" style={{ background: 'var(--surface-2, rgba(0,0,0,.03))' }} data-tour="review-consent">
          <p className="small" style={{ whiteSpace: 'pre-wrap' }}>
            {agreeAuto ? v.consent_text.auto : v.consent_text.reply}
          </p>
          {admin && (
            <div style={{ display: 'grid', gap: 6 }}>
              <p className="muted small">{tx('Als Agentur trägst du eine schriftliche Zustimmung ein, die dir vorliegt. Besser: der Inhaber stimmt in seinem eigenen Zugang zu.')}</p>
              <Input value={who.name} onChange={(name) => setWho({ ...who, name })} placeholder={tx('Name des Inhabers')} aria-label={tx('Name des Inhabers')} />
              <Input value={who.email} onChange={(email) => setWho({ ...who, email })} placeholder={tx('E-Mail des Inhabers')} aria-label={tx('E-Mail des Inhabers')} />
              <Input value={who.note} onChange={(note) => setWho({ ...who, note })} placeholder={tx('Wo liegt die Zustimmung? (z. B. Vertrag vom 3. 12., Abschnitt 4)')} aria-label={tx('Nachweis')} />
            </div>
          )}
          <Check checked={agreeAuto} onChange={setAgreeAuto} label={tx('Auch automatische Antworten auf 4–5-Sterne-Bewertungen erlauben')} />
          <Check checked={agree} onChange={setAgree} label={admin ? tx('Die Zustimmung mit genau diesem Wortlaut liegt mir schriftlich vor') : tx('Ich stimme zu')} />
          <button className="btn" disabled={!agree} onClick={giveConsent}>
            {tx('Zustimmung speichern')}
          </button>
        </div>
      )}

      <h3>
        {tx('Zur Freigabe')} {queue.data && queue.data.length > 0 && <Badge tone="yellow">{queue.data.length}</Badge>}
      </h3>
      {!queue.data ? (
        <Spinner />
      ) : queue.data.length === 0 ? (
        <p className="muted small">{tx('Nichts wartet auf Freigabe.')}</p>
      ) : (
        queue.data.map((r) => <QueueItem key={r.id} r={r} onDone={() => void queue.reload()} />)
      )}

      <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
        <button className={view === 'report' ? 'btn' : 'btn secondary'} onClick={() => setView(view === 'report' ? '' : 'report')}>
          {tx('Bericht (30 Tage)')}
        </button>
        <button className={view === 'log' ? 'btn' : 'btn secondary'} onClick={() => setView(view === 'log' ? '' : 'log')}>
          {tx('Protokoll')}
        </button>
      </p>
      {view === 'report' && (report.data ? <ReportView r={report.data} /> : <Spinner />)}
      {view === 'log' &&
        (!logs.data ? (
          <Spinner />
        ) : logs.data.length === 0 ? (
          <p className="muted small">{tx('Noch keine Einträge.')}</p>
        ) : (
          <div className="table-wrap">
            <table className="t">
              <tbody>
                {logs.data.map((l) => (
                  <tr key={l.id}>
                    <td className="muted small">{dt(l.created_at)}</td>
                    <td>{actionText(tx, l.action)}</td>
                    <td className="small">{l.rating ? '★'.repeat(l.rating) : ''}</td>
                    <td className="small">{l.actor}</td>
                    <td className="muted small">{l.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      <h3>{tx('Kunde verlässt die Agentur')}</h3>
      {gone ? (
        <div className="notice">
          <p>
            <strong>{tx('Getrennt.')}</strong> {gone.revoked ? tx('Die Google-Anmeldung wurde bei Google widerrufen und gelöscht.') : tx('Die gespeicherte Google-Anmeldung wurde gelöscht.')}
          </p>
          <p>{tx('Noch zu tun – durch den Inhaber im Google-Unternehmensprofil:')}</p>
          <ol className="small">
            <li>{tx('Unternehmensprofil öffnen (google.com/business) und mit dem Inhaber-Konto anmelden.')}</li>
            <li>{tx('⋮ → Einstellungen des Unternehmensprofils → Personen und Zugriff.')}</li>
            <li>{tx('Die Agentur ({account}) entfernen.', { account: gone.account_email || tx('das Google-Konto der Agentur') })}</li>
          </ol>
          <p className="muted small">{tx('Google erwartet, dass eine Agentur ein Profil innerhalb von 7 Werktagen nach einer Anfrage freigibt.')}</p>
        </div>
      ) : !v.business ? (
        <p className="muted small">{tx('Google ist nicht verbunden – es gibt nichts zu trennen.')}</p>
      ) : (
        <>
          <p className="muted small">
            {tx('Stoppt alle Aufträge sofort, widerruft und löscht die gespeicherte Google-Anmeldung, löscht die gespeicherten Google-Bewertungen und zeigt, wie der Inhaber den Zugriff der Agentur entfernt.')}
          </p>
          <button className="btn secondary danger" onClick={offboard} data-tour="review-offboard">
            {tx('Google trennen')}
          </button>
        </>
      )}
    </div>
  );
}

function Step({ ok, warn, children }: { ok: boolean; warn?: boolean; children: ReactNode }) {
  return (
    <li style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 12 }}>
      <Badge tone={ok ? 'green' : warn ? 'red' : 'gray'}>{ok ? '✓' : warn ? '!' : '…'}</Badge>
      <div style={{ flex: 1 }}>{children}</div>
    </li>
  );
}

/** Agentur → Bewertungen beantworten: the queue of every customer, the setup checklist, pause all, reports. */
export function AgencyReviews() {
  const tx = useT('reviews');
  const [tab, setTab] = useState<'queue' | 'setup' | 'report'>('queue');
  const queue = useLoad(() => api.get<any[]>('/api/agency/review-queue'), []);
  const setup = useLoad(() => api.get<any>('/api/agency/review-setup'), []);
  const reports = useLoad(() => (tab === 'report' ? api.get<any[]>('/api/agency/review-report') : Promise.resolve(null)), [tab]);
  const [notice, setNotice] = useState<string | null>(null);
  const put = async (body: Record<string, unknown>, ok?: string) => {
    const r = await act(() => api.put('/api/agency/review-setup', body), ok);
    if (r) setup.setData(r);
  };
  const s = setup.data;
  const groups = new Map<string, any[]>();
  for (const r of queue.data ?? []) groups.set(r.location_name, [...(groups.get(r.location_name) ?? []), r]);
  const tabs: ['queue' | 'setup' | 'report', string][] = [
    ['queue', tx('Zur Freigabe')],
    ['setup', tx('Einrichtung')],
    ['report', tx('Berichte')],
  ];
  return (
    <div data-tour="agency-reviews">
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        {tabs.map(([k, label]) => (
          <button key={k} className={tab === k ? 'btn' : 'btn secondary'} onClick={() => setTab(k)}>
            {label}
            {k === 'queue' && queue.data && queue.data.length > 0 && <> ({queue.data.length})</>}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        {s &&
          (s.paused_all ? (
            <button className="btn" onClick={() => put({ paused_all: false }, tx('Fortgesetzt'))}>
              {tx('Alle fortsetzen')}
            </button>
          ) : (
            <button className="btn secondary" onClick={() => put({ paused_all: true }, tx('Alle automatischen Antworten pausiert'))} data-tour="reviews-pause-all">
              {tx('Alle pausieren')}
            </button>
          ))}
      </div>
      {s?.paused_all && <p className="notice">{tx('Alle automatischen Antworten sind pausiert. Freigeben von Hand geht weiter.')}</p>}

      {tab === 'queue' &&
        (!queue.data ? (
          <Spinner />
        ) : queue.data.length === 0 ? (
          <Empty>{tx('Nichts wartet auf Freigabe. Neue Bewertungen erscheinen hier, sobald ein Kunde auf „Erst freigeben“ steht.')}</Empty>
        ) : (
          [...groups].map(([name, list]) => (
            <section key={name} style={{ marginBottom: 16 }}>
              <h3>
                {name} <Badge>{list.length}</Badge>
              </h3>
              {list.map((r) => (
                <QueueItem key={r.id} r={r} agency onDone={() => void queue.reload()} />
              ))}
            </section>
          ))
        ))}

      {tab === 'setup' &&
        (!s ? (
          <Spinner />
        ) : (
          <div className="card" style={{ maxWidth: 820 }} data-tour="reviews-setup">
            <h2>{tx('Einrichtung für Google-Antworten')}</h2>
            <ol style={{ listStyle: 'none', padding: 0 }}>
              <Step ok={s.oauth_configured}>
                <strong>{tx('OAuth-Client eingetragen')}</strong>
                <div className="muted small">{tx('Google Cloud Console → APIs & Dienste → Anmeldedaten → OAuth-Client-ID (Webanwendung). Client-ID und Secret unter Agentur → Integrationen → Google & Microsoft eintragen.')}</div>
              </Step>
              <Step ok={s.oauth_configured}>
                <strong>{tx('Weiterleitungs-URI in Google eintragen')}</strong>
                <div className="muted small">{tx('Genau so bei „Autorisierte Weiterleitungs-URIs“ einfügen:')}</div>
                {s.redirect_uris.map((u: string) => (
                  <div key={u} style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4 }}>
                    <code style={{ wordBreak: 'break-all' }}>{u}</code>
                    <button className="btn secondary small" onClick={() => void navigator.clipboard?.writeText(u).then(() => toast(tx('Kopiert')))}>
                      {tx('Kopieren')}
                    </button>
                  </div>
                ))}
              </Step>
              <Step ok={s.api_access === 'ok' || s.api_access_confirmed} warn={s.api_access === 'denied'}>
                <strong>{tx('API-Zugriff von Google freigegeben')}</strong>
                <div className="muted small">
                  {s.api_access === 'denied'
                    ? tx('Google hat den API-Zugriff noch nicht freigegeben (Kontingent 0). Antrag über das Formular für den Business-Profile-API-Zugriff stellen: Profil seit über 60 Tagen bestätigt, mit Website und Inhaber- oder Manager-E-Mail. Freigegeben heißt: 300 Anfragen pro Minute.')
                    : s.api_access === 'ok'
                      ? tx('Google antwortet – der Zugriff funktioniert.')
                      : tx('Noch nicht erkannt. Sobald ein Kunde verbunden ist, wird das beim Abruf geprüft.')}
                </div>
                <Check checked={s.api_access_confirmed} onChange={(v) => put({ api_access_confirmed: v })} label={tx('Die Freigabe-E-Mail von Google ist da')} />
              </Step>
              <Step ok={s.consent_screen_published}>
                <strong>{tx('OAuth-Zustimmungsbildschirm veröffentlicht')}</strong>
                <div className="muted small">{tx('Im Testmodus können sich nur eingetragene Testnutzer verbinden, und Anmeldungen laufen nach 7 Tagen ab.')}</div>
                <Check checked={s.consent_screen_published} onChange={(v) => put({ consent_screen_published: v })} label={tx('Veröffentlicht („In Produktion“)')} />
              </Step>
              <Step ok={!!s.notice_url}>
                <strong>{tx('Hinweis für Kunden auf deiner Website')}</strong>
                <div className="muted small">
                  {tx('Google verlangt von Agenturen einen gut sichtbaren Hinweis. Regeln:')}{' '}
                  <a href={s.google_notice} target="_blank" rel="noopener noreferrer">
                    {s.google_notice}
                  </a>
                </div>
                <span style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                  <Input value={notice ?? s.notice_url} onChange={setNotice} placeholder="https://…" aria-label={tx('Link zum Hinweis')} />
                  <button className="btn secondary" disabled={notice === null} onClick={() => void put({ notice_url: notice ?? '' }, tx('Gespeichert')).then(() => setNotice(null))}>
                    {tx('Speichern')}
                  </button>
                </span>
              </Step>
            </ol>
            <h3>{tx('Kunden')}</h3>
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th>{tx('Kunde')}</th>
                    <th>{tx('Google')}</th>
                    <th>{tx('Zustimmung')}</th>
                    <th>{tx('Modus')}</th>
                    <th>{tx('Wartet')}</th>
                  </tr>
                </thead>
                <tbody>
                  {s.customers.map((c: any) => (
                    <tr key={c.location_id}>
                      <td>{c.name}</td>
                      <td>
                        {c.needs_reconnect ? (
                          <Badge tone="red">{tx('Anmeldung abgelaufen – neu verbinden')}</Badge>
                        ) : c.ready ? (
                          <Badge tone="green">{tx('verbunden')}</Badge>
                        ) : c.connected ? (
                          <Badge tone="yellow">{tx('Standort wählen')}</Badge>
                        ) : (
                          <span className="muted small">{tx('nicht verbunden')}</span>
                        )}
                        {c.last_error && !c.needs_reconnect && <div className="muted small">{c.last_error}</div>}
                      </td>
                      <td>{c.consent.reply ? <Badge tone="green">{c.consent.auto ? tx('mit Auto') : tx('ja')}</Badge> : <span className="muted small">{tx('fehlt')}</span>}</td>
                      <td>
                        {modeName(tx, c.mode)}
                        {c.healthcare && <> · {tx('Gesundheit')}</>}
                        {c.paused && <> · {tx('pausiert')}</>}
                        {c.stopped_reason && (
                          <>
                            {' '}
                            <Badge tone="red">{tx('gestoppt')}</Badge>
                          </>
                        )}
                      </td>
                      <td>{c.waiting || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small">{tx('Modus, Zustimmung und Trennen stellst du im Sub-Account unter Einstellungen → Bewertungen ein.')}</p>
          </div>
        ))}

      {tab === 'report' &&
        (!reports.data ? (
          <Spinner />
        ) : reports.data.length === 0 ? (
          <Empty>{tx('Noch kein Kunde mit Bewertungs-Management.')}</Empty>
        ) : (
          reports.data.map((r) => (
            <section key={r.location_id} className="card" style={{ marginBottom: 12 }}>
              <h3>{r.location_name}</h3>
              <ReportView r={r} />
            </section>
          ))
        ))}
    </div>
  );
}
