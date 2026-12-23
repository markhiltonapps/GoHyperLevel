import { useEffect, useRef, useState } from 'react';
import { FlaskConical, Mail, MessageCircle, Plus, Send } from 'lucide-react';
import { ago, api, dt } from '../api';
import { Badge, Check, CodeBox, Empty, Field, Input, Modal, Select, Spinner, Textarea, act, confirmDialog, toast, useLoad } from '../ui';
import { useT } from '../i18n';

/**
 * Bots: the assistant in Telegram or by e-mail (server: modules/assistant-bots.ts). A bot connects nobody by itself –
 * every person pairs their own chat with a code from here, and the bot then works with that person's login.
 */

type Schedule = { time?: string; days?: string[]; prompt?: string };
type Template = { key: string; emoji: string; name: string; text: string; instructions: string; schedule?: Schedule };

export const WEEKDAYS: [string, string][] = [
  ['mon', 'Mo'],
  ['tue', 'Di'],
  ['wed', 'Mi'],
  ['thu', 'Do'],
  ['fri', 'Fr'],
  ['sat', 'Sa'],
  ['sun', 'So'],
];
export const WORKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
/** Opens the assistant chat; bot conversations are listed there with the person's other chats. */
const openChat = () => window.dispatchEvent(new CustomEvent('pghl:agent', { detail: { agentId: null, reload: true } }));

// Our own starting points; the texts are translated, so the saved instructions are in the person's language.
const TEMPLATES: Template[] = [
  { key: 'blank', emoji: '🤖', name: 'Leerer Bot', text: 'Dein Assistent, ohne besondere Anweisungen.', instructions: '' },
  {
    key: 'briefing',
    emoji: '☀️',
    name: 'Morgen-Briefing',
    text: 'Schickt dir jeden Morgen, was heute wichtig ist.',
    instructions: 'Fasse kurz zusammen: heutige Termine, offene Aufgaben (heute fällig oder überfällig), ungelesene Nachrichten und Deals, die sich bewegt haben. Höchstens 10 Zeilen, das Wichtigste zuerst.',
    schedule: { time: '07:30', days: WORKDAYS, prompt: 'Mein Morgen-Briefing, bitte.' },
  },
  { key: 'inbox', emoji: '📥', name: 'Posteingang-Helfer', text: 'Sortiert ungelesene Nachrichten und schlägt Antworten vor.', instructions: 'Hilf mir, den Posteingang schnell abzuarbeiten: nenne ungelesene Unterhaltungen nach Dringlichkeit, fasse jede in einem Satz zusammen und schlage eine kurze Antwort vor. Sende nichts ohne meine Bestätigung.' },
  { key: 'sales', emoji: '💼', name: 'Vertriebs-Nachfasser', text: 'Behält Deals und das Nachfassen im Blick.', instructions: 'Konzentriere dich auf die Pipeline: welche Deals hängen, wen ich heute anrufen oder anschreiben sollte, und entwirf kurze Nachfass-Nachrichten. Halte Antworten knapp.' },
  { key: 'planner', emoji: '🗂️', name: 'Tagesplaner', text: 'Plant deinen Tag: Termine, Aufgaben, Prioritäten.', instructions: 'Hilf mir, den Tag zu planen: Aufgaben anlegen und priorisieren, Termine im Blick behalten und an Wichtiges erinnern. Frag nach, wenn etwas unklar ist.' },
  { key: 'lookup', emoji: '🔎', name: 'Kunden-Suche', text: 'Findet Kontakte und ihre Historie unterwegs.', instructions: 'Wenn ich einen Namen, eine Firma oder eine Telefonnummer nenne, suche den Kontakt und fasse Historie, letzte Nachrichten, offene Deals und Termine kurz zusammen.' },
];

function ScheduleFields({ value, onChange }: { value: Schedule; onChange: (s: Schedule) => void }) {
  const tx = useT('agents');
  const on = !!value.time;
  const days = value.days?.length ? value.days : WORKDAYS;
  return (
    <div className="card" style={{ padding: 12, marginBottom: 12 }}>
      <Check checked={on} onChange={(v) => onChange(v ? { time: '07:30', days: WORKDAYS, prompt: value.prompt ?? '' } : {})} label={tx('Zu einer festen Zeit von selbst schreiben (z. B. ein Morgen-Briefing)')} />
      {on && (
        <>
          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
            <Input type="time" value={value.time} onChange={(v) => onChange({ ...value, time: v })} aria-label={tx('Uhrzeit')} style={{ width: 120 }} />
            {WEEKDAYS.map(([k, l]) => (
              <Check key={k} checked={days.includes(k)} onChange={(v) => onChange({ ...value, days: v ? [...days, k] : days.filter((d) => d !== k) })} label={tx(l)} />
            ))}
          </div>
          <Field label={tx('Was soll der Bot dann tun?')} hint={tx('Leer lassen = die Anweisungen des Bots ausführen. Geplante Nachrichten lesen und berichten nur – Änderungen fragt der Bot vorher.')}>
            <Input value={value.prompt} onChange={(v) => onChange({ ...value, prompt: v })} placeholder={tx('Mein Morgen-Briefing, bitte.')} />
          </Field>
        </>
      )}
    </div>
  );
}

export function AgentPick({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const tx = useT('agents');
  const list = useLoad(() => api.get<any[]>('/api/agents').catch(() => []), []);
  return (
    <Field label={tx('Spricht als')} hint={tx('Der NeatoOS-Agent oder einer deiner eigenen Agenten (mit seinen Werkzeugen und Anweisungen).')}>
      <Select value={value ?? ''} onChange={(v) => onChange(v || null)} options={[['', tx('NeatoOS-Agent')], ...((list.data ?? []).map((a: any) => [a.id, `${a.emoji ?? ''} ${a.name}`.trim()]) as [string, string][])]} />
    </Field>
  );
}

function NewBot({ sender, https, onClose, onCreated }: { sender: string; https: boolean; onClose: () => void; onCreated: (b: any) => void }) {
  const tx = useT('agents');
  const [tpl, setTpl] = useState<Template | null>(null);
  const [channel, setChannel] = useState<'telegram' | 'email'>('telegram');
  const [f, setF] = useState<any>({});
  const [busy, setBusy] = useState(false);
  const domain = sender.split('@')[1] ?? '';
  const pick = (t: Template) => {
    setTpl(t);
    setF({ name: '', emoji: t.emoji, instructions: t.instructions ? tx(t.instructions) : '', agent_id: null, schedule: t.schedule ? { ...t.schedule, prompt: t.schedule.prompt ? tx(t.schedule.prompt) : '' } : {}, bot_token: '', address: domain ? `assistant@${domain}` : '' });
  };
  const create = async () => {
    setBusy(true);
    const r = await act(() => api.post('/api/assistant-bots', { channel, template: tpl!.key, ...f, name: f.name || (tpl!.key === 'blank' ? '' : tx(tpl!.name)) }));
    setBusy(false);
    if (r) onCreated(r);
  };
  if (!tpl)
    return (
      <Modal title={tx('Neuer Bot')} onClose={onClose} wide>
        <p className="muted small">{tx('Wähle einen Startpunkt – Name, Anweisungen und Zeitplan kannst du danach anpassen.')}</p>
        <div className="bot-templates">
          {TEMPLATES.map((t) => (
            <button key={t.key} className="card bot-template" onClick={() => pick(t)}>
              <span className="bot-emoji">{t.emoji}</span>
              <strong>{tx(t.name)}</strong>
              <span className="muted small">{tx(t.text)}</span>
            </button>
          ))}
        </div>
      </Modal>
    );
  return (
    <Modal
      title={`${tpl.emoji} ${tx(tpl.name)}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn secondary" onClick={() => setTpl(null)}>
            {tx('Zurück')}
          </button>
          <button className="btn" disabled={busy || (channel === 'telegram' ? !f.bot_token : !f.address)} onClick={create}>
            {busy ? tx('Wird angelegt …') : tx('Bot anlegen')}
          </button>
        </>
      }
    >
      <div className="bot-channels">
        <button className={`card bot-channel${channel === 'telegram' ? ' on' : ''}`} onClick={() => setChannel('telegram')} aria-pressed={channel === 'telegram'}>
          <MessageCircle size={20} />{' '}
          <strong>
            {tx('Telegram')} <Badge tone="green">{tx('Zum Chatten')}</Badge>
          </strong>
          <span className="muted small">{tx('Chatte mit deinem Assistenten in der Telegram-App.')}</span>
        </button>
        <button className={`card bot-channel${channel === 'email' ? ' on' : ''}`} onClick={() => setChannel('email')} aria-pressed={channel === 'email'}>
          <Mail size={20} />{' '}
          <strong>
            {tx('E-Mail')}
          </strong>
          <span className="muted small">{tx('Die Nachrichten des Bots – z. B. das Morgen-Briefing – kommen in dein Postfach.')}</span>
        </button>
      </div>
      {channel === 'telegram' ? (
        <>
          <ol className="small bot-steps">
            <li>{tx('Öffne in Telegram den Kontakt @BotFather und sende /newbot.')}</li>
            <li>{tx('Gib einen Namen und einen Benutzernamen ein, der auf „bot“ endet (z. B. neato_mark_bot).')}</li>
            <li>{tx('BotFather schickt dir einen Token (eine lange Zeile mit Doppelpunkt). Kopiere ihn hierher.')}</li>
          </ol>
          {!https && <p className="small" style={{ color: 'var(--danger, #b91c1c)' }}>{tx('Hinweis: Telegram erreicht NeatoOS nur über eine öffentliche https-Adresse. Auf dieser Installation fehlt sie noch.')}</p>}
          <Field label={tx('Bot-Token')} hint={tx('Wird verschlüsselt gespeichert und nie wieder angezeigt. Nimm einen eigenen Bot – nicht den Telegram-Bot deines Posteingangs.')}>
            <Input type="password" autoComplete="off" value={f.bot_token} onChange={(v) => setF({ ...f, bot_token: v })} placeholder="123456789:AA…" /* i18n-ignore (token format) */ />
          </Field>
        </>
      ) : (
        <Field
          label={tx('Adresse des Bots')}
          hint={
            <>
              {tx('Eine Adresse deiner Absender-Domain. Mails an diese Adresse müssen bei NeatoOS ankommen – genau wie beim Posteingang (Einstellungen → E-Mail, eingehende Mails).')}{' '}
              {tx('Unterstützt werden muss Plus-Adressierung (bot+zusatz@…): jede Person bekommt ihre eigene, geheime Antwortadresse.')}
            </>
          }
        >
          <Input type="email" value={f.address} onChange={(v) => setF({ ...f, address: v })} placeholder={domain ? `assistant@${domain}` : tx('assistant@deine-firma.com')} />
        </Field>
      )}
      <div className="row" style={{ gap: 10 }}>
        <Field label={tx('Name (optional)')} hint={tx('Leer lassen = der Name des Bots bzw. der Adresse.')}>
          <Input value={f.name} onChange={(v) => setF({ ...f, name: v })} placeholder={tpl.key === 'blank' ? '' : tx(tpl.name)} />
        </Field>
        <Field label={tx('Symbol')}>
          <Input value={f.emoji} onChange={(v) => setF({ ...f, emoji: v })} style={{ width: 70 }} />
        </Field>
      </div>
      <Field label={tx('Anweisungen')} hint={tx('Was der Bot besonders tun soll. Er arbeitet immer mit den Rechten der Person, die gerade mit ihm schreibt.')}>
        <Textarea rows={4} value={f.instructions} onChange={(v) => setF({ ...f, instructions: v })} />
      </Field>
      <AgentPick value={f.agent_id} onChange={(v) => setF({ ...f, agent_id: v })} />
      <ScheduleFields value={f.schedule ?? {}} onChange={(s) => setF({ ...f, schedule: s })} />
      <p className="muted small">{tx('Kanal, Token und Adresse lassen sich später nicht ändern – dafür den Bot löschen und neu anlegen.')}</p>
    </Modal>
  );
}

function EditBot({ bot, onClose, onSaved }: { bot: any; onClose: () => void; onSaved: () => void }) {
  const tx = useT('agents');
  const [f, setF] = useState<any>({ name: bot.name, emoji: bot.emoji, instructions: bot.instructions, agent_id: bot.agent_id, schedule: bot.schedule ?? {} });
  return (
    <Modal
      title={tx('Bot bearbeiten')}
      onClose={onClose}
      wide
      footer={
        <button className="btn" onClick={async () => (await act(() => api.patch(`/api/assistant-bots/${bot.id}`, f))) && (toast(tx('Gespeichert')), onSaved())}>
          {tx('Speichern')}
        </button>
      }
    >
      <p className="muted small">
        {bot.channel === 'telegram' ? `${tx('Telegram')} · @${bot.username}` : `${tx('E-Mail')} · ${bot.address}`} – {tx('Kanal, Token und Adresse lassen sich nicht ändern.')}
      </p>
      <div className="row" style={{ gap: 10 }}>
        <Field label={tx('Name')}>
          <Input value={f.name} onChange={(v) => setF({ ...f, name: v })} />
        </Field>
        <Field label={tx('Symbol')}>
          <Input value={f.emoji} onChange={(v) => setF({ ...f, emoji: v })} style={{ width: 70 }} />
        </Field>
      </div>
      <Field label={tx('Anweisungen')}>
        <Textarea rows={5} value={f.instructions} onChange={(v) => setF({ ...f, instructions: v })} />
      </Field>
      <AgentPick value={f.agent_id} onChange={(v) => setF({ ...f, agent_id: v })} />
      <ScheduleFields value={f.schedule} onChange={(s) => setF({ ...f, schedule: s })} />
    </Modal>
  );
}

/** Test: chat with the bot right here – the same answers, instructions and YES/NO questions as in Telegram or by e-mail. */
function TestBot({ bot, onClose }: { bot: any; onClose: () => void }) {
  const tx = useT('agents');
  const [log, setLog] = useState<{ me: boolean; text: string }[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [log, busy]);
  const send = async (body: { text?: string; scheduled?: boolean; fresh?: boolean }, shown: string) => {
    setLog((l) => [...l, { me: true, text: shown }]);
    setText('');
    setBusy(true);
    const r = await act(() => api.post<{ replies: string[]; waiting: boolean }>(`/api/assistant-bots/${bot.id}/test`, body));
    setBusy(false);
    if (r) (setLog((l) => [...l, ...r.replies.map((x) => ({ me: false, text: x }))]), setWaiting(r.waiting));
  };
  const go = () => text.trim() && !busy && send({ text: text.trim(), fresh: !log.length }, text.trim());
  return (
    <Modal title={tx('{v0} testen', { v0: `${bot.emoji ?? ''} ${bot.name}`.trim() })} onClose={onClose} wide>
      <p className="small muted">
        {bot.channel === 'telegram' ? tx('So antwortet der Bot in Telegram – nur eben hier im Browser.') : tx('So antwortet der Bot per E-Mail – nur eben hier im Browser.')}{' '}
        {tx('Er arbeitet mit deinen Rechten: Sagst du bei einer Änderung „JA“, wird sie wirklich ausgeführt.')}
      </p>
      <div className="bot-test-log" aria-live="polite">
        {!log.length && <p className="muted small">{tx('Schreib etwas, z. B. „Was steht heute an?“')}</p>}
        {log.map((m, i) => (
          <div key={i} className={`bot-msg${m.me ? ' me' : ''}`}>
            {m.text}
          </div>
        ))}
        {busy && <div className="bot-msg muted">{tx('schreibt …')}</div>}
        <div ref={end} />
      </div>
      {waiting && (
        <div className="row" style={{ gap: 8, margin: '8px 0' }}>
          <button className="btn small" disabled={busy} onClick={() => send({ text: 'YES' }, 'YES')}>
            {tx('JA')}
          </button>
          <button className="btn small secondary" disabled={busy} onClick={() => send({ text: 'NO' }, 'NO')}>
            {tx('NEIN')}
          </button>
        </div>
      )}
      <form className="bot-test-input" onSubmit={(e) => (e.preventDefault(), go())}>
        <Input value={text} onChange={setText} placeholder={tx('Nachricht an den Bot …')} autoFocus aria-label={tx('Nachricht an den Bot')} />
        <button className="btn" type="submit" disabled={busy || !text.trim()} aria-label={tx('Senden')}>
          <Send size={15} />
        </button>
      </form>
      <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        {bot.schedule?.time && (
          <button className="btn small secondary" disabled={busy} onClick={() => send({ scheduled: true }, tx('(Geplante Nachricht von {v0} jetzt ausprobieren)', { v0: bot.schedule.time }))}>
            ⏰ {tx('Geplante Nachricht jetzt ausprobieren')}
          </button>
        )}
        {!!log.length && (
          <button className="btn small ghost" disabled={busy} onClick={() => (setLog([]), setWaiting(false))}>
            {tx('Neu anfangen')}
          </button>
        )}
      </div>
    </Modal>
  );
}

/** E-mail: sending (the brief …) always works; writing *to* the bot needs incoming mail – say that plainly until a first mail arrives. */
function MailHint({ bot, me, live = true }: { bot: any; me?: string; live?: boolean }) {
  const tx = useT('agents');
  if (bot.channel !== 'email') return null;
  if (!live)
    return (
      <div className="bot-warn small">
        <b>{tx('E-Mail-Versand ist noch nicht eingerichtet.')}</b> {tx('Im Moment speichert NeatoOS E-Mails nur, verschickt sie aber nicht – deshalb kommt nichts an.')}{' '}
        <a href="/app/settings/messaging">{tx('Einstellungen → E-Mail & SMS öffnen')}</a>
      </div>
    );
  if (bot.mail_seen_at) return null;
  return (
    <div className="bot-warn small">
      {bot.paired ? (
        <>{tx('Die Nachrichten des Bots (z. B. dein Morgen-Briefing) kommen in dein Postfach.')} </>
      ) : (
        <>
          <b>{tx('Klick auf „An meine E-Mail senden“')}</b> – {me ? tx('dann schickt der Bot seine Nachrichten (z. B. das Morgen-Briefing) an {v0}.', { v0: me }) : tx('dann schickt der Bot seine Nachrichten (z. B. das Morgen-Briefing) an deine Login-Adresse.')}{' '}
        </>
      )}
      <span className="muted">{tx('Dem Bot per E-Mail zurückschreiben geht erst, wenn NeatoOS eingehende E-Mails empfängt (Einstellungen → E-Mail & SMS). Zum Hin-und-her-Schreiben ist Telegram einfacher.')}</span>
    </div>
  );
}

function PairBot({ bot, onClose }: { bot: any; onClose: () => void }) {
  const tx = useT('agents');
  const code = useLoad(() => api.post<any>(`/api/assistant-bots/${bot.id}/pair`, {}), [bot.id]);
  const c = code.data;
  return (
    <Modal title={bot.channel === 'telegram' ? tx('Mit Telegram verbinden') : tx('Mit E-Mail verbinden')} onClose={onClose}>
      {!c ? (
        <Spinner />
      ) : bot.channel === 'telegram' ? (
        <>
          <p>{tx('Öffne den Link auf dem Handy (oder scanne den Code mit der Kamera) und tippe in Telegram auf „Starten“.')}</p>
          <div className="bot-pair">
            {c.qr_svg && <div className="bot-qr" dangerouslySetInnerHTML={{ __html: c.qr_svg }} />}
            <div>
              <a className="btn" href={c.link} target="_blank" rel="noreferrer">
                <MessageCircle size={15} /> {tx('In Telegram öffnen')}
              </a>
              <p className="small" style={{ marginTop: 12 }}>
                {tx('Oder sende @{v0} diesen Code:', { v0: bot.username })}
              </p>
              <CodeBox text={c.code} />
            </div>
          </div>
        </>
      ) : (
        <>
          <MailHint bot={bot} />
          <p>{tx('Schreib von deiner eigenen E-Mail-Adresse eine Mail an {v0} mit diesem Code im Betreff:', { v0: c.address })}</p>
          <CodeBox text={c.code} />
          <p style={{ marginTop: 12 }}>
            <a className="btn" href={c.mailto}>
              <Mail size={15} /> {tx('E-Mail schreiben')}
            </a>
          </p>
          <p className="small muted">{tx('Du bekommst eine Antwort mit deiner persönlichen Adresse. Antworte immer an diese Adresse – speichere sie als Kontakt.')}</p>
        </>
      )}
      {c && <p className="small muted">{tx('Der Code gilt einmal und bis {v0}. Niemand sonst kann ihn benutzen.', { v0: dt(c.expires_at) })}</p>}
    </Modal>
  );
}

function scheduleText(s: Schedule, tx: (s: string, v?: Record<string, string>) => string) {
  if (!s?.time) return '';
  const days = s.days?.length === 7 ? tx('täglich') : s.days?.length === 5 && WORKDAYS.every((d) => s.days!.includes(d)) ? tx('Mo–Fr') : (s.days ?? []).map((d) => tx(WEEKDAYS.find((w) => w[0] === d)?.[1] ?? d)).join(', ');
  return tx('Schreibt von selbst um {v0} ({v1})', { v0: s.time, v1: days });
}

export function BotsTab() {
  const tx = useT('agents');
  const st = useLoad(() => api.get<any>('/api/assistant-bots'), []);
  const [creating, setCreating] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const [pair, setPair] = useState<any>(null);
  const [test, setTest] = useState<any>(null);
  if (!st.data) return <Spinner />;
  const { bots, can_manage, public_https, sender, my_email, mail_live } = st.data;
  return (
    <>
      <div className="card">
        <h2>{tx('Bots: dein Assistent in Telegram und per E-Mail')}</h2>
        <p className="small">
          {tx('Schreib deinem NeatoOS-Assistenten von unterwegs – wie im Chat hier. Jede Person verbindet ihr eigenes Handy oder ihre eigene E-Mail mit einem Code; der Bot arbeitet dann mit ihren Rechten und fragt vor jeder Änderung nach („JA“ / „NEIN“).')}
        </p>
        {can_manage ? (
          <button className="btn" onClick={() => setCreating(true)} data-tour="bots-new">
            <Plus size={15} /> {tx('Neuer Bot')}
          </button>
        ) : (
          <p className="muted small">{tx('Bots anlegen dürfen Personen mit Zugriff auf die Einstellungen. Verbinden kannst du dich mit jedem Bot selbst.')}</p>
        )}
      </div>
      {!bots.length && <Empty>{can_manage ? tx('Noch kein Bot. Leg einen an – zum Beispiel ein Morgen-Briefing in Telegram.') : tx('Hier gibt es noch keinen Bot.')}</Empty>}
      <div className="bot-list">
        {bots.map((b: any) => (
          <div key={b.id} className="card bot-card" data-tour="bot-card">
            <div className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="bot-emoji">{b.emoji || (b.channel === 'telegram' ? '💬' : '✉️')}</span>
              <h3 style={{ margin: 0 }}>{b.name}</h3>
              <Badge tone="blue">{b.channel === 'telegram' ? `${tx('Telegram')} @${b.username}` : `${tx('E-Mail')} ${b.address}`}</Badge>
              {b.status === 'connected' ? <Badge tone="green">{tx('Verbunden ({v0})', { v0: String(b.connected_count) })}</Badge> : <Badge tone="yellow">{tx('Wartet auf Verbindung')}</Badge>}
              {!b.enabled && <Badge tone="gray">{tx('Aus')}</Badge>}
            </div>
            {b.instructions && <p className="small muted bot-instr">{b.instructions}</p>}
            {b.schedule?.time && <p className="small">⏰ {scheduleText(b.schedule, tx)}</p>}
            <MailHint bot={b} me={my_email} live={mail_live !== false} />
            {b.last_error && (
              <p className="small" style={{ color: 'var(--danger, #b91c1c)' }}>
                {tx('Problem:')} {b.last_error}{' '}
                {can_manage && b.channel === 'telegram' && (
                  <button className="btn small ghost" onClick={async () => (await act(() => api.post(`/api/assistant-bots/${b.id}/webhook`, {}))) && (toast(tx('Telegram ist verbunden')), st.reload())}>
                    {tx('Erneut verbinden')}
                  </button>
                )}
              </p>
            )}
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
              <button className="btn" onClick={() => setTest(b)} data-tour="bot-test">
                <FlaskConical size={15} /> {tx('Testen')}
              </button>
              {b.schedule?.time && b.paired && (
                <button className="btn" data-tour="bot-send-now" onClick={async () => (await act(() => api.post(`/api/assistant-bots/${b.id}/send-now`, {}))) && (toast(b.channel === 'telegram' ? tx('Gesendet – schau in Telegram') : tx('Gesendet – schau in dein Postfach')), st.reload())}>
                  ⏰ {tx('Meine Nachricht jetzt senden')}
                </button>
              )}
              {b.channel === 'email' && !b.paired && (
                <button className="btn" data-tour="bot-pair-self" onClick={async () => (await act(() => api.post(`/api/assistant-bots/${b.id}/pair-self`, {}))) && (toast(tx('Verbunden – schau in dein Postfach')), st.reload())}>
                  <Mail size={15} /> {tx('An meine E-Mail senden')}
                </button>
              )}
              {(b.channel === 'telegram' || b.mail_seen_at) && (
                <button className={b.paired ? 'btn secondary' : 'btn'} onClick={() => setPair(b)}>
                  {b.paired ? tx('Weiteres Gerät verbinden') : b.channel === 'telegram' ? tx('Mein Telegram verbinden') : tx('Meine E-Mail verbinden')}
                </button>
              )}
              <button className="btn secondary" onClick={openChat}>
                {tx('Unterhaltungen im Chat ansehen')}
              </button>
              {can_manage && (
                <>
                  <button className="btn secondary" onClick={() => setEdit(b)}>
                    {tx('Bearbeiten')}
                  </button>
                  <Check checked={b.enabled} onChange={async (v) => (await act(() => api.patch(`/api/assistant-bots/${b.id}`, { enabled: v }))) && st.reload()} label={tx('Eingeschaltet')} />
                  <button className="btn ghost" onClick={async () => ((await confirmDialog(tx('Bot „{v0}“ löschen? Alle Verbindungen werden getrennt.', { v0: b.name })))) && (await act(() => api.del(`/api/assistant-bots/${b.id}`))) && st.reload()}>
                    {tx('Löschen')}
                  </button>
                </>
              )}
            </div>
            {!!b.peers.length && (
              <div className="bot-peers">
                <h4>{can_manage ? tx('Verbundene Personen') : tx('Deine Verbindungen')}</h4>
                {b.peers.map((p: any) => (
                  <div key={p.id} className="row" style={{ alignItems: 'center', gap: 8 }}>
                    <strong>{p.user_name}</strong>
                    <span className="muted small">{p.label}</span>
                    <span className="muted small">{p.last_seen_at ? tx('zuletzt {v0}', { v0: ago(p.last_seen_at) }) : ''}</span>
                    <button className="btn small ghost" onClick={async () => ((await confirmDialog(tx('Verbindung trennen?')))) && (await act(() => api.del(`/api/assistant-bots/${b.id}/peers/${p.id}`))) && st.reload()}>
                      {tx('Trennen')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      {creating && <NewBot sender={sender} https={public_https} onClose={() => setCreating(false)} onCreated={(b) => (setCreating(false), st.reload(), setTest(b))} />}
      {edit && <EditBot bot={edit} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), st.reload())} />}
      {test && <TestBot bot={test} onClose={() => (setTest(null), st.reload())} />}
      {pair && <PairBot bot={pair} onClose={() => (setPair(null), st.reload())} />}
    </>
  );
}
