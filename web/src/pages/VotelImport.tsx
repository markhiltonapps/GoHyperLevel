import { useEffect, useState } from 'react';
import { api } from '../api';
import { Badge, Check, Field, Input, Select, act, navigate } from '../ui';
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
  const [agentId, setAgentId] = useState('');
  const [showPreviews, setShowPreviews] = useState(false);
  const [job, setJob] = useState<any>();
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
  const agents = all.filter((a) => showPreviews || !a.preview || a.id === agentId);
  const hidden = all.filter((a) => a.preview).length;
  const chosen = [...PARTS.filter((p) => parts[p]), ...(agentId ? ['agent'] : [])];
  const start = async () => {
    const r = await act(() => api.post('/api/import/votel', { host, api_key: key, parts: chosen, agent_id: agentId || undefined }));
    if (r?.id) setJob(await api.get(`/api/import/votel/jobs/${r.id}`));
  };
  return (
    <div className="card" style={{ maxWidth: 760 }}>
      <h2>{t('Von Votel.ai umziehen')}</h2>
      <p className="muted">
        {t('Holt Kontakte (mit Tags, eigenen Feldern und Notizen), Pipelines, Aufgaben und auf Wunsch einen KI-Agenten aus Votel in den aktuellen Sub-Account. Mehrfach ausführbar – aktualisiert statt zu verdoppeln. Der Schlüssel wird nicht gespeichert.')}
      </p>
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
      <button className="btn secondary" disabled={!key} onClick={async () => setProbe(await act(() => api.post('/api/import/votel/probe', { host, api_key: key })))}>
        {t('Verbindung prüfen')}
      </button>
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
              <Field label={t('KI-Agent als Chat- und Sprach-Bot dieses Sub-Accounts (optional)')}>
                <Select value={agentId} onChange={setAgentId} options={[['', t('keinen übernehmen')], ...agents.map((a): [string, string] => [a.id, a.enabled ? a.name : `${a.name} (${t('aus')})`])]} />
              </Field>
              {hidden > 0 && <Check checked={showPreviews} onChange={setShowPreviews} label={t('Auch Vorschau-Kopien zeigen ({n})', { n: hidden })} />}
              <p className="muted small">
                {t('Übernommen werden Name, Anweisungen, Begrüßung, Sprache und die Wissensquellen als Text. Die Stimme läuft hier über Gemini Live; Wissensdateien bleiben in Votel. Ein Sub-Account hat einen Bot – für weitere Agenten je einen Sub-Account anlegen.')}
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
              <p>{t('Nächste Schritte für den Bot „{name}“:', { name: job.progress.agent.name })}</p>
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
                <button className="btn small secondary" onClick={() => navigate('settings/chat')}>
                  {t('Live-Chat einstellen')}
                </button>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
