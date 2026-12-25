import { useEffect, useMemo, useState } from 'react';
import { api, currentCurrency, d, money } from '../api';
import { Icon, type IconName } from '../icons';
import { Badge, Check, Field, Input, Modal, Spinner, act, confirmDialog, navigate, toast, useLoad, useSearch } from '../ui';
import { fmtMoney, getLocale, intlLocale, useT } from '../i18n';

/**
 * SaaS mode: usage pricing and the prepaid balance (server: services/saas-pricing.ts, modules/saas-wallet.ts).
 * - Agency: the "Nutzung & Preise" tab of the plan editor (profit goal and minimum, prepaid balance, every tool with
 *   Off / Limited / Unlimited, allowance, what happens after it, price and profit, a sample customer), the guided
 *   first plan, and the balance box on a client.
 * - Sub-account: the balance card with top-ups, what is included this month and how fast it goes, phone numbers,
 *   recent activity and invoices (Settings → Subscription & billing).
 */

export const SERVICES_UI: { key: string; group: string; label: string; units: string; one: string; hint: string; stock?: boolean; metered?: boolean }[] = [
  { key: 'ai_minutes', group: 'ai', label: 'KI-Anrufminuten', units: 'Minuten', one: 'Minute', hint: 'Jede Minute, die ein KI-Telefonagent am Telefon spricht.', metered: true },
  { key: 'ai', group: 'ai', label: 'KI-Assistent & Texte', units: 'Anfragen', one: 'Anfrage', hint: 'Fragen an den KI-Assistenten, KI-Texte und Chat-Agenten auf Websites.', metered: true },
  { key: 'sms', group: 'messages', label: 'SMS', units: 'SMS', one: 'SMS', hint: 'Gesendete SMS, auch aus Workflows und Kampagnen.', metered: true },
  { key: 'emails', group: 'messages', label: 'E-Mails', units: 'E-Mails', one: 'E-Mail', hint: 'Kampagnen und einzelne E-Mails.', metered: true },
  { key: 'phone_minutes', group: 'phone', label: 'Anrufminuten', units: 'Minuten', one: 'Minute', hint: 'Angenommene Anrufe ohne KI, ein- und ausgehend.', metered: true },
  { key: 'numbers', group: 'phone', label: 'Telefonnummern', units: 'Nummern', one: 'Nummer', hint: 'Eigene Telefonnummern des Kunden, je Monat berechnet.', stock: true },
  { key: 'contacts', group: 'team', label: 'Kontakte', units: 'Kontakte', one: 'Kontakt', hint: 'Gespeicherte Kontakte.', stock: true },
  { key: 'users', group: 'team', label: 'Nutzer', units: 'Nutzer', one: 'Nutzer', hint: 'Logins des Kunden (Agentur-Admins zählen nicht).', stock: true },
];
const GROUPS: [string, string, IconName][] = [
  ['ai', 'KI', 'ai'],
  ['messages', 'SMS & E-Mail', 'email'],
  ['phone', 'Telefon', 'phone'],
  ['team', 'Kontakte & Team', 'contacts'],
];
const DEFAULT_ALLOW: Record<string, number> = { ai_minutes: 300, ai: 200, sms: 500, emails: 5000, phone_minutes: 300, numbers: 1, contacts: 2500, users: 3 };
export const GOALS = [0.65, 0.7, 0.75, 0.8];
export const FLOORS = [0.5, 0.6, 0.65];
export const TOPUP_CHOICES = [1000, 2500, 5000, 10000, 25000];
export const DEFAULT_PRICING = { goal: 0.8, floor: 0.65 };
export const DEFAULT_WALLET = { monthly_gift_cents: 1000, topups: [2500, 5000, 10000], auto_topup: true };

/** Same rounding as the server (services/saas-pricing.ts): at or above 10 ct up to the cent, below that to 1/100 ct. */
export function nicePrice(cents: number) {
  if (!(cents > 0)) return 0;
  if (cents >= 10) return Math.ceil(cents - 1e-9);
  return Math.ceil(cents * 100 - 1e-9) / 100;
}
export const priceFor = (cost: number, share: number) => nicePrice(cost / (1 - Math.min(0.95, Math.max(0, share))));
const marginOf = (price: number, cost: number) => (price > 0 ? (price - cost) / price : cost > 0 ? -1 : 0);
const pct = (x: number) => `${Math.round(x * 100)} %`;
/** A price per unit: cents with up to 4 decimals below 10 ct ($0.0415), else normal money. */
export const unitMoney = (cents: number, currency?: string) => fmtMoney(cents, currency || currentCurrency(), { minimumFractionDigits: 2, maximumFractionDigits: cents < 10 ? 4 : 2 });
/** A unit word inside a sentence: lower case outside German ("each extra email"), keeping abbreviations like SMS. */
const inText = (w: string) => (getLocale() === 'de' || w === w.toUpperCase() ? w : w.toLowerCase());
const num = (v: string | number | null | undefined) => Number(String(v ?? '').replace(',', '.'));

type Mode = 'off' | 'limited' | 'unlimited';
/** How a service is set in the plan form (limits as strings, '' = unlimited). */
export function modeOf(f: any, k: string): Mode {
  const v = f.limits?.[k];
  if (v === '' || v === null || v === undefined) return 'unlimited';
  return Number(v) === 0 && f.overage?.[k] !== 'wallet' ? 'off' : 'limited';
}

/** A money field typed in whole units ("1.99"), kept in cents; free typing while focused. */
function MoneyInput({ cents, onChange, placeholder }: { cents: number | undefined; onChange: (c: number | undefined) => void; placeholder?: string }) {
  const [text, setText] = useState(cents === undefined ? '' : String(cents / 100));
  useEffect(() => {
    if (cents === undefined) setText('');
    else if (Math.abs(num(text) * 100 - cents) > 1e-6) setText(String(Math.round(cents * 100) / 10000));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cents]);
  return (
    <Input
      value={text}
      inputMode="decimal"
      placeholder={placeholder}
      style={{ width: 96 }}
      onChange={(v) => {
        setText(v);
        const n = num(v);
        onChange(v.trim() === '' || !Number.isFinite(n) ? undefined : Math.round(n * 1_000_000) / 10_000);
      }}
    />
  );
}

// --- plan editor: usage & pricing -----------------------------------------------------------------------

export function PricingTab({ f, setF, settings }: { f: any; setF: (f: any) => void; settings: any }) {
  const t = useT('agency');
  const cost = (k: string) => Number(settings.unit_cost?.[k] ?? 0);
  const goal: number = f.pricing?.goal ?? DEFAULT_PRICING.goal;
  const floor: number = f.pricing?.floor ?? DEFAULT_PRICING.floor;
  const price = (k: string) => (f.prices?.[k] !== undefined ? Number(f.prices[k]) : priceFor(cost(k), goal));
  const priced = (k: string) => {
    const s = SERVICES_UI.find((x) => x.key === k)!;
    const m = modeOf(f, k);
    if (m === 'off' || !(cost(k) > 0)) return false;
    return k === 'numbers' || (s.metered && m === 'limited' && (f.overage?.[k] ?? 'block') !== 'block');
  };
  const low = SERVICES_UI.filter((s) => priced(s.key) && marginOf(price(s.key), cost(s.key)) < floor - 1e-9);
  const setPrice = (k: string, c: number | undefined) => {
    const prices = { ...(f.prices ?? {}) };
    if (c === undefined) delete prices[k];
    else prices[k] = c;
    setF({ ...f, prices });
  };
  const raiseAll = () => {
    const prices = { ...(f.prices ?? {}) };
    for (const s of low) prices[s.key] = priceFor(cost(s.key), floor);
    setF({ ...f, prices });
  };
  const setMode = (k: string, m: Mode) => {
    const limits = { ...f.limits };
    const overage = { ...f.overage };
    const s = SERVICES_UI.find((x) => x.key === k)!;
    if (m === 'off') {
      limits[k] = '0';
      if (s.metered) overage[k] = 'block';
    } else if (m === 'unlimited') limits[k] = '';
    else {
      limits[k] = String(Number(f.limits?.[k]) > 0 ? f.limits[k] : DEFAULT_ALLOW[k] ?? 100);
      if (s.metered && overage[k] !== 'bill') overage[k] = f.wallet ? 'wallet' : 'block';
    }
    setF({ ...f, limits, overage });
  };
  const wallet = f.wallet;
  const setWallet = (w: any) => setF({ ...f, wallet: w });
  const sample = SERVICES_UI.find((x) => x.key === 'ai_minutes')!;

  return (
    <div className="pricing-tab">
      <div className="card pricing-goal">
        <div className="pricing-card-head">
          <h4>{t('Dein Gewinnziel')}</h4>
          <span className="muted small">{t('Jeder Preis wird daraus berechnet. Einzelne Preise änderst du unten nur, wenn du willst.')}</span>
        </div>
        <div className="pricing-line">
          <span>{t('Behalte')}</span>
          <span className="seg">
            {GOALS.map((g) => (
              <button key={g} type="button" className={Math.abs(goal - g) < 1e-6 ? 'on' : ''} onClick={() => setF({ ...f, pricing: { goal: g, floor: Math.min(floor, g) } })}>
                {pct(g)}
              </button>
            ))}
          </span>
          <span>{t('von dem, was Kunden zahlen.')}</span>
        </div>
        <div className="pricing-line">
          <span>{t('Warne mich, wenn etwas unter')}</span>
          <span className="seg">
            {FLOORS.map((g) => (
              <button key={g} type="button" className={Math.abs(floor - g) < 1e-6 ? 'on' : ''} onClick={() => setF({ ...f, pricing: { goal, floor: Math.min(g, goal) } })}>
                {pct(g)}
              </button>
            ))}
          </span>
          <span>{t('Gewinn fällt.')}</span>
        </div>
        {cost(sample.key) > 0 && (
          <p className="muted small pricing-example">
            <Icon name="idea" size={14} />{' '}
            {t('Beispiel: Eine KI-Anrufminute kostet dich {cost}. Bei {goal} Gewinn zahlt dein Kunde {price} und du behältst {keep} je Minute.', {
              cost: unitMoney(cost(sample.key)),
              goal: pct(goal),
              price: unitMoney(priceFor(cost(sample.key), goal)),
              keep: unitMoney(priceFor(cost(sample.key), goal) - cost(sample.key)),
            })}{' '}
            {t('Alle Kosten sind Schätzwerte. Deine echten Preise trägst du unter SaaS → Einstellungen → Deine Kosten je Einheit ein.')}
          </p>
        )}
        {low.length > 0 && (
          <div className="pricing-alert" role="status">
            <Icon name="flag" size={16} />
            <span className="grow">{t('{n} Preise liegen unter deinem Mindestgewinn von {floor}: {list}', { n: String(low.length), floor: pct(floor), list: low.map((s) => t(s.label)).join(', ') })}</span>
            <button type="button" className="btn small" onClick={raiseAll}>
              {t('Auf meinen Mindestgewinn anheben')}
            </button>
          </div>
        )}
      </div>

      <div className="card">
        <div className="pricing-card-head">
          <h4>{t('Guthaben')}</h4>
          <Check checked={!!wallet} onChange={(on) => setWallet(on ? { ...DEFAULT_WALLET } : null)} label={t('Kunden zahlen Nutzung über dem Kontingent aus einem Guthaben')} />
        </div>
        {wallet ? (
          <div className="grid3">
            <Field label={t('Geschenktes Guthaben pro Monat')} hint={t('Kommt bei jeder Verlängerung dazu, damit ein voller Monat den Kunden nicht ausbremst.')}>
              <MoneyInput cents={wallet.monthly_gift_cents} onChange={(c) => setWallet({ ...wallet, monthly_gift_cents: Math.max(0, Math.round(c ?? 0)) })} placeholder="0" />
            </Field>
            <Field label={t('Aufladebeträge zur Auswahl')} hint={t('Aufladen ist reines Guthaben. Dein Gewinn steckt in den Preisen je Einheit.')}>
              <div className="chips">
                {TOPUP_CHOICES.map((c) => {
                  const on = wallet.topups.includes(c);
                  return (
                    <button key={c} type="button" className={`chip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setWallet({ ...wallet, topups: on ? wallet.topups.filter((x: number) => x !== c) : [...wallet.topups, c].sort((a: number, b: number) => a - b) })}>
                      {money(c, f.currency)}
                    </button>
                  );
                })}
              </div>
            </Field>
            <Field label={t('Automatisch aufladen')}>
              <Check checked={wallet.auto_topup} onChange={(v) => setWallet({ ...wallet, auto_topup: v })} label={t('Kunden dürfen automatisches Aufladen mit ihrer Karte einschalten')} />
            </Field>
          </div>
        ) : (
          <p className="muted small" style={{ margin: 0 }}>
            {t('Ohne Guthaben stoppt ein Werkzeug, wenn das Monatskontingent aufgebraucht ist, oder die Nutzung kommt auf die nächste Stripe-Rechnung.')}
          </p>
        )}
      </div>

      {GROUPS.map(([g, gl, icon]) => (
        <div key={g} className="card pricing-group">
          <h4>
            <Icon name={icon} size={16} /> {t(gl)}
          </h4>
          {SERVICES_UI.filter((s) => s.group === g).map((s) => {
            const m = modeOf(f, s.key);
            const after = f.overage?.[s.key] ?? 'block';
            const c = cost(s.key);
            const p = price(s.key);
            const keep = p - c;
            const isLow = priced(s.key) && marginOf(p, c) < floor - 1e-9;
            const own = f.prices?.[s.key] !== undefined;
            return (
              <div key={s.key} className="svc-row">
                <div className="svc-top">
                  <div className="svc-name">
                    <strong>{t(s.label)}</strong>
                    <div className="muted small">{t(s.hint)}</div>
                  </div>
                  <span className="seg" role="group" aria-label={t(s.label)}>
                    {(['off', 'limited', 'unlimited'] as Mode[]).map((x) => (
                      <button key={x} type="button" className={m === x ? 'on' : ''} aria-pressed={m === x} onClick={() => setMode(s.key, x)}>
                        {x === 'off' ? t('Aus') : x === 'limited' ? t('Begrenzt') : t('Unbegrenzt')}
                      </button>
                    ))}
                  </span>
                </div>
                {m === 'limited' && (
                  <div className="svc-line">
                    <Input type="number" min={0} value={f.limits[s.key]} onChange={(v) => setF({ ...f, limits: { ...f.limits, [s.key]: v } })} style={{ width: 110 }} aria-label={t('Kontingent')} />
                    <span className="muted">{s.stock ? t('{units} inklusive', { units: t(s.units) }) : t('{units} pro Monat inklusive', { units: t(s.units) })}</span>
                    {s.metered && (
                      <span className="seg svc-after">
                        <button type="button" className={after === 'wallet' ? 'on' : ''} disabled={!wallet} title={wallet ? undefined : t('Erst oben das Guthaben einschalten')} onClick={() => setF({ ...f, overage: { ...f.overage, [s.key]: 'wallet' } })}>
                          {t('Danach aus dem Guthaben')}
                        </button>
                        <button type="button" className={after === 'block' ? 'on' : ''} onClick={() => setF({ ...f, overage: { ...f.overage, [s.key]: 'block' } })}>
                          {t('Danach pausieren bis nächsten Monat')}
                        </button>
                        {after === 'bill' && (
                          <button type="button" className="on">
                            {t('Auf die nächste Rechnung')}
                          </button>
                        )}
                      </span>
                    )}
                  </div>
                )}
                {priced(s.key) && (
                  <div className="svc-money-lead muted small">
                    {s.key === 'numbers'
                      ? t('Jede weitere Nummer, pro Monat:')
                      : t('Jede weitere {one} nach den {n} inklusive:', { one: inText(t(s.one)), n: String(f.limits[s.key] ?? 0) })}
                  </div>
                )}
                {priced(s.key) && (
                  <div className="svc-money">
                    <span>
                      {t('Kostet dich')} <b>{unitMoney(c, f.currency)}</b>
                    </span>
                    <span aria-hidden="true">→</span>
                    <span>
                      {t('Kunde zahlt')} <b>{unitMoney(p, f.currency)}</b>
                      {s.key === 'numbers' ? ` ${t('je weitere Nummer / Monat')}` : ''}
                    </span>
                    <span aria-hidden="true">→</span>
                    <span className={isLow ? 'svc-low' : 'svc-keep'}>
                      {t('Du behältst {keep} ({pct})', { keep: unitMoney(keep, f.currency), pct: pct(marginOf(p, c)) })}
                    </span>
                    {own ? (
                      <span className="svc-own">
                        <MoneyInput cents={f.prices[s.key]} onChange={(v) => setPrice(s.key, v ?? 0)} />
                        <button type="button" className="btn small ghost" onClick={() => setPrice(s.key, undefined)}>
                          {t('Gewinnziel nutzen')}
                        </button>
                      </span>
                    ) : (
                      <button type="button" className="btn small ghost" onClick={() => setPrice(s.key, p)}>
                        {t('Eigenen Preis festlegen')}
                      </button>
                    )}
                  </div>
                )}
                {m === 'limited' && s.metered && c > 0 && num(f.limits[s.key]) > 0 && (
                  <div className="muted small svc-included">
                    {t('Die {n} inklusiven {units} kosten dich höchstens {total} im Monat – das deckt dein Tarifpreis.', {
                      n: String(num(f.limits[s.key])),
                      units: inText(t(s.units)),
                      total: unitMoney(num(f.limits[s.key]) * c, f.currency),
                    })}
                  </div>
                )}
                {isLow && (
                  <div className="svc-warn">
                    <Icon name="flag" size={14} /> {t('Unter deinem Mindestgewinn von {floor}.', { floor: pct(floor) })}{' '}
                    <button type="button" className="btn small" onClick={() => setPrice(s.key, priceFor(c, floor))}>
                      {t('Auf {price} anheben', { price: unitMoney(priceFor(c, floor), f.currency) })}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}

      <SampleCustomer f={f} cost={cost} price={price} goal={goal} floor={floor} />
    </div>
  );
}

const PERSONAS: [string, string, Record<string, number>][] = [
  ['Zahnarztpraxis mit KI-Empfang', 'Viele Anrufe, viele Erinnerungen', { ai_minutes: 820, ai: 400, sms: 900, emails: 3000, phone_minutes: 300, numbers: 2 }],
  ['Coach, allein', 'Viele E-Mails, wenige Anrufe', { ai_minutes: 60, ai: 300, sms: 150, emails: 8000, phone_minutes: 120, numbers: 1 }],
  ['Volles Friseurstudio', 'SMS und Buchungen den ganzen Tag', { ai_minutes: 200, ai: 150, sms: 2500, emails: 1500, phone_minutes: 600, numbers: 1 }],
];

/** A sample month: what the customer pays, what it costs you, what you keep. */
function SampleCustomer({ f, cost, price, goal, floor }: { f: any; cost: (k: string) => number; price: (k: string) => number; goal: number; floor: number }) {
  const t = useT('agency');
  const [pick, setPick] = useState(0);
  const usage = PERSONAS[pick][2];
  const planCents = Math.round(num(f.price_month || 0) * 100);
  const lines: [string, number][] = [];
  let costs = 0;
  for (const s of SERVICES_UI) {
    const want = usage[s.key] ?? 0;
    if (!want) continue;
    const m = modeOf(f, s.key);
    if (m === 'off') continue;
    const allow = m === 'unlimited' ? Infinity : num(f.limits[s.key]);
    const after = f.overage?.[s.key] ?? 'block';
    const extra = Math.max(0, want - allow);
    const paid = s.key === 'numbers' || after !== 'block';
    const used = paid ? want : Math.min(want, allow);
    costs += used * cost(s.key);
    if (extra > 0 && paid) lines.push([t('{label} über dem Kontingent ({n})', { label: t(s.label), n: extra.toLocaleString(intlLocale()) }), extra * price(s.key)]);
  }
  const pays = planCents + lines.reduce((a, [, v]) => a + v, 0);
  const keep = pays - costs;
  const share = pays > 0 ? keep / pays : 0;
  const tone = share >= goal - 1e-9 ? 'good' : share >= floor ? 'ok' : 'low';
  return (
    <div className="card sample-customer">
      <h4>{t('Probier es an einem Kunden aus')}</h4>
      <div className="chips" style={{ marginBottom: 10 }}>
        {PERSONAS.map(([n, sub], i) => (
          <button key={n} type="button" className={`chip${i === pick ? ' on' : ''}`} aria-pressed={i === pick} onClick={() => setPick(i)} title={t(sub)}>
            {t(n)}
          </button>
        ))}
      </div>
      <table className="t sample-bill">
        <tbody>
          <tr>
            <td>{t('Tarif (Beispielpreis)')}</td>
            <td className="num">{money(planCents, f.currency)}</td>
          </tr>
          {lines.map(([l, v]) => (
            <tr key={l}>
              <td>{l}</td>
              <td className="num">{money(Math.round(v), f.currency)}</td>
            </tr>
          ))}
          <tr className="sum">
            <td>{t('Kunde zahlt')}</td>
            <td className="num">{money(Math.round(pays), f.currency)}</td>
          </tr>
          <tr>
            <td className="muted">{t('Deine Kosten')}</td>
            <td className="num muted">− {money(Math.round(costs), f.currency)}</td>
          </tr>
          <tr className="sum">
            <td>{t('Du behältst')}</td>
            <td className={`num keep-${tone}`}>{money(Math.round(keep), f.currency)}</td>
          </tr>
        </tbody>
      </table>
      <div className="profit-meter" aria-label={t('Dein Gewinn bei diesem Kunden: {pct}', { pct: pct(share) })}>
        <div className="profit-meter-head">
          <span>{t('Dein Gewinn bei diesem Kunden')}</span>
          <b className={`keep-${tone}`}>{pct(Math.max(0, share))}</b>
        </div>
        <div className="profit-track">
          <div className={`profit-fill ${tone}`} style={{ width: `${Math.max(0, Math.min(100, share * 100))}%` }} />
          <i style={{ left: `${floor * 100}%` }} title={t('Minimum {pct}', { pct: pct(floor) })} />
          <i className="goal" style={{ left: `${goal * 100}%` }} title={t('Ziel {pct}', { pct: pct(goal) })} />
        </div>
        <div className="profit-legend muted small">
          <span>{t('Minimum {pct}', { pct: pct(floor) })}</span>
          <span>{t('Ziel {pct}', { pct: pct(goal) })}</span>
        </div>
      </div>
      <p className="muted small" style={{ marginBottom: 0 }}>
        {t('Der Großteil deines Gewinns kommt aus der Tarifgebühr, die dich fast nichts kostet. Deshalb dürfen Nutzungspreise etwas niedriger liegen und der Kunde bringt trotzdem dein Ziel. Kosten sind Beispielwerte aus deinen Einstellungen.')}
      </p>
    </div>
  );
}

// --- the guided first plan ---------------------------------------------------------------------------

const WHO: [string, string, string, string][] = [
  ['solo', 'Selbstständige & Coaches', 'Eine Person, viele E-Mails, ein paar Termine.', 'Solo'],
  ['local', 'Lokale Betriebe', 'Praxen, Salons, Handwerk: Anrufe, SMS, Bewertungen.', 'Local Business'],
  ['team', 'Teams & Firmen', 'Mehrere Logins, Pipelines, Kampagnen.', 'Team'],
  ['other', 'Etwas anderes', 'Du gibst ihm gleich selbst einen Namen.', ''],
];
const BASE_AREAS = ['dashboard', 'conversations', 'calendars', 'contacts', 'tasks', 'opportunities', 'funnels', 'forms', 'reviews', 'settings'];
const GROWTH_AREAS = [...BASE_AREAS, 'campaigns', 'workflows', 'payments', 'social', 'helpdesk'];
type Recipe = { id: string; name: string; sub: string; popular?: boolean; features: string[]; limits: Record<string, string>; overage: Record<string, string> };
const RECIPES: Recipe[] = [
  {
    id: 'essentials',
    name: 'Basis',
    sub: 'Kontakte, Postfach, Websites, Termine und Bewertungen.',
    features: BASE_AREAS,
    limits: { contacts: '2500', users: '2', emails: '5000', sms: '300', ai: '100', ai_minutes: '0', phone_minutes: '300', numbers: '1' },
    overage: { emails: 'wallet', sms: 'wallet', ai: 'block', ai_minutes: 'block', phone_minutes: 'wallet' },
  },
  {
    id: 'growth',
    name: 'Wachstum',
    sub: 'Dazu Kampagnen, Automationen, Rechnungen, Social Media und Service.',
    popular: true,
    features: GROWTH_AREAS,
    limits: { contacts: '10000', users: '5', emails: '20000', sms: '1000', ai: '500', ai_minutes: '0', phone_minutes: '600', numbers: '1' },
    overage: { emails: 'wallet', sms: 'wallet', ai: 'wallet', ai_minutes: 'block', phone_minutes: 'wallet' },
  },
  {
    id: 'ai',
    name: 'Mit KI',
    sub: 'Dazu ein KI-Telefonagent, der Anrufe annimmt, und mehr KI im Alltag.',
    features: [...GROWTH_AREAS, 'courses', 'wiki', 'teamchat'],
    limits: { contacts: '', users: '10', emails: '30000', sms: '2000', ai: '2000', ai_minutes: '500', phone_minutes: '1000', numbers: '2' },
    overage: { emails: 'wallet', sms: 'wallet', ai: 'wallet', ai_minutes: 'wallet', phone_minutes: 'wallet' },
  },
];

/** What a typical month of a recipe costs the agency (half of every allowance used, every included number). */
function typicalCost(r: Recipe, costs: Record<string, number>) {
  let c = 0;
  for (const s of SERVICES_UI) {
    const v = r.limits[s.key];
    if (v === undefined || v === '' || v === '0') continue;
    c += (s.key === 'numbers' ? Number(v) : Number(v) * 0.5) * Number(costs[s.key] ?? 0);
  }
  return Math.round(c);
}
/** A monthly price (whole units, ending in 7) that keeps `goal` of a typical month; at least 27. */
export function suggestedPrice(costCents: number, goal = DEFAULT_PRICING.goal) {
  const want = costCents / (1 - goal) / 100;
  let p = Math.ceil(want / 10) * 10 - 3;
  if (p < want) p += 10;
  return Math.max(27, p);
}

export function PlanWizard({ settings, onClose, onCreated }: { settings: any; onClose: () => void; onCreated: (plan: any, edit: boolean) => void }) {
  const t = useT('agency');
  const [step, setStep] = useState(0);
  const [who, setWho] = useState('');
  const [name, setName] = useState('');
  const [recipe, setRecipe] = useState('growth');
  const [price, setPrice] = useState(0);
  const [priced, setPriced] = useState('');
  const [yearly, setYearly] = useState(true);
  const [trial, setTrial] = useState(14);
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<any>(null);
  const r = RECIPES.find((x) => x.id === recipe)!;
  const cost = typicalCost(r, settings.unit_cost ?? {});
  const share = price > 0 ? (price * 100 - cost) / (price * 100) : 0;
  const steps = [t('Für wen?'), t('Was ist drin?'), t('Was kostet es?'), t('Fertig')];
  const create = async () => {
    setBusy(true);
    const body = {
      name: name.trim() || t(r.name),
      description: t(r.sub),
      price_month: price,
      price_year: yearly ? price * 10 : '',
      trial_days: trial,
      features: r.features,
      limits: r.limits,
      overage: r.overage,
      pricing: DEFAULT_PRICING,
      wallet: DEFAULT_WALLET,
      public: true,
    };
    const res = await act(() => api.post('/api/saas/plans', body), t('Tarif angelegt'));
    setBusy(false);
    if (res) {
      setPlan(res);
      setStep(3);
    }
  };
  return (
    <Modal title={t('Dein erster Tarif')} onClose={onClose} wide className="plan-wizard">
      <ol className="wizard-steps">
        {steps.map((s, i) => (
          <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''}>
            <span>{i < step ? <Icon name="check" size={12} /> : i + 1}</span> {s}
          </li>
        ))}
      </ol>
      {step === 0 && (
        <>
          <h3>{t('Für wen ist dieser Tarif?')}</h3>
          <p className="muted">{t('Ein Tarif ist das, was deine Kunden bei dir kaufen: ein Preis, die Werkzeuge, die sie bekommen, und wie viel sie davon nutzen dürfen. Nichts geht live, bevor du es sagst.')}</p>
          <div className="wizard-cards">
            {WHO.map(([id, label, sub, suggest]) => (
              <button
                key={id}
                type="button"
                className={`wizard-card${who === id ? ' on' : ''}`}
                onClick={() => {
                  setWho(id);
                  setName(suggest ? t(suggest) : '');
                }}
              >
                <strong>{t(label)}</strong>
                <span className="muted small">{t(sub)}</span>
              </button>
            ))}
          </div>
          {who && (
            <Field label={t('Name des Tarifs')} hint={t('Den sehen deine Kunden. Später jederzeit änderbar.')}>
              <Input value={name} onChange={setName} placeholder={t('z. B. Local Business')} autoFocus={who === 'other'} />
            </Field>
          )}
        </>
      )}
      {step === 1 && (
        <>
          <h3>{t('Starte mit einem Rezept')}</h3>
          <p className="muted">{t('Statt hundert Schaltern: ein fertiges Paket. Jedes Werkzeug und jedes Kontingent kannst du danach im Editor anpassen.')}</p>
          <p className="muted small">{t('„Typischer Monat“ heißt: dein Kunde nutzt die Hälfte jedes Kontingents. Kosten kommen aus deinen Einstellungen.')}</p>
          <div className="wizard-cards three">
            {RECIPES.map((x) => (
              <button key={x.id} type="button" className={`wizard-card${recipe === x.id ? ' on' : ''}`} onClick={() => setRecipe(x.id)}>
                {x.popular && <Badge tone="blue">{t('Am beliebtesten')}</Badge>}
                <strong>{t(x.name)}</strong>
                <span className="muted small">{t(x.sub)}</span>
                <span className="small">{t('Ein typischer Monat kostet dich etwa {cost}', { cost: money(typicalCost(x, settings.unit_cost ?? {})) })}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {step === 2 && (
        <>
          <h3>{t('Was soll er kosten?')}</h3>
          <div className="wizard-price">
            <button type="button" className="btn secondary" aria-label={t('Weniger')} onClick={() => setPrice(Math.max(0, price - 10))}>
              −
            </button>
            <div>
              <Input type="number" min={0} value={price} onChange={(v) => setPrice(Math.max(0, Math.round(num(v) || 0)))} style={{ width: 110, fontSize: 24, textAlign: 'center' }} aria-label={t('Preis pro Monat')} />
              <div className="muted small">{t('pro Monat')}</div>
            </div>
            <button type="button" className="btn secondary" aria-label={t('Mehr')} onClick={() => setPrice(price + 10)}>
              +
            </button>
          </div>
          <p className="muted small" style={{ textAlign: 'center', margin: '4px 0 0' }}>
            {t('Vorschlag für dein Ziel von 80 % Gewinn. Du kannst jeden Preis wählen.')}
          </p>
          <div className="actions" style={{ justifyContent: 'center', margin: '10px 0' }}>
            <Check checked={yearly} onChange={setYearly} label={t('Jahrespreis anbieten: 2 Monate geschenkt ({price} / Jahr)', { price: money(price * 1000) })} />
          </div>
          <Field label={t('Kostenlos testen')}>
            <span className="seg">
              {[0, 7, 14, 30].map((n) => (
                <button key={n} type="button" className={trial === n ? 'on' : ''} onClick={() => setTrial(n)}>
                  {n ? t('{n} Tage', { n: String(n) }) : t('Keine')}
                </button>
              ))}
            </span>
          </Field>
          <div className="card wizard-profit">
            <div className="profit-meter-head">
              <span>{t('Dein Gewinn in einem typischen Monat')}</span>
              <b className={share >= 0.8 ? 'keep-good' : share >= 0.65 ? 'keep-ok' : 'keep-low'}>{money(price * 100 - cost)} ({pct(Math.max(0, share))})</b>
            </div>
            <div className="profit-track">
              <div className={`profit-fill ${share >= 0.8 ? 'good' : share >= 0.65 ? 'ok' : 'low'}`} style={{ width: `${Math.max(0, Math.min(100, share * 100))}%` }} />
              <i style={{ left: '65%' }} />
              <i className="goal" style={{ left: '80%' }} />
            </div>
            <p className="small" style={{ marginBottom: 0 }}>
              {share < 0.65
                ? t('Unter deinem Mindestgewinn von 65 %. Ein höherer Preis oder kleinere Kontingente helfen.')
                : share < 0.8
                  ? t('Über deinem Minimum von 65 %, aber unter deinem Ziel von 80 %. Nutzung über dem Kontingent bringt zusätzlich Gewinn.')
                  : t('Genau im Ziel. Nutzung über dem Kontingent zahlt der Kunde aus seinem Guthaben, mit deinem Gewinn obendrauf.')}
            </p>
          </div>
          <p className="muted small">{t('Gewinnziel 80 %, Minimum 65 % und ein Guthaben mit {gift} Geschenk pro Monat sind schon eingestellt. Alles im Editor änderbar.', { gift: money(DEFAULT_WALLET.monthly_gift_cents) })}</p>
        </>
      )}
      {step === 3 && plan && (
        <div className="wizard-done">
          <Icon name="check" size={28} />
          <h3>{t('„{name}“ ist angelegt', { name: plan.name })}</h3>
          <p className="muted">{t('Er ist noch nicht vergeben. Du kannst ihn jetzt Kunden zuweisen (Agentur → Kunden, Tarife & Vorlagen → SaaS → Kunden-Abos) oder auf der Anmeldeseite anbieten.')}</p>
          <div className="card wizard-preview">
            <strong>{plan.name}</strong>
            <div className="saas-price">
              {money(plan.price_month_cents, plan.currency)}
              <span className="muted"> / {t('Monat')}</span>
            </div>
            <div className="muted small">{plan.description}</div>
            {plan.trial_days ? <div className="small">{t('{n} Tage kostenlos testen', { n: String(plan.trial_days) })}</div> : null}
          </div>
        </div>
      )}
      <div className="wizard-foot">
        {step > 0 && step < 3 && (
          <button type="button" className="btn ghost" onClick={() => setStep(step - 1)}>
            {t('Zurück')}
          </button>
        )}
        <span className="grow" />
        {step === 0 && (
          <button type="button" className="btn" disabled={!who || (who === 'other' && !name.trim())} onClick={() => setStep(1)}>
            {t('Weiter')}
          </button>
        )}
        {step === 1 && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              // A new recipe gets a price that meets the 80 % goal; a price the owner already typed for this recipe stays.
              if (priced !== recipe) {
                setPrice(suggestedPrice(typicalCost(r, settings.unit_cost ?? {})));
                setPriced(recipe);
              }
              setStep(2);
            }}
          >
            {t('Weiter')}
          </button>
        )}
        {step === 2 && (
          <button type="button" className="btn" disabled={busy} onClick={create}>
            {t('Tarif anlegen')}
          </button>
        )}
        {step === 3 && (
          <>
            <button type="button" className="btn secondary" onClick={() => onCreated(plan, false)}>
              {t('Fertig')}
            </button>
            <button type="button" className="btn" onClick={() => onCreated(plan, true)}>
              {t('Feinschliff im Editor')}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

// --- agency: a client's balance -----------------------------------------------------------------------

export function paceText(t: (s: string, v?: Record<string, string>) => string, w: { balance_micros: number; days_left: number | null }) {
  if (w.balance_micros <= 0) return [t('Guthaben leer – Nutzung über dem Kontingent pausiert'), 'red'] as const;
  if (w.days_left === null) return [t('Noch kein Verbrauch'), 'gray'] as const;
  if (w.days_left <= 5) return [t('Reicht noch etwa {n} Tage', { n: String(w.days_left) }), 'yellow'] as const;
  return [t('Reicht etwa {n} Tage', { n: String(w.days_left) }), 'green'] as const;
}

export function WalletBox({ row, onChanged }: { row: any; onChanged: () => void }) {
  const t = useT('agency');
  const [busy, setBusy] = useState(false);
  const w = row.wallet;
  if (!w) return <p className="muted small">{t('Der Tarif dieses Kunden hat kein Guthaben. Schalte es im Tarif unter „Nutzung & Preise“ ein.')}</p>;
  const [text, tone] = paceText(t, w);
  const gift = async (cents: number) => {
    if (!(await confirmDialog(t('{amount} Guthaben schenken? Der Kunde zahlt dafür nichts.', { amount: money(cents, row.currency) })))) return;
    setBusy(true);
    const r = await act(() => api.post(`/api/saas/locations/${row.location_id}/wallet/gift`, { amount_cents: cents, note: t('Geschenk deiner Agentur') }), t('Guthaben gutgeschrieben'));
    setBusy(false);
    if (r) onChanged();
  };
  return (
    <div className="wallet-box">
      <div className="wallet-box-head">
        <span className="muted small">{t('Guthaben')}</span>
        <strong>{money(Math.round(w.balance_micros / 10_000), row.currency)}</strong>
      </div>
      <Badge tone={tone}>{text}</Badge>
      {w.per_day_micros > 0 && <span className="muted small"> {t('{amount} pro Tag', { amount: money(Math.round(w.per_day_micros / 10_000), row.currency) })}</span>}
      <div className="muted small" style={{ margin: '8px 0 4px' }}>
        {t('Guthaben schenken (kostenlos für den Kunden)')}
      </div>
      <div className="actions">
        {[1000, 2500, 5000].map((c) => (
          <button key={c} type="button" className="btn small secondary" disabled={busy} onClick={() => gift(c)}>
            + {money(c, row.currency)}
          </button>
        ))}
      </div>
      <div className="muted small" style={{ marginTop: 8 }}>
        {w.card ? t('Karte für automatisches Aufladen hinterlegt') : t('Noch keine Karte für automatisches Aufladen')}
        {w.auto_on ? ` · ${t('automatisches Aufladen an')}` : ''}
      </div>
    </div>
  );
}

// --- sub-account: Billing & usage --------------------------------------------------------------------

interface Billing {
  plan: null | { id: string; name: string; currency: string; price_cents: number; interval: string; renews: string | null; status: string };
  services: { key: string; group: string; mode: Mode; allowance: number | null; used: number; after: string; monthly: boolean; price_cents: number | null; run_out: string | null }[];
  wallet: null | { balance_micros: number; per_day_micros: number; days_left: number | null; card: boolean; monthly_gift_cents: number; topups: number[]; auto_allowed: boolean; auto: { on: boolean; amount_cents: number; below_cents: number; error: string }; can_topup: boolean };
  numbers: { number: string; label: string }[];
  activity: { kind: string; metric: string; qty: number; amount_micros: number; detail: string; at: string }[];
  invoices: { id: string; number: string; at: string | null; amount_cents: number; currency: string; status: string; url: string }[];
}

const KIND_LABEL: Record<string, string> = {
  topup: 'Aufgeladen per Karte',
  auto_topup: 'Automatisch aufgeladen',
  gift: 'Geschenk deiner Agentur',
  monthly_gift: 'Monatliches Guthaben deines Tarifs',
  adjust: 'Korrektur',
};

export function BillingUsage() {
  const t = useT('agency');
  const search = useSearch();
  const b = useLoad(() => api.get<Billing>('/api/saas/account/billing'), []);
  const [pick, setPick] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  // Back from Stripe Checkout: book the top-up right away (the webhook may come a little later).
  useEffect(() => {
    const sid = new URLSearchParams(search).get('topup');
    if (!sid) return;
    void (async () => {
      const r = await act(() => api.post('/api/saas/account/wallet/confirm', { session_id: sid }));
      if (r) toast(t('Guthaben aufgeladen – danke!'));
      navigate('settings/subscription');
      b.reload();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);
  const data = b.data;
  const cur = data?.plan?.currency;
  const meters = useMemo(() => (data?.services ?? []).filter((s) => s.mode !== 'off' || s.key === 'ai_minutes'), [data]);
  if (!data) return <Spinner />;
  if (!data.plan) return null;
  const w = data.wallet;
  const topup = async (cents: number) => {
    setBusy(true);
    const r = await act(() => api.post<{ url: string }>('/api/saas/account/wallet/topup', { amount_cents: cents }));
    setBusy(false);
    if (r?.url) window.location.href = r.url;
  };
  const setAuto = async (on: boolean) => {
    if (!w) return;
    const r = await act(() => api.put('/api/saas/account/wallet/auto', { on, amount_cents: w.topups.includes(w.auto.amount_cents) ? w.auto.amount_cents : w.topups[w.topups.length > 1 ? 1 : 0], below_cents: w.auto.below_cents }), on ? t('Automatisches Aufladen an') : t('Automatisches Aufladen aus'));
    if ((r as any)?.needs_card) toast(t('Lade einmal per Karte auf, dann wird die Karte für das automatische Aufladen gemerkt.'));
    b.reload();
  };
  const label = (k: string) => t(SERVICES_UI.find((s) => s.key === k)?.label ?? k);
  const units = (k: string) => t(SERVICES_UI.find((s) => s.key === k)?.units ?? '');
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const balanceCents = w ? Math.round(w.balance_micros / 10_000) : 0;
  const pace = w ? paceText(t, w) : null;

  return (
    <>
      {w && (
        <div className="card balance-card">
          <div className="balance-top">
            <div>
              <div className="balance-label">{t('Dein Guthaben')}</div>
              <div className={`balance-amount${balanceCents <= 0 ? ' empty' : ''}`}>{money(balanceCents, cur)}</div>
              <div className="balance-pace">
                {w.days_left !== null && balanceCents > 0 ? t('Bei deinem Tempo reicht es etwa {n} Tage.', { n: String(w.days_left) }) : pace?.[0]}
              </div>
            </div>
            {w.monthly_gift_cents > 0 && <Badge tone="blue">{t('inkl. {amount} Geschenk pro Monat', { amount: money(w.monthly_gift_cents, cur) })}</Badge>}
          </div>
          <p className="balance-text">{t('Dein Guthaben zahlt alles, was über die Monatskontingente deines Tarifs hinausgeht. Du kannst jederzeit aufladen. Es verfällt nicht.')}</p>
          {w.can_topup ? (
            <div className="actions">
              {w.topups.map((c) => (
                <button key={c} type="button" className="btn balance-add" disabled={busy} onClick={() => setPick(c)}>
                  {t('{amount} aufladen', { amount: money(c, cur) })}
                </button>
              ))}
            </div>
          ) : (
            <p className="small" style={{ margin: 0 }}>{t('Zum Aufladen wende dich bitte an deine Agentur.')}</p>
          )}
          {w.auto_allowed && w.can_topup && w.topups.length > 0 && (
            <div className="balance-auto">
              <Check
                checked={w.auto.on}
                onChange={setAuto}
                label={t('Automatisch aufladen: {amount}, sobald mein Guthaben unter {below} fällt', { amount: money(w.topups.includes(w.auto.amount_cents) ? w.auto.amount_cents : w.topups[Math.min(1, w.topups.length - 1)], cur), below: money(w.auto.below_cents, cur) })}
              />
              {w.auto.on && !w.card && <div className="small">{t('Lade einmal per Karte auf, dann wird die Karte für das automatische Aufladen gemerkt.')}</div>}
              {w.auto.error && <div className="small">{t('Letzter Versuch fehlgeschlagen: {error}', { error: w.auto.error })}</div>}
            </div>
          )}
        </div>
      )}

      <div className="card">
        <div className="pricing-card-head">
          <h3 style={{ margin: 0 }}>{t('In diesem Monat enthalten')}</h3>
          {data.plan.renews && <span className="muted small">{t('Neu ab {date}', { date: d(data.plan.renews) })}</span>}
        </div>
        <div className="usage-grid">
          {meters.map((s) => {
            const unlimited = s.mode === 'unlimited';
            const off = s.mode === 'off';
            const share = !unlimited && !off && s.allowance ? Math.min(1, s.used / s.allowance) : s.allowance === 0 && s.used > 0 ? 1 : 0;
            const tone = off ? 'gray' : unlimited ? 'green' : share >= 1 ? 'red' : share >= 0.8 ? 'yellow' : 'blue';
            const paid = s.after === 'wallet' && s.price_cents !== null;
            let note = '';
            if (off) note = t('Als Upgrade verfügbar. Frag deine Agentur, sie schaltet es dir frei.');
            else if (unlimited) note = t('In deinem Tarif enthalten, ohne Zählen.');
            else if (s.run_out === 'now') note = paid ? t('Aufgebraucht. Weitere {units} kosten {price} pro Stück aus deinem Guthaben.', { units: units(s.key), price: unitMoney(s.price_cents!, cur) }) : s.monthly ? t('Aufgebraucht. Ab {date} gibt es wieder neue.', { date: data.plan?.renews ? d(data.plan.renews) : t('nächsten Monat') }) : t('Alle genutzt. Für mehr frag deine Agentur.');
            else if (s.run_out) note = paid ? t('Bei diesem Tempo aufgebraucht um den {date}. Danach {price} pro Stück aus deinem Guthaben.', { date: d(s.run_out), price: unitMoney(s.price_cents!, cur) }) : t('Bei diesem Tempo aufgebraucht um den {date}.', { date: d(s.run_out) });
            else note = s.monthly ? t('Reicht gut für diesen Monat.') : '';
            return (
              <div key={s.key} className={`usage-tile${off ? ' off' : ''}`}>
                <div className="usage-head">
                  <strong>{label(s.key)}</strong>
                  <Badge tone={tone as any}>{off ? t('Nicht im Tarif') : unlimited ? t('Unbegrenzt') : `${Math.round(share * 100)} %`}</Badge>
                </div>
                {!off && (
                  <div className="usage-count">
                    {unlimited ? t('{n} genutzt', { n: fmt(s.used) }) : t('{used} von {allowance} {units}', { used: fmt(s.used), allowance: fmt(s.allowance ?? 0), units: units(s.key) })}
                  </div>
                )}
                {!off && !unlimited && (
                  <div className={`bar${share >= 1 ? ' full' : share >= 0.8 ? ' high' : ''}`}>
                    <div style={{ width: `${share * 100}%` }} />
                  </div>
                )}
                <div className="muted small">{note}</div>
              </div>
            );
          })}
        </div>
      </div>

      {data.numbers.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{t('Telefonnummern')}</h3>
          <table className="t">
            <tbody>
              {data.numbers.map((n, i) => {
                const s = data.services.find((x) => x.key === 'numbers');
                const included = s?.allowance === null || i < (s?.allowance ?? 0);
                return (
                  <tr key={n.number}>
                    <td>
                      <strong>{n.number}</strong>
                      {n.label && <div className="muted small">{n.label}</div>}
                    </td>
                    <td className="num">{included ? t('im Tarif enthalten') : s?.price_cents ? t('{price} / Monat', { price: unitMoney(s.price_cents, cur) }) : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="grid2 billing-lists">
        {w && (
          <div className="card">
            <h3 style={{ marginTop: 0 }}>{t('Letzte Buchungen')}</h3>
            {data.activity.length ? (
              <ul className="activity-list">
                {data.activity.map((a, i) => (
                  <li key={i}>
                    <span>
                      {a.kind === 'usage' ? t('{label} über dem Kontingent ({n})', { label: label(a.metric), n: fmt(a.qty) }) : a.kind === 'gift' && a.detail ? a.detail : t(KIND_LABEL[a.kind] ?? a.kind)}
                      <div className="muted small">{d(a.at)}</div>
                    </span>
                    <b className={a.amount_micros >= 0 ? 'plus' : ''}>
                      {a.amount_micros >= 0 ? '+ ' : '− '}
                      {unitMoney(Math.abs(a.amount_micros) / 10_000, cur)}
                    </b>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">{t('Noch keine Buchungen.')}</p>
            )}
          </div>
        )}
        {data.invoices.length > 0 && (
          <div className="card">
            <h3 style={{ marginTop: 0 }}>{t('Rechnungen')}</h3>
            <table className="t">
              <tbody>
                {data.invoices.map((i) => (
                  <tr key={i.id}>
                    <td>{i.at ? d(i.at) : i.number}</td>
                    <td className="num">{money(i.amount_cents, i.currency)}</td>
                    <td className="num">{i.url && <a href={i.url} target="_blank" rel="noreferrer">{t('Ansehen')}</a>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {pick !== null && w && (
        <Modal
          title={t('Guthaben aufladen')}
          onClose={() => setPick(null)}
          footer={
            <button type="button" className="btn" disabled={busy} onClick={() => topup(pick)}>
              {t('Weiter zur Zahlung')}
            </button>
          }
        >
          <p>{t('{amount} kommen auf dein Guthaben. Du zahlst sicher per Karte und kommst danach hierher zurück.', { amount: money(pick, cur) })}</p>
          <p className="muted small">{t('Neues Guthaben danach: {amount}', { amount: money(balanceCents + pick, cur) })}</p>
        </Modal>
      )}
    </>
  );
}

