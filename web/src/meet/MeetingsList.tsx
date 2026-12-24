// The Recordings tab of the Team chat (docs/team-chat.md#recordings-tab): the recorded meetings in the conversations you
// can read, newest first – open one to watch it again, read the transcript and the AI summary (like a meeting recap).
// Calls that were not recorded are not listed: they left nothing to look back at. Search finds words in titles, transcripts
// and summaries; the type filter shows e.g. only sales calls. Team chat → Recordings (phone: More → Team chat → Recordings).
import { useEffect, useState } from 'react';
import { ArrowLeft, Circle, FileText, Hash, Lock, Search, Users, Video } from 'lucide-react';
import { api } from '../api';
import { Empty, Spinner, navigate } from '../ui';
import { fmtDateTime, useT } from '../i18n';
import { useMeetingKinds } from './kinds';
import './meet.css';

type Rec = { id: string; status: 'recording' | 'uploading' | 'processing' | 'ready' | 'failed'; kind: string; duration_sec: number; video: boolean; transcript: boolean; summary: string };
type Meeting = {
  id: string;
  title: string;
  started_by_name: string;
  started_at: string;
  ended_at: string | null;
  duration_sec: number | null;
  channel: { id: string; kind: string; label: string };
  recordings: Rec[];
};

const clock = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
};

export function RecordingsList() {
  const t = useT('meet');
  const kinds = useMeetingKinds();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [list, setList] = useState<Meeting[] | null>(null);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // typing searches by itself after a short pause
  useEffect(() => {
    const tm = setTimeout(() => setQuery(q.trim()), 350);
    return () => clearTimeout(tm);
  }, [q]);
  const url = (before = '') => {
    const p = new URLSearchParams();
    if (query) p.set('q', query);
    if (kind) p.set('kind', kind);
    // recorded meetings only: a call nobody recorded has no video, transcript or summary
    p.set('recorded', '1');
    if (before) p.set('before', before);
    return `/api/team-chat/meetings?${p}`;
  };
  useEffect(() => {
    let gone = false;
    setErr('');
    api.get<{ meetings: Meeting[]; more: boolean }>(url()).then(
      (r) => {
        if (gone) return;
        setList(r.meetings);
        setMore(r.more);
      },
      (e) => !gone && setErr((e as Error).message),
    );
    return () => {
      gone = true;
    };
  }, [query, kind]);
  const loadMore = async () => {
    if (!list?.length) return;
    setBusy(true);
    try {
      const r = await api.get<{ meetings: Meeting[]; more: boolean }>(url(list[list.length - 1].started_at));
      setList([...list, ...r.meetings]);
      setMore(r.more);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const status = (r: Rec) =>
    r.status === 'ready' ? null : r.status === 'failed' ? <span className="badge red">{t('Fehlgeschlagen')}</span> : r.status === 'recording' ? <span className="badge red"><Circle size={9} fill="currentColor" /> {t('Wird aufgenommen')}</span> : <span className="badge gray">{t('Wird bearbeitet …')}</span>;
  const chIcon = (k: string) => (k === 'public' ? <Hash size={13} /> : k === 'private' ? <Lock size={12} /> : <Users size={13} />);
  const filtered = !!(query || kind);
  // one card per recording (a meeting recorded twice shows twice, newest first)
  const recs = (list ?? []).flatMap((m) => [...m.recordings].reverse().map((rec) => ({ m, rec })));

  return (
    <div className="meet-list">
      <header className="meet-list-head">
        <button className="btn secondary small tc-back" onClick={() => navigate('team-chat')} aria-label={t('Zurück zum Chat')}>
          <ArrowLeft size={16} />
        </button>
        <div className="ck-grow">
          <h2>{t('Aufnahmen')}</h2>
          <p className="muted small">{t('Deine aufgezeichneten Besprechungen – noch einmal ansehen, Transkript und KI-Zusammenfassung lesen.')}</p>
        </div>
      </header>
      <div className="meet-list-filters" role="search">
        <label className="meet-list-search">
          <Search size={15} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Aufnahmen durchsuchen (Titel, Transkript, Zusammenfassung) …')} aria-label={t('Aufnahmen durchsuchen')} />
        </label>
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('Art der Besprechung')}>
          <option value="">{t('Alle Arten')}</option>
          {kinds.list.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
      </div>

      {err && <p className="muted">{err}</p>}
      {!list && !err && <Spinner />}
      {list && !recs.length && (
        <Empty>{filtered ? t('Keine Aufnahme passt zu dieser Suche.') : t('Noch keine Aufnahmen. Nimm eine Besprechung auf (im Meeting: ⋯ Mehr → Aufnehmen) – danach findest du hier Video, Transkript und Zusammenfassung.')}</Empty>
      )}
      {recs.length > 0 && (
        <ul className="meet-list-items">
          {recs.map(({ m, rec }) => {
            const open = () => navigate(`team-chat/recording/${rec.id}?from=recordings`);
            const len = rec.duration_sec || m.duration_sec || 0;
            return (
              <li key={rec.id}>
                <button type="button" className="meet-list-item" onClick={open}>
                  <span className="meet-list-ic rec">{rec.video ? <Video size={18} /> : <FileText size={18} />}</span>
                  <span className="meet-list-main">
                    <span className="meet-list-title">
                      <b>{m.title}</b>
                      <span className="badge blue">{kinds.name(rec.kind)}</span>
                      {status(rec)}
                    </span>
                    <span className="muted small meet-list-meta">
                      {fmtDateTime(m.started_at, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                      {len ? ` · ${clock(len)}` : ''}
                      {' · '}
                      <span className="meet-list-ch">
                        {chIcon(m.channel.kind)} {m.channel.label.replace(/^#/, '')}
                      </span>
                      {m.started_by_name ? ` · ${m.started_by_name}` : ''}
                    </span>
                    {rec.summary ? <span className="meet-list-sum">{rec.summary}</span> : rec.status === 'ready' && rec.transcript ? <span className="muted small">{t('Transkript – noch keine Zusammenfassung.')}</span> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {more && (
        <div className="actions" style={{ justifyContent: 'center', marginTop: 12 }}>
          <button className="btn secondary small" onClick={() => void loadMore()} disabled={busy}>
            {t('Mehr laden')}
          </button>
        </div>
      )}
    </div>
  );
}
