import { useEffect, useState } from 'react';
import { api } from '../api';
import { Badge, Check, Field, Input, act, confirmDialog, navigate, useLoad } from '../ui';
import { useT } from '../i18n';

/** Einstellungen → Import → Votel.ai: address + secret key, a check that lists what is there, then a background import with progress. */

interface Agent {
  id: string;
  name: string;
  enabled: boolean;
  preview: boolean;
  model: string;
  voice: string;
}
interface Probe {
  contacts?: number;
  pipelines?: number;
  agents: Agent[];
  checks: Record<string, true | string>;
}

const PARTS = ['custom_fields', 'contacts', 'pipelines', 'tasks'] as const;

export function VotelImport() {
  const t = useT('umzug');
  const [host, setHost] = useState('');
  const [key, setKey] = useState('');
  const [probe, setProbe] = useState<Probe>();
  const [parts, setParts] = useState<Record<string, boolean>>({ custom_fields: true, contacts: true, pipelines: true, tasks: true });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [showPreviews, setShowPreviews] = useState(false);
  const [job, setJob] = useState<any>();
  const [remember, setRemember] = useState(true);
  const conn = useLoad(() => api.get<any>('/api/import/votel/connection'), []);
  const saved = conn.data?.connected ? conn.data : undefined;
  // a saved connection: the last choice of agents comes back ticked
  useEffect(() => {
    if (Array.isArray(saved?.last_agent_ids)) setPicked(new Set(saved.last_agent_ids));
  }, [saved?.last_import_at]);
  useEffect(() => {
    if (!job || job.status !== 'running') return;
    const timer = setInterval(async () => setJob(await api.get(`/api/import/votel/jobs/${job.id}`)), 1500);
    return () => clearInterval(timer);
  }, [job?.id, job?.status]);
  const label: Record<string, string> = {
    custom_fields: t('Eigene Felder'),
    contacts: t('Kontakte mit Tags, Notizen und Pipeline-Stufe'),
    pipelines: t('Pipelines und Stufen'),
    tasks: t('Aufgaben'),
    agents: t('KI-Agenten'),
  };
  const all = probe?.agents ?? [];
  const agents = all.filter((a) => (showPreviews || !a.preview || picked.has(a.id)) && (!filter || a.name.toLowerCase().includes(filter.toLowerCase())));
  const toggle = (id: string, on: boolean) => setPicked((cur) => { const next = new Set(cur); if (on) next.add(id); else next.delete(id); return next; });
  const hidden = all.filter((a) => a.preview).length;
  const chosen = [...PARTS.filter((p) => parts[p]), ...(picked.size ? ['agent'] : [])];
  const start = async () => {
    const r = await act(() => api.post('/api/import/votel', saved && !key ? { parts: chosen, agent_ids: [...picked] } : { host, api_key: key, parts: chosen, agent_ids: [...picked] }));
    if (r?.id) setJob(await api.get(`/api/import/votel/jobs/${r.id}`));
  };
  const update = async () => {
    const r = await act(() => api.post('/api/import/votel', { update: true }));
    if (r?.id) setJob(await api.get(`/api/import/votel/jobs/${r.id}`));
  };
  const check = async () => {
    if (key && remember) {
      const r = await act(() => api.put<any>('/api/import/votel/connection', { host, api_key: key }));
      if (r) {
        setKey('');
        setProbe(r.probe);
        conn.reload();
      }
      return;
    }
    setProbe(await act(() => api.post('/api/import/votel/probe', key ? { host, api_key: key } : {})));
  };
  const disconnect = async () => {
    if (!(await confirmDialog(t('Gespeicherte Votel-Verbindung löschen? Bereits übernommene Daten bleiben.')))) return;
    await act(() => api.del('/api/import/votel/connection'));
    setProbe(undefined);
    conn.reload();
  };
  return (
    <div className="card" style={{ maxWidth: 760 }}>
      <h2>{t('Von Votel.ai umziehen')}</h2>
      <p className="muted">
        {t('Holt Kontakte (mit Tags, eigenen Feldern und Notizen), Pipelines, Aufgaben und auf Wunsch deine KI-Agenten aus Votel in den aktuellen Sub-Account. Mehrfach ausführbar – neue Einträge kommen dazu, bekannte werden aktualisiert, nichts wird verdoppelt.')}
      </p>
      {/* Websites are not in Votel's API: they come over by address (modules/site-copy.ts, docs/sites.md#copied-websites) */}
      <div className="card" style={{ background: 'var(--bg)', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }} data-tour="votel-websites">
        <p className="small" style={{ margin: 0, flex: '1 1 320px' }}>
          <strong>{t('Websites')}</strong> · {t('Votel gibt Websites nicht über seine Schnittstelle heraus. Kopiere sie unter Websites → „Website kopieren“ (Adressen einmal einfügen); „Alle Kopien aktualisieren“ holt später alle Änderungen nach – ohne Doppelte.')}
        </p>
        <button className="btn small secondary" onClick={() => navigate('funnels')}>
          {t('Zu den Websites')}
        </button>
      </div>
      {saved ? (
        <div className="card" style={{ background: 'var(--bg)' }}>
          <p style={{ marginTop: 0 }}>
            <Badge tone="green">{t('Verbunden')}</Badge> <strong>{saved.host}</strong> <span className="muted">{t('Schlüssel {hint}', { hint: saved.key_hint })}</span>
          </p>
          {saved.last_import_at && <p className="muted small">{t('Letzter Import: {when}', { when: new Date(saved.last_import_at).toLocaleString() })}</p>}
          <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 0 }}>
            {saved.last_import_at && (
              <button className="btn" disabled={job?.status === 'running'} onClick={update}>
                {t('Aus Votel aktualisieren')}
              </button>
            )}
            <button className="btn secondary" onClick={check}>
              {t('Auswahl ändern')}
            </button>
            <button className="btn small ghost" onClick={disconnect}>
              {t('Verbindung trennen')}
            </button>
          </p>
          <p className="muted small" style={{ marginBottom: 0 }}>
            {t('„Aus Votel aktualisieren“ holt mit derselben Auswahl wie beim letzten Mal, was in Votel neu oder geändert ist – ohne Doppelte.')}
          </p>
        </div>
      ) : (
        <>
          <ol className="muted small">
            <li>{t('In Votel einen geheimen API-Schlüssel (sk_…) anlegen und kopieren – er wird nur einmal angezeigt.')}</li>
            <li>{t('Nutzt du Votel unter der Adresse deiner Agentur (White-Label), trag diese Adresse ein, sonst leer lassen.')}</li>
          </ol>
          <Field label={t('Votel-Adresse')}>
            <Input value={host} onChange={setHost} placeholder="https://app.votel.ai" autoComplete="off" />
          </Field>
          <Field label={t('Geheimer API-Schlüssel')}>
            <Input type="password" value={key} onChange={setKey} placeholder="sk_…" autoComplete="off" />
          </Field>
          <Check checked={remember} onChange={setRemember} label={t('Verbindung merken (Schlüssel verschlüsselt gespeichert)')} />
          <button className="btn secondary" disabled={!key} onClick={check}>
            {t('Verbindung prüfen')}
          </button>
        </>
      )}
      {probe && (
        <div style={{ marginTop: 14 }}>
          <table className="t">
            <tbody>
              {Object.entries(probe.checks).map(([k, v]) => (
                <tr key={k}>
                  <td>{label[k] ?? k}</td>
                  <td>
                    {v === true ? (
                      <Badge tone="green">{String(k === 'contacts' ? (probe.contacts ?? 0) : k === 'pipelines' ? (probe.pipelines ?? 0) : all.length)}</Badge>
                    ) : (
                      <span className="small" style={{ color: 'var(--red)' }}>
                        {v}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>{t('Was soll mit?')}</h3>
          {PARTS.map((p) => (
            <Check key={p} checked={!!parts[p]} onChange={(v) => setParts({ ...parts, [p]: v })} label={label[p]} />
          ))}
          {all.length > 0 && (
            <>
              <h3>{t('KI-Agenten als Website-KI-Agenten ({n} gewählt)', { n: picked.size })}</h3>
              <div className="row" style={{ alignItems: 'center' }}>
                <div className="grow">
                  <Input value={filter} onChange={setFilter} placeholder={t('Agenten suchen …')} aria-label={t('Agenten suchen …')} />
                </div>
                <button className="btn small secondary" onClick={() => setPicked(new Set([...picked, ...agents.map((a) => a.id)]))}>
                  {t('Alle angezeigten wählen')}
                </button>
                <button className="btn small secondary" disabled={!picked.size} onClick={() => setPicked(new Set())}>
                  {t('Keinen')}
                </button>
              </div>
              <div style={{ maxHeight: 280, overflow: 'auto', border: '1px solid var(--line)', borderRadius: 8, padding: '4px 10px', margin: '8px 0' }}>
                {agents.map((a) => (
                  <Check key={a.id} checked={picked.has(a.id)} onChange={(v) => toggle(a.id, v)} label={a.enabled ? a.name : `${a.name} (${t('aus')})`} />
                ))}
              </div>
              {hidden > 0 && <Check checked={showPreviews} onChange={setShowPreviews} label={t('Auch Vorschau-Kopien zeigen ({n})', { n: hidden })} />}
              <p className="muted small">
                {t('Übernommen werden Name, Anweisungen, Begrüßung, Sprache und die Wissensquellen als Text. Die Stimme läuft hier über Gemini Live; Wissensdateien bleiben in Votel. Jeder gewählte Agent wird ein eigener Website-KI-Agent dieses Sub-Accounts – danach unter KI-Agenten (Menü links) auf seine Website setzen.')}
              </p>
            </>
          )}
          <p>
            <button className="btn" disabled={!chosen.length || job?.status === 'running'} onClick={start}>
              {t('Import starten')}
            </button>
          </p>
        </div>
      )}
      {job && (
        <div className="card" style={{ background: 'var(--bg)' }}>
          <strong>
            {job.status === 'running'
              ? `${t('Läuft…')} (${job.progress.part}${job.progress.total ? `: ${job.progress.done}/${job.progress.total}` : ''})`
              : job.status === 'done'
                ? t('Fertig ✅')
                : t('Fehler: {error}', { error: job.error })}
          </strong>
          <pre className="mono" style={{ whiteSpace: 'pre-wrap' }}>
            {job.progress.log.join('\n')}
          </pre>
          {job.status === 'done' && job.progress.agent && (
            <>
              <p>{t('{n} KI-Agenten übernommen. Nächste Schritte:', { n: job.progress.agent.names?.length ?? 1 })}</p>
              <ul className="small">
                {job.progress.agent.next.map((n: string) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </>
          )}
          {job.status === 'done' && (
            <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn small" onClick={() => navigate('contacts')}>
                {t('Zu den Kontakten')}
              </button>
              {job.progress.agent && (
                <button className="btn small secondary" onClick={() => navigate('ai-agents')}>
                  {t('Zu den KI-Agenten')}
                </button>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
