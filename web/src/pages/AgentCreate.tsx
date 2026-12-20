import { useMemo, useState } from 'react';
import { Check as CheckIcon, LoaderCircle } from 'lucide-react';
import { Icon } from '../icons';
import { api } from '../api';
import { useLocale, useT } from '../i18n';
import { Field, Input, Modal, act, navigate } from '../ui';

/**
 * "KI-Agent erstellen" (KI-Agenten page): three ways to start, like Votel.ai and GoHighLevel – from the company's website (the
 * server reads the pages, the AI writes facts and FAQ, the pages become knowledge), from a use case (industry → use cases →
 * identity → review) or from scratch. Each ends in the agent editor (pages/AgentBuilder.tsx). Server: POST /api/chat-agents/starter.
 */

type Method = 'website' | 'use_case' | 'scratch';
const DEFAULT_NAME = 'Sara';

const INDUSTRIES: [string, string][] = [
  ['retail', 'Handel & E-Commerce'],
  ['healthcare', 'Gesundheit & Medizin'],
  ['finance', 'Finanzen & Banken'],
  ['real_estate', 'Immobilien'],
  ['education', 'Bildung & Training'],
  ['hospitality', 'Gastgewerbe & Reisen'],
  ['automotive', 'Automobil'],
  ['professional', 'Dienstleistungen'],
  ['tech', 'Technologie & Software'],
  ['government', 'Behörden & Öffentliches'],
  ['food', 'Essen & Getränke'],
  ['manufacturing', 'Produktion'],
  ['fitness', 'Fitness & Wellness'],
  ['legal', 'Recht'],
  ['nonprofit', 'Gemeinnützig'],
  ['media', 'Medien & Unterhaltung'],
  ['home_services', 'Handwerk & Hausservice'],
  ['other', 'Sonstiges'],
];

const USE_CASES: [string, string, string][] = [
  ['receptionist', 'Empfang & Anrufannahme', 'Beantwortet Fragen zu Leistungen, Zeiten und Ablauf und gibt den Rest ans Team.'],
  ['lead_qualify', 'Leads qualifizieren', 'Findet Bedarf, Dringlichkeit und Budget heraus und nimmt die Kontaktdaten auf.'],
  ['booking', 'Termine buchen', 'Fragt nach Anliegen und Wunschzeit und bietet freie Termine an.'],
  ['support', 'Kundenservice & FAQ', 'Beantwortet Fragen bestehender Kunden aus dem Wissen und den FAQ.'],
  ['reactivation', 'Kunden zurückgewinnen', 'Begrüßt frühere Kunden und bietet einen neuen Termin oder ein Angebot an.'],
];

export function CreateAgentModal({ onClose, folder }: { onClose: () => void; folder?: string }) {
  const t = useT('settings');
  const locale = useLocale();
  const [method, setMethod] = useState<Method | null>(null);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ url: '', name: '', assistant_name: '', business: '', industry: '', use_cases: [] as string[] });
  const [q, setQ] = useState('');
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });

  const steps = method === 'website' ? [t('Art'), t('Website'), t('Aufbau')] : method === 'use_case' ? [t('Art'), t('Branche'), t('Anwendungsfälle'), t('Identität'), t('Prüfen')] : method === 'scratch' ? [t('Art'), t('Identität')] : [];
  const industries = useMemo(() => INDUSTRIES.map(([id, label]) => [id, t(label)] as [string, string]).filter(([, l]) => !q.trim() || l.toLowerCase().includes(q.trim().toLowerCase())), [q, t]);

  const create = async () => {
    setBusy(true);
    const body = { method, lang: locale === 'en' || locale === 'es' ? locale : 'de', ...f, name: f.name.trim() };
    const r = await act(() => api.post<{ id: string; ai_used?: boolean; ai_note?: string }>('/api/chat-agents/starter', body));
    if (r && folder) await api.patch(`/api/chat-agents/${r.id}`, { folder }).catch(() => undefined);
    setBusy(false);
    if (!r) return;
    if (method === 'website' && !r.ai_used) sessionStorage.setItem('pghl.agent.note', r.ai_note ? t('Die Website ist als Wissen gespeichert. Fakten und FAQ konnte die KI nicht schreiben: {e}', { e: r.ai_note }) : t('Die Website ist als Wissen gespeichert.'));
    onClose();
    navigate(`ai-agents/${r.id}`);
  };

  const pick = (m: Method) => {
    setMethod(m);
    setStep(1);
  };
  const back = () => (step <= 1 ? (setMethod(null), setStep(0)) : setStep(step - 1));
  const next = () => setStep(step + 1);
  const canNext = method === 'use_case' ? (step === 1 ? !!f.industry : step === 2 ? f.use_cases.length > 0 : true) : true;
  const last = step === steps.length - 1 || (method === 'website' && step === 1);

  const footer = method ? (
    <div className="ab-wiz-foot">
      <button className="btn secondary" onClick={back} disabled={busy}>
        {t('Zurück')}
      </button>
      <span className="muted">{t('Schritt {n} von {m}', { n: step + 1, m: steps.length })}</span>
      {last ? (
        <button className="btn" onClick={create} disabled={busy || (method === 'website' && !f.url.trim())}>
          {busy ? <LoaderCircle size={15} className="ab-spin" /> : null} {method === 'website' ? t('Website analysieren') : t('Agent erstellen')}
        </button>
      ) : (
        <button className="btn" onClick={next} disabled={!canNext}>
          {t('Weiter')}
        </button>
      )}
    </div>
  ) : undefined;

  return (
    <Modal wide title={t('KI-Agent erstellen')} onClose={() => !busy && onClose()} footer={footer} className="ab-wiz">
      {method && (
        <ol className="ab-steps" aria-label={t('Schritte')}>
          {steps.map((s, i) => (
            <li key={s} className={i < step ? 'done' : i === step ? 'cur' : ''}>
              <span className="ab-step-dot">{i < step ? <CheckIcon size={14} /> : i + 1}</span>
              <span>{s}</span>
            </li>
          ))}
        </ol>
      )}

      {!method && (
        <div className="ab-start">
          <h2>{t('Wie möchtest du starten?')}</h2>
          <p className="muted">{t('Wähle einen Startpunkt. Alles lässt sich danach ändern.')}</p>
          <div className="ab-methods">
            <button className="ab-method rec" onClick={() => pick('website')}>
              <span className="ab-rec">{t('Empfohlen')}</span>
              <span className="ab-method-ico">
                <Icon name="website" size={22} />
              </span>
              <strong>{t('Mit einer Website starten')}</strong>
              <em>{t('Am schnellsten')}</em>
              <span>{t('Wir lesen deine Website und füllen alles vor: FAQ, Fakten und den Prompt.')}</span>
            </button>
            <button className="ab-method" onClick={() => pick('use_case')}>
              <span className="ab-method-ico">
                <Icon name="sparkles" size={22} />
              </span>
              <strong>{t('Aus einem Anwendungsfall')}</strong>
              <em>{t('Schnell eingerichtet')}</em>
              <span>{t('Vorlagen für Empfang, Leads, Terminbuchung, Kundenservice und Rückgewinnung.')}</span>
            </button>
            <button className="ab-method" onClick={() => pick('scratch')}>
              <span className="ab-method-ico">
                <Icon name="ai" size={22} />
              </span>
              <strong>{t('Von Grund auf')}</strong>
              <em>{t('Für Selbermacher')}</em>
              <span>{t('Sag deinem neuen Agenten selbst, was er tun soll – schnell, einfach, volle Kontrolle.')}</span>
            </button>
          </div>
        </div>
      )}

      {method === 'website' && step === 1 && (
        <div className="ab-pane">
          <div className="ab-pane-ico">
            <Icon name="website" size={26} />
          </div>
          <h2>{t('Wie lautet deine Website?')}</h2>
          <p className="muted">{t('Wir lesen deine Website, um zu verstehen, was dein Unternehmen tut, und füllen Prompt, Begrüßung, FAQ und wichtige Fakten vor.')}</p>
          <Field label={t('Website-Adresse')}>
            <Input value={f.url} onChange={(v) => set({ url: v })} placeholder="https://yourbusiness.com" autoFocus onKeyDown={(e) => e.key === 'Enter' && f.url.trim() && !busy && void create()} />
          </Field>
          <Field label={t('Name im Gespräch (optional)')} hint={t('Leer lassen: wir wählen einen Namen.')}>
            <Input value={f.assistant_name} onChange={(v) => set({ assistant_name: v })} placeholder={t('z. B. Sara')} />
          </Field>
          {busy && (
            <p className="ab-busy">
              <LoaderCircle size={16} className="ab-spin" /> {t('Lese die Website und schreibe Wissen und Prompt – das dauert etwa eine halbe Minute …')}
            </p>
          )}
        </div>
      )}

      {method === 'use_case' && step === 1 && (
        <div className="ab-pane">
          <h2>{t('Wähle deine Branche')}</h2>
          <p className="muted">{t('So zeigen wir passende Vorlagen.')}</p>
          <Input value={q} onChange={setQ} placeholder={t('Branche suchen …')} aria-label={t('Branche suchen …')} />
          <div className="ab-grid">
            {industries.map(([id, label]) => (
              <button key={id} className={`ab-chip${f.industry === id ? ' on' : ''}`} onClick={() => set({ industry: id })} aria-pressed={f.industry === id}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {method === 'use_case' && step === 2 && (
        <div className="ab-pane">
          <h2>{t('Was soll der Agent tun?')}</h2>
          <p className="muted">{t('Wähle einen oder mehrere Anwendungsfälle.')}</p>
          <div className="ab-cases">
            {USE_CASES.map(([id, label, desc]) => {
              const on = f.use_cases.includes(id);
              return (
                <button key={id} className={`ab-case${on ? ' on' : ''}`} aria-pressed={on} onClick={() => set({ use_cases: on ? f.use_cases.filter((x) => x !== id) : [...f.use_cases, id] })}>
                  <strong>{t(label)}</strong>
                  <span>{t(desc)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {((method === 'use_case' && step === 3) || (method === 'scratch' && step === 1)) && (
        <div className="ab-pane">
          <h2>{t('Wer ist dein Agent?')}</h2>
          <div className="row">
            <Field label={t('Name im Gespräch')}>
              <Input value={f.assistant_name} onChange={(v) => set({ assistant_name: v })} placeholder={t('z. B. Sara')} autoFocus />
            </Field>
            <Field label={t('Firma')} hint={t('Leer: der Name dieses Unterkontos')}>
              <Input value={f.business} onChange={(v) => set({ business: v })} placeholder={t('z. B. Allure Dental')} />
            </Field>
          </div>
          <Field label={t('Name des Agenten (nur intern)')} hint={t('Leer: der Firmenname')}>
            <Input value={f.name} onChange={(v) => set({ name: v })} />
          </Field>
        </div>
      )}

      {method === 'use_case' && step === 4 && (
        <div className="ab-pane">
          <h2>{t('Alles bereit?')}</h2>
          <dl className="ab-review">
            <dt>{t('Branche')}</dt>
            <dd>{t(INDUSTRIES.find(([id]) => id === f.industry)?.[1] ?? '')}</dd>
            <dt>{t('Anwendungsfälle')}</dt>
            <dd>{f.use_cases.map((u) => t(USE_CASES.find(([id]) => id === u)?.[1] ?? u)).join(', ')}</dd>
            <dt>{t('Name im Gespräch')}</dt>
            <dd>{f.assistant_name || DEFAULT_NAME}</dd>
            <dt>{t('Firma')}</dt>
            <dd>{f.business || '—'}</dd>
          </dl>
          <p className="muted">{t('Danach landest du im Editor: Prompt, Wissen und Stimme anpassen und den Agenten testen, bevor er auf eine Website kommt.')}</p>
        </div>
      )}
    </Modal>
  );
}
