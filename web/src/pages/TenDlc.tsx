import { useEffect, useState } from 'react';
import { api } from '../api';
import { Icon } from '../icons';
import { Badge, Check, Empty, Field, Input, Select, Spinner, Textarea, act, confirmDialog, toast, toastError, useLoad } from '../ui';
import { useSession } from '../session';
import { useT } from '../i18n';
import { Callout, Facts, Panel, Progress } from './CreatorKit';
import { Tl, phoneText, useCanSettings } from './CallsKit';

/**
 * Anrufe → SMS-Registrierung: the 10DLC registration of a sub-account (US carriers block texts from unregistered local numbers).
 * The form is checked on the server (services/ten-dlc.ts → checkData); each problem comes back as a code that CODES words here.
 * "Marke registrieren" and "Kampagne registrieren" send it to Twilio with the sub-account's credentials (modules/ten-dlc.ts),
 * both only after the fee confirmation. Agency admins add the Twilio ISV profile here too. Docs: docs/ten-dlc.md.
 */

type Data = Record<string, any> & { samples: string[] };
type Issue = { field: string; level: 'error' | 'warn'; code: string };

const BUSINESS_TYPES = ['Corporation', 'Limited Liability Corporation', 'Partnership', 'Co-operative', 'Non-profit Corporation']; // i18n-ignore (Twilio’s English values of the US registration)
const INDUSTRIES = [
  'AGRICULTURE', 'AUTOMOTIVE', 'BANKING', 'CONSTRUCTION', 'CONSUMER', 'EDUCATION', 'ELECTRONICS', 'ENGINEERING', 'ENERGY', 'FAST_MOVING_CONSUMER_GOODS',
  'FINANCIAL', 'FINTECH', 'FOOD_AND_BEVERAGE', 'GOVERNMENT', 'HEALTHCARE', 'HOSPITALITY', 'INSURANCE', 'JEWELRY', 'LEGAL', 'MANUFACTURING', 'MEDIA',
  'NOT_FOR_PROFIT', 'OIL_AND_GAS', 'ONLINE', 'PROFESSIONAL_SERVICES', 'RAW_MATERIALS', 'REAL_ESTATE', 'RELIGION', 'RETAIL', 'TECHNOLOGY',
  'TELECOMMUNICATIONS', 'TRANSPORTATION', 'TRAVEL',
];
const JOB_POSITIONS = ['CEO', 'CFO', 'Director', 'GM', 'VP', 'General Counsel', 'Other']; // i18n-ignore (Twilio’s English values of the US registration)
const EXCHANGES = ['NASDAQ', 'NYSE', 'AMEX', 'TSX', 'LON', 'OTHER'];
const CAMPAIGN = ['usecase', 'description', 'message_flow', 'samples', 'has_links', 'has_phone', 'opt_in_keywords', 'opt_in_message', 'opt_out_keywords', 'opt_out_message', 'help_keywords', 'help_message', 'privacy_url', 'terms_url'];
/** Twilio's values are legal terms of the US registration; shown as "Professional services". */
const pretty = (v: string) => v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ');

// Examples and Twilio's own names, the same in every language.
const PH = { business: 'Northwind Partners LLC', title: 'Owner', bu: 'BU…', mg: 'MG…', bn: 'BN…' }; // i18n-ignore
const REG_IDS: [string, string][] = [['EIN', 'EIN (USA)'], ['CBN', 'Business Number (Canada)']]; // i18n-ignore
const COUNTRIES: [string, string][] = [['US', 'United States'], ['CA', 'Canada']]; // i18n-ignore

const CONSOLE = 'https://console.twilio.com/us1/develop/sms/regulatory-compliance/a2p-10dlc-overview';
const FEES = 'https://help.twilio.com/articles/1260803965530';

export function TenDlc() {
  const t = useT('tendlc');
  const can = useCanSettings();
  const session = useSession();
  const st = useLoad<any>(() => api.get('/api/ten-dlc'), []);
  const [d, setD] = useState<Data | null>(null);
  const [busy, setBusy] = useState('');
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (st.data) {
      setD(st.data.data);
      setDirty(false);
    }
  }, [st.data]);

  if (!can) return <Empty>{t('Die SMS-Registrierung verwalten die Agentur oder Mitglieder mit Zugriff auf die Einstellungen.')}</Empty>;
  if (!st.data || !d) return st.error ? <Empty>{st.error}</Empty> : <Spinner />;
  const s = st.data;
  const issues: Issue[] = s.issues;
  const brandLocked: boolean = s.locked.brand;
  const campaignLocked: boolean = s.locked.campaign;
  const set = (k: string, v: any) => {
    setD({ ...d, [k]: v });
    setDirty(true);
  };

  const CODES: Record<string, string> = {
    required: t('Pflichtfeld'),
    choice: t('Bitte einen Eintrag aus der Liste wählen'),
    ein_format: t('Die EIN hat 9 Ziffern, z. B. 12-3456789'),
    cbn_format: t('Die kanadische Business Number: die ersten 9 Ziffern'),
    url: t('Eine vollständige Adresse mit https://'),
    email: t('Diese E-Mail-Adresse ist ungültig'),
    phone: t('Im internationalen Format, z. B. +15125550199'),
    region: t('Das Kürzel des Bundesstaats in zwei Großbuchstaben, z. B. TX'),
    zip: t('Die fünfstellige Postleitzahl (ZIP Code)'),
    country: t('10DLC gilt für Firmen in den USA und Kanada; andere Länder prüft Twilio genauer'),
    government: t('Behörden: Rechtsform „Non-profit Corporation“ und Branche „Government“'),
    nonprofit_type: t('Gemeinnützige Organisationen: Rechtsform „Non-profit Corporation“'),
    low_volume_usecase: t('Bei „Geringe Menge“ passt der Zweck „Gemischt, geringe Menge“ am besten'),
    low_volume_off: t('Den Zweck „Gemischt, geringe Menge“ gibt es nur mit „Geringe Menge“'),
    terms_domain: t('Die Nutzungsbedingungen müssen auf der Website der Firma liegen'),
    privacy_domain: t('Die Datenschutzerklärung sollte auf der Website der Firma liegen'),
    desc_len: t('40 bis 4096 Zeichen'),
    desc_brand: t('Nenne den Firmennamen: wer schreibt, an wen und warum'),
    flow_len: t('40 bis 2048 Zeichen'),
    flow_stop: t('Die Einwilligung muss sagen, wie man abbestellt („Reply STOP to opt out“)'),
    flow_privacy: t('Nenne den Link zur Datenschutzerklärung'),
    samples_count: t('Mindestens zwei Beispielnachrichten'),
    sample_len: t('Jede Beispielnachricht hat mindestens 20 Zeichen'),
    sample_brand: t('Jede Beispielnachricht nennt den Firmennamen'),
    sample_stop: t('Mindestens eine Beispielnachricht sagt „Reply STOP to opt out“'),
    links_flag: t('Die Beispiele enthalten Links: „Enthält Links“ anhaken'),
    links_missing: t('„Enthält Links“ ist angehakt: zeige einen Link in einem Beispiel'),
    phone_flag: t('Die Beispiele enthalten Telefonnummern: „Enthält Telefonnummern“ anhaken'),
    phone_missing: t('„Enthält Telefonnummern“ ist angehakt: zeige eine Nummer in einem Beispiel'),
    shortener: t('Kurz-Links wie bit.ly werden von den Netzbetreibern oft blockiert; nutze die eigene Domain'),
    msg_len: t('20 bis 320 Zeichen'),
    optin_stop: t('Die Bestätigung nennt „Reply STOP to opt out“'),
    optin_brand: t('Die Bestätigung nennt den Firmennamen'),
    optin_message: t('Mit Anmelde-Stichwort braucht es auch eine Bestätigungsnachricht'),
    keywords: t('Wörter aus Buchstaben und Ziffern, durch Komma getrennt'),
  };
  const STATUS: Record<string, [string, 'gray' | 'green' | 'red' | 'blue' | 'yellow']> = {
    draft: [t('Entwurf'), 'gray'],
    error: [t('Unterbrochen'), 'red'],
    brand_pending: [t('Marke in Prüfung'), 'yellow'],
    brand_failed: [t('Marke abgelehnt'), 'red'],
    brand_approved: [t('Marke freigegeben'), 'blue'],
    campaign_pending: [t('Kampagne in Prüfung'), 'yellow'],
    campaign_failed: [t('Kampagne abgelehnt'), 'red'],
    approved: [t('Registriert'), 'green'],
  };
  const LOG: Record<string, string> = {
    brand_sent: t('Marke an Twilio gesendet'),
    campaign_sent: t('Kampagne an Twilio gesendet'),
    linked: t('Registrierung aus der Twilio-Konsole verknüpft'),
    reset: t('Neu begonnen'),
    number_missing: t('Nummer nicht in diesem Twilio-Konto gefunden'),
    number_failed: t('Nummer nicht verknüpft'),
    error: t('Fehler'),
    status: t('Neuer Status'),
  };

  const hint = (k: string, extra?: string) => {
    const list = issues.filter((i) => i.field === k);
    if (!list.length) return extra;
    return (
      <>
        {list.map((i, n) => (
          <span key={n} className={`tdlc-issue ${i.level}`}>
            {i.level === 'error' ? '✕ ' : '! '}
            {CODES[i.code] ?? i.code}
          </span>
        ))}
        {extra && <span>{extra}</span>}
      </>
    );
  };
  const text = (k: string, label: string, opts: { extra?: string; placeholder?: string; locked?: boolean; type?: string } = {}) => (
    <Field label={label} hint={hint(k, opts.extra)}>
      <Input value={d[k]} type={opts.type} placeholder={opts.placeholder} disabled={opts.locked ?? brandLocked} onChange={(v) => set(k, v)} />
    </Field>
  );
  const pick = (k: string, label: string, options: (string | [string, string])[], locked = brandLocked) => (
    <Field label={label} hint={hint(k)}>
      {locked ? <Input value={d[k]} disabled onChange={() => undefined} /> : <Select value={d[k]} onChange={(v) => set(k, v)} options={options} placeholder={t('Bitte wählen')} />}
    </Field>
  );
  const area = (k: string, label: string, extra?: string, rows = 4) => (
    <Field label={label} hint={hint(k, extra)}>
      <Textarea value={d[k]} rows={rows} disabled={campaignLocked} onChange={(v) => set(k, v)} />
    </Field>
  );

  const save = async (quiet = false) => {
    const r = await act(() => api.put('/api/ten-dlc', { data: d }), quiet ? undefined : t('Gespeichert'));
    if (r) st.setData(r);
    return !!r;
  };
  const call = async (key: string, fn: () => Promise<any>, ok?: string) => {
    setBusy(key);
    try {
      st.setData(await fn());
      if (ok) toast(ok);
    } catch (e) {
      toastError(e);
      void st.reload();
    } finally {
      setBusy('');
    }
  };
  const suggest = async () => {
    const r = await act(() => api.post('/api/ten-dlc/suggest', { data: d }));
    if (r) {
      setD(r.data);
      setDirty(true);
    }
  };
  const submitBrand = async () => {
    if (dirty && !(await save(true))) return;
    const ok = await confirmDialog(
      t('Die Firmendaten gehen jetzt an Twilio und die Campaign Registry. Twilio berechnet dafür eine einmalige Gebühr für die Marke (mit genauerer Prüfung mehr) auf dem Twilio-Konto dieses Sub-Accounts. Die Prüfung dauert meist einige Tage.'),
      { title: t('Marke bei Twilio registrieren?'), confirm: t('Senden, Gebühr fällt an'), danger: false },
    );
    if (ok) await call('brand', () => api.post('/api/ten-dlc/submit', { confirm: true }), t('An Twilio gesendet'));
  };
  const submitCampaign = async () => {
    if (dirty && !(await save(true))) return;
    const ok = await confirmDialog(
      t('Die Kampagne geht jetzt an Twilio. Twilio berechnet eine einmalige Prüfgebühr und danach eine monatliche Gebühr für die Kampagne, solange sie besteht. Danach kommen die passenden Nummern dieses Sub-Accounts in die Kampagne.'),
      { title: t('Kampagne bei Twilio registrieren?'), confirm: t('Senden, Gebühren fallen an'), danger: false },
    );
    if (ok) await call('campaign', () => api.post('/api/ten-dlc/campaign', { confirm: true }), t('An Twilio gesendet'));
  };
  const reset = async () => {
    if (!(await confirmDialog(t('Neu beginnen? Die Angaben bleiben, die Verbindung zu den bisher bei Twilio angelegten Einträgen wird gelöst. Diese Einträge bleiben im Twilio-Konto.'), { confirm: t('Neu beginnen') }))) return;
    await call('reset', () => api.post('/api/ten-dlc/reset'));
  };

  const [label, tone] = STATUS[s.status] ?? [s.status, 'gray'];
  const brandErrors = issues.filter((i) => i.level === 'error' && !CAMPAIGN.includes(i.field)).length;
  const campaignErrors = issues.filter((i) => i.level === 'error' && CAMPAIGN.includes(i.field)).length;
  const warnings = issues.filter((i) => i.level === 'warn').length;
  const eligible = s.numbers.filter((n: any) => n.eligible);
  const viaApp = s.ready.reseller && !s.linked_existing;
  const regIds: [string, string][] = [...REG_IDS, ['Other', t('Andere')]]; // i18n-ignore (Twilio's value 'Other')
  const brandDone = ['brand_approved', 'campaign_pending', 'campaign_failed', 'approved'].includes(s.status);

  return (
    <Tl name="tendlc">
      <Callout>
        <b>{t('Was ist 10DLC?')}</b>{' '}
        {t('In den USA stellen die Netzbetreiber SMS von normalen Ortsnummern (10 Ziffern) nur noch zu, wenn die Firma und der Zweck der Nachrichten registriert sind. Ohne Registrierung werden Nachrichten blockiert oder gefiltert. Das gilt nur für US-Nummern; Nummern in anderen Ländern brauchen das nicht.')}
      </Callout>
      {!s.ready.twilio && <Callout tone="warn">{t('Die Telefonie ist noch nicht eingerichtet. Trage zuerst Account SID und Auth Token ein (Einstellungen → Telefonie).')}</Callout>}

      <div className="cr-panels">
        <Panel
          title={t('Stand der Registrierung')}
          tour="tendlc-status"
          wide
          actions={
            <>
              {(s.sids.brand || s.sids.service) && (
                <button className="btn secondary" disabled={!!busy} onClick={() => void call('refresh', () => api.post('/api/ten-dlc/refresh'), t('Status aktualisiert'))}>
                  <Icon name="refresh" size={14} /> {t('Status prüfen')}
                </button>
              )}
              {s.sids.service && (
                <button className="btn secondary" disabled={!!busy} onClick={() => void call('numbers', () => api.post('/api/ten-dlc/link-numbers'), t('Nummern verknüpft'))}>
                  {t('Nummern verknüpfen')}
                </button>
              )}
              {s.status !== 'draft' && !(s.sids.campaign && s.status !== 'campaign_failed') && (
                <button className="btn ghost" disabled={!!busy} onClick={() => void reset()}>
                  {t('Neu beginnen')}
                </button>
              )}
            </>
          }
        >
          <div className="tdlc-status">
            <Badge tone={tone}>{label}</Badge>
            {s.brand_status && <span className="muted small">{t('Marke: {v}', { v: s.brand_status })}</span>}
            {s.campaign_status && <span className="muted small">{t('Kampagne: {v}', { v: s.campaign_status })}</span>}
            {s.checked_at && <span className="muted small">{t('Zuletzt geprüft {v}', { v: new Date(s.checked_at).toLocaleString() })}</span>}
          </div>
          {busy === 'brand' && <Progress value={s.progress.brand.done} max={s.progress.brand.total} label={t('Marke wird gesendet')} />}
          {s.error && <Callout tone="bad">{s.error}</Callout>}
          {s.failure && <Callout tone="bad">{t('Begründung von Twilio: {v}', { v: s.failure })}</Callout>}
          <ol className="tdlc-steps">
            <li className={s.sids.brand || s.linked_existing ? 'done' : ''}>{t('Firmendaten und Ansprechpartner ausfüllen, Marke registrieren')}</li>
            <li className={brandDone || s.linked_existing ? 'done' : ''}>{t('Twilio und die Campaign Registry prüfen die Marke (meist 1 bis 7 Tage)')}</li>
            <li className={s.sids.campaign || s.linked_existing ? 'done' : ''}>{t('Kampagne registrieren: wofür die SMS sind und wie Kunden zustimmen')}</li>
            <li className={s.status === 'approved' ? 'done' : ''}>{t('Kampagne freigegeben: die Nummern senden registriert')}</li>
          </ol>
          <Facts
            rows={[
              [t('Nummern'), s.numbers.length ? s.numbers.map((n: any) => `${phoneText(n.number)}${n.eligible ? (s.sids.numbers.includes(n.number) ? ' ✓' : '') : ` (${t('nicht 10DLC')})`}`).join(', ') : t('Noch keine Twilio-Nummer')],
              [t('Brand SID'), s.sids.brand],
              [t('Messaging Service SID'), s.sids.service],
              [t('Kampagnen-SID'), s.sids.campaign],
            ]}
          />
          {s.log.length > 0 && (
            <details className="tdlc-log">
              <summary>{t('Verlauf')}</summary>
              <ul>
                {s.log.map((l: any, i: number) => (
                  <li key={i}>
                    <span className="muted small">{new Date(l.at).toLocaleString()}</span> {LOG[l.code] ?? l.code}
                    {l.detail && `: ${l.code === 'status' ? (STATUS[l.detail]?.[0] ?? l.detail) : l.detail}`}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Panel>

        {session.user.role === 'admin' && <AgencySetup initial={s.agency} onSaved={() => void st.reload()} />}

        {(!s.ready.reseller || s.linked_existing) && !s.submitted_at && <LinkExisting linked={s.linked_existing} onLinked={(r) => st.setData(r)} />}

        <Panel title={t('1. Firma')} sub={t('Genau so wie im Bescheid des IRS zur EIN (CP 575 oder 147C). Abweichungen sind der häufigste Ablehnungsgrund.')} tour="tendlc-business" wide>
          {brandLocked && <Callout>{t('Die Firmendaten sind bei Twilio eingereicht und lassen sich hier nicht mehr ändern.')}</Callout>}
          <div className="grid2">
            {text('business_name', t('Offizieller Firmenname'), { placeholder: PH.business })}
            {pick('business_type', t('Rechtsform'), BUSINESS_TYPES)}
            {pick('registration_identifier', t('Art der Steuernummer'), regIds)}
            {text('ein', t('Steuernummer (EIN)'), { placeholder: '12-3456789' })}
            {pick('business_industry', t('Branche'), INDUSTRIES.map((v) => [v, pretty(v)] as [string, string]))}
            {pick('company_type', t('Art der Firma'), [['private', t('Privatunternehmen')], ['public', t('Börsennotiert')], ['non-profit', t('Gemeinnützig')], ['government', t('Behörde')]])}
            {text('website_url', t('Website'), { placeholder: 'https://', extra: t('Muss öffentlich erreichbar sein und zur Firma passen (keine geparkte Domain, kein Login).') })}
            {text('social_media_urls', t('Social-Media-Profile (optional)'))}
          </div>
          {d.company_type === 'public' && (
            <div className="grid3">
              {pick('stock_exchange', t('Börse'), EXCHANGES)}
              {text('stock_ticker', t('Börsenkürzel'))}
              {text('brand_contact_email', t('E-Mail für die Bestätigung der Marke'), { type: 'email' })}
            </div>
          )}
          <h3 className="tdlc-h">{t('Adresse')}</h3>
          <div className="grid2">
            {text('street', t('Straße und Hausnummer'))}
            {text('street_secondary', t('Zusatz (optional)'), { placeholder: 'Suite 200' })}
            {text('city', t('Stadt'))}
            {text('region', t('Bundesstaat'), { placeholder: 'TX' })}
            {text('postal_code', t('Postleitzahl'))}
            {pick('iso_country', t('Land'), COUNTRIES)}
          </div>
        </Panel>

        <Panel title={t('2. Ansprechpartner')} sub={t('Eine Person der Firma, die für die Registrierung zeichnet (Inhaber, Geschäftsführung).')} wide>
          <div className="grid2">
            {text('first_name', t('Vorname'))}
            {text('last_name', t('Nachname'))}
            {text('email', t('E-Mail'), { type: 'email', extra: t('Eine Adresse mit der Domain der Firma ist am besten.') })}
            {text('phone_number', t('Telefon'), { placeholder: '+15125550199' })}
            {text('business_title', t('Titel'), { placeholder: PH.title })}
            {pick('job_position', t('Position'), JOB_POSITIONS)}
          </div>
          <Check
            checked={!!d.low_volume}
            onChange={(v) => {
              if (brandLocked) return;
              setD({ ...d, low_volume: v, usecase: v ? 'LOW_VOLUME' : d.usecase === 'LOW_VOLUME' ? 'MIXED' : d.usecase });
              setDirty(true);
            }}
            label={t('Geringe Menge: unter 6.000 SMS pro Tag (günstiger, schneller geprüft; für die meisten kleinen Firmen richtig)')}
          />
        </Panel>

        <Panel
          title={t('3. Kampagne')}
          sub={t('Wofür die SMS sind, wie Kunden zustimmen und wie sie abbestellen. Auf Englisch, denn die Prüfer sind in den USA.')}
          tour="tendlc-campaign"
          wide
          actions={
            !campaignLocked && (
              <button className="btn secondary" onClick={() => void suggest()} data-tour="tendlc-suggest">
                <Icon name="sparkles" size={14} /> {t('Texte vorschlagen')}
              </button>
            )
          }
        >
          {pick(
            'usecase',
            t('Zweck der Nachrichten'),
            [
              ['LOW_VOLUME', t('Gemischt, geringe Menge (empfohlen für kleine Firmen)')],
              ['MIXED', t('Gemischt (Termine, Antworten, Angebote)')],
              ['MARKETING', t('Werbung und Angebote')],
              ['CUSTOMER_CARE', t('Kundenservice')],
              ['ACCOUNT_NOTIFICATION', t('Konto-Benachrichtigungen')],
              ['DELIVERY_NOTIFICATION', t('Liefer-Benachrichtigungen')],
              ['2FA', t('Anmeldecodes (2FA)')],
              ['FRAUD_ALERT', t('Betrugswarnungen')],
              ['SECURITY_ALERT', t('Sicherheitswarnungen')],
              ['HIGHER_EDUCATION', t('Hochschulen')],
              ['POLLING_VOTING', t('Umfragen (nicht politisch)')],
              ['PUBLIC_SERVICE_ANNOUNCEMENT', t('Öffentliche Hinweise')],
            ],
            campaignLocked,
          )}
          {area('description', t('Beschreibung der Kampagne'), t('Wer schreibt, an wen, und warum.'))}
          {area('message_flow', t('So stimmen Kunden zu (Opt-in)'), t('Wo und wie die Nummer eingetragen wird, der Text neben der Checkbox, Links zu Datenschutz und Bedingungen.'), 5)}
          <Field label={t('Beispielnachrichten')} hint={hint('samples', t('Zwei bis fünf echte Beispiele. Platzhalter in eckigen Klammern, z. B. [first name].'))}>
            {d.samples.map((x, i) => (
              <div key={i} className="tdlc-sample">
                <Textarea value={x} rows={2} disabled={campaignLocked} aria-label={t('Beispielnachricht {n}', { n: i + 1 })} onChange={(v) => set('samples', d.samples.map((y, j) => (j === i ? v : y)))} />
                {!campaignLocked && d.samples.length > 2 && (
                  <button className="icon-btn" aria-label={t('Beispiel entfernen')} onClick={() => set('samples', d.samples.filter((_, j) => j !== i))}>
                    <Icon name="trash" size={16} />
                  </button>
                )}
              </div>
            ))}
            {!campaignLocked && d.samples.length < 5 && (
              <button className="btn ghost small" onClick={() => set('samples', [...d.samples, ''])}>
                <Icon name="plus" size={14} /> {t('Beispiel hinzufügen')}
              </button>
            )}
          </Field>
          <div className="row">
            <Check checked={!!d.has_links} onChange={(v) => !campaignLocked && set('has_links', v)} label={t('Enthält Links')} />
            <Check checked={!!d.has_phone} onChange={(v) => !campaignLocked && set('has_phone', v)} label={t('Enthält Telefonnummern')} />
          </div>
          {issues.some((i) => i.field === 'has_links' || i.field === 'has_phone') && (
            <small className="tdlc-flags">
              {hint('has_links')} {hint('has_phone')}
            </small>
          )}
          <div className="grid2">
            {text('privacy_url', t('Datenschutzerklärung (Link)'), { locked: campaignLocked, extra: t('Muss sagen, dass Handynummern nicht weitergegeben werden.') })}
            {text('terms_url', t('Nutzungsbedingungen (Link)'), { locked: campaignLocked })}
          </div>
          <details className="tdlc-more">
            <summary>{t('Stichwörter und automatische Antworten')}</summary>
            <div className="grid3">
              {text('opt_in_keywords', t('Anmelden'), { locked: campaignLocked })}
              {text('opt_out_keywords', t('Abmelden'), { locked: campaignLocked })}
              {text('help_keywords', t('Hilfe'), { locked: campaignLocked })}
            </div>
            {area('opt_in_message', t('Antwort auf die Anmeldung'), undefined, 2)}
            {area('opt_out_message', t('Antwort auf die Abmeldung'), undefined, 2)}
            {area('help_message', t('Antwort auf HELP'), undefined, 2)}
          </details>
        </Panel>

        <Panel title={t('4. Prüfen und senden')} tour="tendlc-submit" wide>
          <ul className="tdlc-summary">
            <li className={brandErrors ? 'bad' : 'ok'}>{brandErrors ? t('Firma und Ansprechpartner: {n} Angaben fehlen oder sind falsch', { n: brandErrors }) : t('Firma und Ansprechpartner: vollständig')}</li>
            <li className={campaignErrors ? 'bad' : 'ok'}>{campaignErrors ? t('Kampagne: {n} Angaben fehlen oder sind falsch', { n: campaignErrors }) : t('Kampagne: vollständig')}</li>
            {warnings > 0 && <li className="warn">{t('{n} Hinweise auf häufige Ablehnungsgründe (gelb markiert)', { n: warnings })}</li>}
            <li className={eligible.length ? 'ok' : 'warn'}>{eligible.length ? t('{n} US-Nummern kommen in die Kampagne', { n: eligible.length }) : t('Noch keine US-Ortsnummer. Gebührenfreie Nummern brauchen eine eigene Prüfung bei Twilio.')}</li>
          </ul>
          {dirty && <p className="muted small">{t('Ungespeicherte Änderungen: die Prüfung oben zeigt den gespeicherten Stand.')}</p>}
          <p className="muted small">
            {t('Twilio berechnet Gebühren für die Marke, die Prüfung der Kampagne und monatlich für die Kampagne, auf dem Twilio-Konto dieses Sub-Accounts.')}{' '}
            <a href={FEES} target="_blank" rel="noreferrer">
              {t('Aktuelle Gebühren bei Twilio')}
            </a>
          </p>
          <div className="actions">
            {!campaignLocked && (
              <button className="btn secondary" disabled={!dirty || !!busy} onClick={() => void save()}>
                {t('Speichern und prüfen')}
              </button>
            )}
            {viaApp && !s.sids.brand && (
              <button className="btn" disabled={!!busy || !s.ready.twilio || brandErrors > 0} onClick={() => void submitBrand()}>
                {busy === 'brand' ? t('Wird gesendet …') : t('Marke registrieren')}
              </button>
            )}
            {viaApp && s.sids.brand && !s.sids.campaign && (
              <button className="btn" disabled={!!busy || s.status !== 'brand_approved' || campaignErrors > 0} onClick={() => void submitCampaign()}>
                {busy === 'campaign' ? t('Wird gesendet …') : t('Kampagne registrieren')}
              </button>
            )}
            {!s.ready.reseller && !s.linked_existing && (
              <a className="btn" href={CONSOLE} target="_blank" rel="noreferrer">
                {t('In der Twilio-Konsole registrieren')}
              </a>
            )}
          </div>
          {viaApp && s.sids.brand && s.status === 'brand_pending' && <p className="muted small">{t('Die Kampagne lässt sich registrieren, sobald die Marke freigegeben ist. „Status prüfen“ fragt Twilio.')}</p>}
          {!s.ready.reseller && !s.linked_existing && (
            <p className="muted small">{t('Ohne Twilio-Partnerprofil der Agentur läuft die Registrierung in der Twilio-Konsole. Die geprüften Angaben und Texte von hier lassen sich dort einfügen; danach die SIDs unter „Schon in der Twilio-Konsole registriert?“ eintragen.')}</p>
          )}
        </Panel>
      </div>
    </Tl>
  );
}

/** Agency admins: the agency's Twilio ISV profile, needed to register sub-accounts from here. */
function AgencySetup({ initial, onSaved }: { initial?: { primary_profile_sid: string; email: string }; onSaved: () => void }) {
  const t = useT('tendlc');
  const [v, setV] = useState({ primary_profile_sid: initial?.primary_profile_sid ?? '', email: initial?.email ?? '' });
  const save = async () => {
    if (await act(() => api.put('/api/agency/ten-dlc', v), t('Gespeichert'))) onSaved();
  };
  return (
    <Panel
      title={t('Agentur: Twilio-Partnerprofil')}
      sub={t('Einmal für alle Sub-Accounts. Damit registriert NeatoOS die Firmen deiner Kunden direkt bei Twilio. Das Profil legst du in der Twilio-Konsole an (Trust Hub → Customer Profiles, Typ „ISV Reseller or Partner“).')}
      tour="tendlc-agency"
      wide
    >
      <div className="grid2">
        <Field label={t('Primary Customer Profile SID')} hint={t('Beginnt mit BU, nach der Freigabe durch Twilio.')}>
          <Input value={v.primary_profile_sid} placeholder={PH.bu} onChange={(x) => setV({ ...v, primary_profile_sid: x.trim() })} />
        </Field>
        <Field label={t('E-Mail für Statusmeldungen von Twilio')} hint={t('Eine Adresse der Agentur, nicht die des Kunden.')}>
          <Input value={v.email} type="email" onChange={(x) => setV({ ...v, email: x.trim() })} />
        </Field>
      </div>
      <button className="btn secondary" onClick={() => void save()}>
        {t('Speichern')}
      </button>
    </Panel>
  );
}

/** Registered in the Twilio Console: the SIDs, so the status and number linking work here too. */
function LinkExisting({ linked, onLinked }: { linked: boolean; onLinked: (r: any) => void }) {
  const t = useT('tendlc');
  const [mg, setMg] = useState('');
  const [bn, setBn] = useState('');
  const link = async () => {
    const r = await act(() => api.post('/api/ten-dlc/link-existing', { messaging_service_sid: mg, brand_sid: bn }), t('Verknüpft'));
    if (r) onLinked(r);
  };
  return (
    <Panel title={t('Schon in der Twilio-Konsole registriert?')} sub={t('Trage die SIDs ein, dann zeigt NeatoOS den Stand und verknüpft neue Nummern.')} tour="tendlc-link" wide>
      {linked && <Callout>{t('Verknüpft. Neue SIDs ersetzen die bisherigen.')}</Callout>}
      <div className="grid2">
        <Field label={t('Messaging Service SID')} hint={t('Twilio-Konsole → Messaging → Services, beginnt mit MG')}>
          <Input value={mg} placeholder={PH.mg} onChange={(x) => setMg(x.trim())} />
        </Field>
        <Field label={t('Brand SID (optional)')} hint={t('Regulatory Compliance → Brands, beginnt mit BN')}>
          <Input value={bn} placeholder={PH.bn} onChange={(x) => setBn(x.trim())} />
        </Field>
      </div>
      <button className="btn secondary" disabled={!mg} onClick={() => void link()}>
        {t('Verknüpfen')}
      </button>
    </Panel>
  );
}
