import { useEffect, useState } from 'react';
import { CalendarClock, Play, Plus } from 'lucide-react';
import { ago, api } from '../api';
import { Badge, Check, Empty, Field, Input, Modal, Select, Spinner, Textarea, act, confirmDialog, toast, useLoad, useSearch } from '../ui';
import { useT } from '../i18n';
import { AgentPick, WEEKDAYS, WORKDAYS } from './BotsTab';

/**
 * Scheduled jobs (server: modules/assistant-jobs.ts): an instruction the assistant runs by itself on chosen days at a time,
 * with your login. Each run is a conversation in the assistant chat; the result also goes to the bell, by e-mail or a bot.
 */

type Run = { id: string; at: string; status: 'ok' | 'error'; conversation_id: string | null; excerpt: string; error: string | null; trigger: string };
type Job = { id: string; name: string; prompt: string; time: string; days: string[]; deliver: 'app' | 'email' | 'bot'; bot_id: string | null; agent_id: string | null; enabled: boolean; running: boolean; runs: Run[] };
type Listing = { jobs: Job[]; timezone: string; bots: { id: string; name: string; channel: string }[] };
type Draft = Omit<Job, 'id' | 'running' | 'runs'>;

/** Opens one run's conversation in the assistant chat. */
const openRun = (conversationId: string) => window.dispatchEvent(new CustomEvent('pghl:agent', { detail: { agentId: null, reload: true, conversationId } }));

// Our own starting points (German message ids, translated – the saved instruction is in the person's language).
const IDEAS: { name: string; prompt: string; time: string; days: string[] }[] = [
  { name: 'Wochenrückblick', prompt: 'Fass meine letzte Woche zusammen: neue Kontakte, gewonnene und verlorene Deals, offene Aufgaben und was diese Woche ansteht.', time: '08:00', days: ['mon'] },
  { name: 'Liegengebliebene Leads', prompt: 'Welche Leads und Deals haben seit mehr als 7 Tagen keine Antwort oder Aktivität? Liste sie mit dem nächsten sinnvollen Schritt.', time: '09:00', days: WORKDAYS },
  { name: 'Termine morgen', prompt: 'Welche Termine habe ich morgen? Gib mir zu jedem Kontakt kurz, was ich vorher wissen sollte.', time: '17:00', days: ['sun', 'mon', 'tue', 'wed', 'thu'] },
];

const blank = (): Draft => ({ name: '', prompt: '', time: '08:00', days: WORKDAYS, deliver: 'app', bot_id: null, agent_id: null, enabled: true });

function daysLabel(tx: ReturnType<typeof useT>, days: string[]) {
  if (days.length === 7) return tx('täglich');
  if (days.length === 5 && WORKDAYS.every((d) => days.includes(d))) return tx('Mo–Fr');
  return days.map((d) => tx(WEEKDAYS.find((w) => w[0] === d)?.[1] ?? d)).join(', ');
}

function JobEditor({ job, bots, onClose, onSaved }: { job: (Draft & { id?: string }) | null; bots: Listing['bots']; onClose: () => void; onSaved: () => void }) {
  const tx = useT('agents');
  const [d, setD] = useState<Draft & { id?: string }>(job ?? blank());
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const save = async () => {
    const body = { name: d.name, prompt: d.prompt, time: d.time, days: d.days, deliver: d.deliver, bot_id: d.bot_id, agent_id: d.agent_id, enabled: d.enabled };
    const ok = d.id ? await act(() => api.patch(`/api/assistant-jobs/${d.id}`, body), tx('Gespeichert')) : await act(() => api.post('/api/assistant-jobs', body), tx('Geplante Aufgabe angelegt'));
    if (ok) onSaved();
  };
  return (
    <Modal
      title={d.id ? tx('Geplante Aufgabe bearbeiten') : tx('Neue geplante Aufgabe')}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn secondary" onClick={onClose}>
            {tx('Abbrechen')}
          </button>
          <button className="btn" onClick={() => void save()} disabled={!d.name.trim() || !d.prompt.trim() || !d.days.length}>
            {tx('Speichern')}
          </button>
        </>
      }
    >
      {!d.id && (
        <div className="job-ideas">
          <span className="muted small">{tx('Ideen:')}</span>
          {IDEAS.map((i) => (
            <button key={i.name} type="button" className="chip" onClick={() => set({ name: tx(i.name), prompt: tx(i.prompt), time: i.time, days: i.days })}>
              {tx(i.name)}
            </button>
          ))}
        </div>
      )}
      <Field label={tx('Name')}>
        <Input value={d.name} onChange={(v) => set({ name: v })} placeholder={tx('z. B. Wochenrückblick')} maxLength={80} />
      </Field>
      <Field label={tx('Was soll der Assistent tun?')} hint={tx('Geplante Aufgaben lesen und berichten. Was etwas ändern würde (E-Mails senden, Daten ändern), wartet auf dein OK unter „Freigaben“.')}>
        <Textarea value={d.prompt} onChange={(v) => set({ prompt: v })} rows={4} maxLength={4000} placeholder={tx('z. B. Welche Deals sind seit einer Woche ohne Aktivität?')} />
      </Field>
      <div className="job-when">
        <Field label={tx('Uhrzeit')}>
          <Input type="time" value={d.time} onChange={(v) => set({ time: v })} style={{ width: 130 }} />
        </Field>
        <div className="field">
          <span>{tx('Tage')}</span>
          <div className="job-days">
            {WEEKDAYS.map(([k, l]) => (
              <Check key={k} checked={d.days.includes(k)} onChange={(v) => set({ days: v ? [...d.days, k] : d.days.filter((x) => x !== k) })} label={tx(l)} />
            ))}
          </div>
        </div>
      </div>
      <Field label={tx('Ergebnis senden an')} hint={tx('Die Glocke oben bekommt es immer, dazu eine Mitteilung aufs Handy, wenn sie eingeschaltet ist.')}>
        <Select
          value={d.deliver}
          onChange={(v) => set({ deliver: v as Draft['deliver'], bot_id: v === 'bot' ? (d.bot_id ?? bots[0]?.id ?? null) : null })}
          options={[['app', tx('Nur die Glocke in der App')], ['email', tx('E-Mail an meine Login-Adresse')], ...(bots.length ? ([['bot', tx('Einen meiner Bots (Telegram oder E-Mail)')]] as [string, string][]) : [])]}
        />
      </Field>
      {d.deliver === 'bot' && (
        <Field label={tx('Bot')} hint={tx('Du musst mit dem Bot verbunden sein (KI-Assistenten → Bots → Verbinden).')}>
          <Select value={d.bot_id ?? ''} onChange={(v) => set({ bot_id: v })} options={bots.map((b) => [b.id, `${b.name} (${b.channel === 'telegram' ? 'Telegram' : tx('E-Mail')})`] as [string, string])} />
        </Field>
      )}
      <AgentPick value={d.agent_id} onChange={(v) => set({ agent_id: v })} />
      <Check checked={d.enabled} onChange={(v) => set({ enabled: v })} label={tx('Eingeschaltet')} />
    </Modal>
  );
}

export function JobsTab() {
  const tx = useT('agents');
  const list = useLoad(() => api.get<Listing>('/api/assistant-jobs'), []);
  const [edit, setEdit] = useState<(Draft & { id?: string }) | null | 'new'>(null);
  const [busy, setBusy] = useState('');
  // a notification links here as ?open=<conversation>: open that run's answer in the assistant
  const open = new URLSearchParams(useSearch()).get('open');
  useEffect(() => {
    if (open) openRun(open);
  }, [open]);
  if (list.loading && !list.data) return <Spinner />;
  const data = list.data ?? { jobs: [], timezone: '', bots: [] };
  const run = async (j: Job) => {
    setBusy(j.id);
    const r = await act(() => api.post<{ run: Run }>(`/api/assistant-jobs/${j.id}/run`, {}));
    setBusy('');
    list.reload();
    if (r?.run.status === 'ok') toast(tx('Fertig – das Ergebnis steht in der Glocke und im Assistenten.'));
  };
  const remove = async (j: Job) => {
    if ((await confirmDialog(tx('„{name}“ löschen?', { name: j.name }))) && (await act(() => api.del(`/api/assistant-jobs/${j.id}`), tx('Gelöscht')))) list.reload();
  };
  const toggle = async (j: Job) => {
    if (await act(() => api.patch(`/api/assistant-jobs/${j.id}`, { enabled: !j.enabled }))) list.reload();
  };
  return (
    <div className="jobs-tab" data-tour="agents-jobs">
      <div className="actions" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <p className="muted small" style={{ margin: 0 }}>
          {tx('Der Assistent erledigt Aufgaben von selbst – zu festen Zeiten, mit deinem Login ({tz}).', { tz: data.timezone })}
        </p>
        <button className="btn" onClick={() => setEdit('new')}>
          <Plus size={15} /> {tx('Geplante Aufgabe')}
        </button>
      </div>
      {!data.jobs.length ? (
        <Empty>{tx('Noch keine geplanten Aufgaben. Zum Beispiel: jeden Montag um 8 Uhr ein Wochenrückblick, oder jeden Morgen die Leads ohne Antwort.')}</Empty>
      ) : (
        <div className="jobs-list">
          {data.jobs.map((j) => {
            const last = j.runs[0];
            return (
              <div key={j.id} className={`card job-card${j.enabled ? '' : ' off'}`}>
                <div className="job-head">
                  <CalendarClock size={18} className="muted" />
                  <strong className="grow">{j.name}</strong>
                  {!j.enabled && <Badge tone="gray">{tx('Aus')}</Badge>}
                  <span className="muted small">
                    {j.time} · {daysLabel(tx, j.days)}
                  </span>
                </div>
                <p className="job-prompt muted small">{j.prompt}</p>
                {last && (
                  <div className={`job-last${last.status === 'error' ? ' err' : ''}`}>
                    <span className="small">
                      <b>{last.status === 'error' ? tx('Fehler') : tx('Letzter Lauf')}</b> · {ago(last.at)}
                    </span>
                    <span className="small job-excerpt">{last.error || last.excerpt || '…'}</span>
                    {last.conversation_id && (
                      <button type="button" className="link-btn small" onClick={() => openRun(last.conversation_id!)}>
                        {tx('Ganze Antwort lesen')}
                      </button>
                    )}
                  </div>
                )}
                <div className="actions">
                  <button className="btn small" disabled={busy === j.id || j.running} onClick={() => void run(j)}>
                    <Play size={13} /> {busy === j.id || j.running ? tx('Läuft …') : tx('Jetzt ausführen')}
                  </button>
                  <button className="btn small secondary" onClick={() => setEdit({ ...j })}>
                    {tx('Bearbeiten')}
                  </button>
                  <button className="btn small ghost" onClick={() => void toggle(j)}>
                    {j.enabled ? tx('Ausschalten') : tx('Einschalten')}
                  </button>
                  <button className="btn small ghost" onClick={() => void remove(j)}>
                    {tx('Löschen')}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {edit && <JobEditor job={edit === 'new' ? null : edit} bots={data.bots} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), list.reload())} />}
    </div>
  );
}
