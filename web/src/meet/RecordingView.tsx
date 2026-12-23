// A meeting recording (docs/team-chat.md#recording): the video, the AI summary with decisions and action items, and the
// transcript with time marks (a click on one jumps the video there). Team-Chat → the notes message → "Recording & transcript".
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Download, FileText, RotateCcw, Trash2 } from 'lucide-react';
import { api } from '../api';
import { Copy, Spinner, confirmDialog, navigate, toast, toastError } from '../ui';
import { fmtDateTime, useT } from '../i18n';
import { withLocation } from '../pages/CollabKit';
import './meet.css';

type Rec = {
  id: string;
  channel_id: string;
  title: string;
  started_by_name: string;
  started_at: string;
  duration_sec: number;
  status: 'recording' | 'uploading' | 'processing' | 'ready' | 'failed';
  error: string;
  video: { mime: string; bytes: number; url: string } | null;
  video_deleted: boolean;
  transcript: string;
  summary: { summary: string; decisions: string[]; action_items: { owner: string; task: string }[]; topics: string[] } | null;
  can_delete: boolean;
};

const clock = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
};
/** "[1:02:03]" → seconds */
const seconds = (mark: string) => mark.split(':').reduce((n, x) => n * 60 + Number(x), 0);

export function MeetingRecording({ id }: { id: string }) {
  const t = useT('meet');
  const [rec, setRec] = useState<Rec | null>(null);
  const [err, setErr] = useState('');
  const player = useRef<HTMLVideoElement>(null);
  const load = () => api.get<Rec>(`/api/team-chat/recordings/${id}`).then(setRec, (e) => setErr((e as Error).message));
  useEffect(() => {
    void load();
  }, [id]);
  const working = rec && rec.status !== 'ready' && rec.status !== 'failed';
  useEffect(() => {
    if (!working) return;
    // transcript and summary are on their way
    const iv = setInterval(() => void load(), 5000);
    return () => clearInterval(iv);
  }, [working]);
  if (err) return <div className="card">{err}</div>;
  if (!rec) return <Spinner />;
  const back = () => navigate(`team-chat/${rec.channel_id}`);
  const s = rec.summary;
  const notes = s
    ? [s.summary, s.decisions.length ? `\n${t('Entscheidungen')}:\n${s.decisions.map((d) => `• ${d}`).join('\n')}` : '', s.action_items.length ? `\n${t('Aufgaben')}:\n${s.action_items.map((a) => `• ${a.owner ? `${a.owner}: ` : ''}${a.task}`).join('\n')}` : ''].filter(Boolean).join('\n')
    : '';
  const seek = (sec: number) => {
    const v = player.current;
    if (!v) return;
    v.currentTime = sec;
    void v.play().catch(() => undefined);
  };
  return (
    <div className="meet-recview">
      <div className="actions" style={{ marginBottom: 12 }}>
        <button className="btn secondary small" onClick={back}>
          <ArrowLeft size={14} /> {t('Zurück zum Chat')}
        </button>
      </div>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>{rec.title}</h2>
        <p className="muted small">{t('Aufgenommen von {name} · {when} · {len}', { name: rec.started_by_name, when: fmtDateTime(rec.started_at, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), len: clock(rec.duration_sec) })}</p>
        {rec.video ? (
          <video
            ref={player}
            className="meet-recview-video"
            src={rec.video.url}
            controls
            preload="metadata"
            playsInline
            onLoadedMetadata={(e) => {
              // a browser-made recording does not say how long it is: jumping to the end once lets the player find out (and seek)
              const v = e.currentTarget;
              if (v.duration !== Infinity) return;
              v.addEventListener('timeupdate', () => (v.currentTime = 0), { once: true });
              v.currentTime = 1e9;
            }}
          />
        ) : rec.video_deleted ? (
          <p className="muted">{t('Das Video wurde nach Ablauf der Aufbewahrungszeit gelöscht – Zusammenfassung und Transkript bleiben.')}</p>
        ) : null}
        <div className="actions" style={{ marginTop: 10 }}>
          {rec.video && (
            <a className="btn secondary small" href={`${rec.video.url}&download=1`}>
              <Download size={14} /> {t('Video herunterladen')}
            </a>
          )}
          {rec.transcript && (
            <a className="btn secondary small" href={withLocation(`/api/team-chat/recordings/${rec.id}/transcript.txt`)}>
              <FileText size={14} /> {t('Transkript herunterladen')}
            </a>
          )}
          {notes && <Copy text={`${rec.title}\n\n${notes}`} label={t('Notizen kopieren')} />}
          {rec.can_delete && rec.status === 'failed' && (
            <button className="btn secondary small" onClick={() => void api.post<Rec>(`/api/team-chat/recordings/${rec.id}/retry`, {}).then(setRec, toastError)}>
              <RotateCcw size={14} /> {t('Erneut versuchen')}
            </button>
          )}
          {rec.can_delete && (
            <button
              className="btn ghost small danger"
              onClick={async () => {
                if (!(await confirmDialog(t('Aufnahme, Transkript und Zusammenfassung löschen? Das lässt sich nicht rückgängig machen.'), { confirm: t('Löschen'), danger: true }))) return;
                try {
                  await api.del(`/api/team-chat/recordings/${rec.id}`);
                  toast(t('Aufnahme gelöscht.'));
                  back();
                } catch (e) {
                  toastError(e);
                }
              }}
            >
              <Trash2 size={14} /> {t('Löschen')}
            </button>
          )}
        </div>
      </div>

      {working && (
        <div className="card meet-recview-wait">
          <Spinner /> {rec.status === 'recording' ? t('Die Besprechung wird gerade aufgenommen.') : t('Transkript und Zusammenfassung werden erstellt … Das dauert meist ein paar Minuten.')}
        </div>
      )}
      {rec.status === 'failed' && (
        <div className="card">
          <b>{t('Das Transkript konnte nicht erstellt werden.')}</b>
          {rec.error && <p className="muted small">{rec.error}</p>}
          <p className="muted small">{t('Für das Transkript braucht das Unterkonto eine KI-Verbindung mit „Transkription“ (Einstellungen → KI-Anbieter, z. B. Google Gemini). Danach „Erneut versuchen“ tippen.')}</p>
        </div>
      )}

      {s && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{t('Zusammenfassung')}</h3>
          <p style={{ whiteSpace: 'pre-wrap' }}>{s.summary}</p>
          {s.decisions.length > 0 && (
            <>
              <h4>{t('Entscheidungen')}</h4>
              <ul>
                {s.decisions.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            </>
          )}
          {s.action_items.length > 0 && (
            <>
              <h4>{t('Aufgaben')}</h4>
              <ul>
                {s.action_items.map((a, i) => (
                  <li key={i}>
                    {a.owner && <b>{a.owner}: </b>}
                    {a.task}
                  </li>
                ))}
              </ul>
            </>
          )}
          {s.topics.length > 0 && (
            <div className="meet-recview-topics">
              {s.topics.map((x) => (
                <span key={x} className="chip">
                  {x}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      {rec.status === 'ready' && !s && rec.transcript && <p className="muted small">{t('Keine KI-Zusammenfassung – der KI-Assistent ist für dieses Unterkonto nicht eingerichtet.')}</p>}

      {rec.transcript && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{t('Transkript')}</h3>
          <div className="meet-recview-transcript">
            {rec.transcript.split(/\n{2,}/).map((para, i) => {
              const m = /^\[(\d+(?::\d{2}){1,2})\]\s*([\s\S]*)$/.exec(para);
              return (
                <p key={i}>
                  {m && (
                    <button type="button" className="meet-recview-mark" onClick={() => seek(seconds(m[1]))} disabled={!rec.video} title={t('Im Video dorthin springen')}>
                      {m[1]}
                    </button>
                  )}
                  {m ? m[2] : para}
                </p>
              );
            })}
          </div>
        </div>
      )}
      {rec.status === 'ready' && !rec.transcript && <p className="muted">{t('Im Ton war nichts zu verstehen – es gibt kein Transkript.')}</p>}
    </div>
  );
}
