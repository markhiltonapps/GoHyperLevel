import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Link2, MessageSquare, Mic, MicOff, MonitorUp, PhoneOff, Send, Users, Video, VideoOff, X } from 'lucide-react';
import { api } from '../api';
import { Copy, Spinner, act, confirmAsk, navigate, toast } from '../ui';
import { fmtDateTime, useT } from '../i18n';
import { MeetClient, canShareScreen, getLocalMedia, type ChatLine } from './client';
import './meet.css';

/**
 * A meeting room of the Team-Chat (server: modules/teamchat-meet.ts; engine: ./client.ts). Team members come from the card in a
 * conversation (/app/team-chat/meet/:id); guests from a shared link (/app/join/:token) and only type their name.
 */

type Info = { id: string; title: string; channel_id: string; started_by_name: string; ended_at: string | null; people: { id: string; name: string; guest: boolean }[]; max_people: number; can_manage: boolean; guests: boolean; guest_link: string | null; scheduled_at?: string | null; duration_min?: number; opened?: boolean };
type GuestInfo = { title: string; host: string; company: string; ended: boolean; people: number; max_people: number; scheduled_at?: string | null; duration_min?: number };
/** "Planned for Tue, Dec 29, 3:00 PM · 30 min" while a planned meeting waits for its time. */
const plannedLine = (t: ReturnType<typeof useT>, at?: string | null, min?: number) => (at ? t('Geplant für {when} · {n} Min.', { when: fmtDateTime(at, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), n: min ?? 30 }) : '');

/**
 * The tile width that fits n tiles of the given ratio (4:3 for cameras) into a w × h stage with the largest tiles:
 * try every column count, keep the one whose tiles come out biggest. Like a video-call gallery view.
 */
export function galleryTileWidth(n: number, w: number, h: number, ratio = 4 / 3, gap = 10): number {
  let best = 0;
  for (let cols = 1; cols <= Math.max(1, n); cols++) {
    const rows = Math.ceil(n / cols);
    const byW = (w - gap * (cols - 1)) / cols;
    const byH = ((h - gap * (rows - 1)) / rows) * ratio;
    best = Math.max(best, Math.min(byW, byH));
  }
  return Math.max(120, Math.floor(best));
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

function Tile({ stream, name, me, mic, cam, screen, status }: { stream: MediaStream; name: string; me?: boolean; mic: boolean; cam: boolean; screen: boolean; status?: string }) {
  const t = useT('meet');
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (v && v.srcObject !== stream) v.srcObject = stream;
  }, [stream]);
  const showVideo = (cam || screen) && stream.getVideoTracks().length > 0;
  return (
    <div className={`meet-tile${screen ? ' screen' : ''}`}>
      <video ref={ref} autoPlay playsInline muted={me} className={me && !screen ? 'mirror' : undefined} style={{ visibility: showVideo ? 'visible' : 'hidden' }} />
      {!showVideo && <div className="meet-avatar">{(name || '?').trim().slice(0, 1).toUpperCase()}</div>}
      <div className="meet-name">
        {!mic && <MicOff size={13} aria-label={t('Stumm')} />}
        <span>{me ? t('{name} (du)', { name }) : name}</span>
        {status === 'connecting' || status === 'new' ? <span className="muted"> · {t('verbindet …')}</span> : status === 'failed' ? <span className="meet-bad"> · {t('keine Verbindung')}</span> : null}
      </div>
    </div>
  );
}

function Room({ client, title, onLeave, manage }: { client: MeetClient; title: string; onLeave: () => void; manage?: { info: Info; onGuests: (on: boolean) => void; onEnd: () => void } }) {
  const t = useT('meet');
  const [chatOpen, setChatOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [text, setText] = useState('');
  const [invite, setInvite] = useState(false);
  const feed = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (chatOpen) setUnread(0);
    feed.current?.scrollTo({ top: feed.current.scrollHeight });
  }, [chatOpen, client.chat.length]);
  (client as any).onChatLine = (l: ChatLine) => {
    if (!chatOpen && l.from !== client.me?.id) setUnread((n) => n + 1);
  };
  const me = client.me;
  const peers = client.peers;
  const count = peers.length + 1;
  // camera pictures are 4:3; while someone shares a screen, the wider 16:9 keeps text readable
  const sharing = client.sharing || peers.some((p) => p.screen);
  const [stage, size] = useSize<HTMLDivElement>();
  const tileW = size.w ? galleryTileWidth(count, size.w, size.h, sharing ? 16 / 9 : 4 / 3) : 0;
  return (
    <div className="meet">
      <div className="meet-top">
        <strong className="grow">{title}</strong>
        <span className="muted small">
          <Users size={14} /> {count}
        </span>
      </div>
      <div className="meet-body">
        <div className="meet-stage">
        <div ref={stage} className={`meet-grid${sharing ? ' wide' : ''}`} style={tileW ? ({ '--tile-w': `${tileW}px` } as React.CSSProperties) : undefined}>
          {me && <Tile stream={client.preview} name={me.name} me mic={client.mic} cam={client.cam} screen={client.sharing} />}
          {peers.map((p) => (
            <Tile key={p.id} stream={p.stream} name={p.name} mic={p.mic} cam={p.cam} screen={p.screen} status={p.status} />
          ))}
        </div>
          {!peers.length && <div className="meet-alone muted">{t('Noch niemand da. Die anderen sehen die Besprechung im Chat und können beitreten.')}</div>}
        </div>
        {chatOpen && (
          <aside className="meet-chat">
            <div className="meet-chat-head">
              <strong className="grow">{t('Chat')}</strong>
              <button className="icon-btn" onClick={() => setChatOpen(false)} aria-label={t('Schließen')}>
                <X size={16} />
              </button>
            </div>
            <div className="meet-chat-feed" ref={feed}>
              {!client.chat.length && <p className="muted small">{t('Nachrichten hier sehen alle in der Besprechung. Sie werden nicht gespeichert.')}</p>}
              {client.chat.map((l, i) => (
                <div key={i} className="meet-line">
                  <b>{l.from === me?.id ? t('Du') : l.name}</b> <span className="muted small">{new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  <div>{l.text}</div>
                </div>
              ))}
            </div>
            <form
              className="meet-chat-form"
              onSubmit={(e) => {
                e.preventDefault();
                client.say(text);
                setText('');
              }}
            >
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t('Nachricht …')} maxLength={1000} aria-label={t('Nachricht')} />
              <button className="btn small" disabled={!text.trim()} aria-label={t('Senden')}>
                <Send size={14} />
              </button>
            </form>
          </aside>
        )}
      </div>
      {invite && manage && (
        <div className="meet-invite">
          {manage.info.guests && manage.info.guest_link ? (
            <>
              <span className="small">{t('Gäste ohne Login treten mit diesem Link bei:')}</span>
              <code>{manage.info.guest_link}</code>
              <Copy text={manage.info.guest_link} label={t('Link kopieren')} />
              <button className="btn small ghost" onClick={() => manage.onGuests(false)}>
                {t('Link abschalten')}
              </button>
            </>
          ) : (
            <>
              <span className="small">{t('Kunden oder Partner ohne Login einladen? Sie bekommen einen Link und geben nur ihren Namen ein.')}</span>
              <button className="btn small" onClick={() => manage.onGuests(true)}>
                {t('Gast-Link erstellen')}
              </button>
            </>
          )}
        </div>
      )}
      <div className="meet-bar">
        <button className={`meet-btn${client.mic ? '' : ' off'}`} disabled={!client.hasMic} onClick={() => client.setMic(!client.mic)} title={!client.hasMic ? t('Kein Mikrofon') : client.mic ? t('Stumm schalten') : t('Mikrofon an')}>
          {client.mic ? <Mic size={18} /> : <MicOff size={18} />}
        </button>
        <button className={`meet-btn${client.cam ? '' : ' off'}`} disabled={!client.hasCam} onClick={() => client.setCam(!client.cam)} title={!client.hasCam ? t('Keine Kamera') : client.cam ? t('Kamera aus') : t('Kamera an')}>
          {client.cam ? <Video size={18} /> : <VideoOff size={18} />}
        </button>
        {canShareScreen() && (
          <button className={`meet-btn${client.sharing ? ' on' : ''}`} onClick={() => void (client.sharing ? client.stopScreen() : client.shareScreen())} title={client.sharing ? t('Teilen beenden') : t('Bildschirm teilen')}>
            <MonitorUp size={18} />
          </button>
        )}
        <button className={`meet-btn${chatOpen ? ' on' : ''}`} onClick={() => setChatOpen((o) => !o)} title={t('Chat')}>
          <MessageSquare size={18} />
          {unread > 0 && <span className="meet-dot">{unread}</span>}
        </button>
        {manage && (
          <button className={`meet-btn${invite ? ' on' : ''}`} onClick={() => setInvite((o) => !o)} title={t('Gäste einladen')}>
            <Link2 size={18} />
          </button>
        )}
        <button className="meet-btn leave" onClick={onLeave} title={t('Verlassen')}>
          <PhoneOff size={18} /> <span>{t('Verlassen')}</span>
        </button>
        {manage && (
          <button className="btn small ghost meet-end" onClick={manage.onEnd}>
            {t('Für alle beenden')}
          </button>
        )}
      </div>
    </div>
  );
}

/** Joins: asks for camera and microphone, then connects. */
function useJoin() {
  const [client, setClient] = useState<MeetClient | null>(null);
  const [state, setState] = useState<'lobby' | 'joining' | 'in' | 'left' | 'ended' | 'lost'>('lobby');
  const [, setN] = useState(0);
  const bump = () => setN((n) => n + 1);
  useEffect(() => () => client?.leave(), [client]);
  const join = async (ticket: () => Promise<{ path: string }>, start: { mic: boolean; cam: boolean }) => {
    setState('joining');
    const media = await getLocalMedia();
    let path: string;
    try {
      path = (await ticket()).path;
    } catch (e) {
      for (const tr of media.stream.getTracks()) tr.stop();
      setState('lobby');
      throw e;
    }
    const c: MeetClient = new MeetClient(
      media.stream,
      {
        change: bump,
        chat: (l) => (c as any).onChatLine?.(l),
        ended: () => setState('ended'),
        closed: (why) => setState((s) => (s === 'ended' ? s : why === 'left' ? 'left' : 'lost')),
      },
      start,
    );
    c.connect(path);
    setClient(c);
    setState('in');
    return media;
  };
  return { client, state, setState, join };
}

function Lobby({ title, sub, people, children, onJoin, busy, start, setStart }: { title: string; sub?: string; people?: string; children?: React.ReactNode; onJoin: () => void; busy: boolean; start: { mic: boolean; cam: boolean }; setStart: (s: { mic: boolean; cam: boolean }) => void }) {
  const t = useT('meet');
  return (
    <div className="meet-lobby card">
      <Video size={28} className="meet-lobby-icon" />
      <h2>{title}</h2>
      {sub && <p className="muted">{sub}</p>}
      {people && <p className="small">{people}</p>}
      {children}
      <div className="meet-lobby-toggles">
        <label>
          <input type="checkbox" checked={start.mic} onChange={(e) => setStart({ ...start, mic: e.target.checked })} /> {t('Mit Mikrofon')}
        </label>
        <label>
          <input type="checkbox" checked={start.cam} onChange={(e) => setStart({ ...start, cam: e.target.checked })} /> {t('Mit Kamera')}
        </label>
      </div>
      <button className="btn" onClick={onJoin} disabled={busy}>
        {busy ? <Spinner /> : <Video size={16} />} {t('Beitreten')}
      </button>
      <p className="muted small">{t('Der Browser fragt nach Kamera und Mikrofon. Ohne sie kannst du trotzdem zusehen und schreiben.')}</p>
    </div>
  );
}

/** For team members: /app/team-chat/meet/:id */
export function MeetingRoom({ id }: { id: string }) {
  const t = useT('meet');
  const [info, setInfo] = useState<Info | null>(null);
  const [err, setErr] = useState('');
  const [start, setStart] = useState({ mic: true, cam: true });
  const { client, state, setState, join } = useJoin();
  const load = () =>
    api.get<Info>(`/api/team-chat/meetings/${id}`).then(
      (r) => (setInfo(r), r.ended_at && setState((s) => (s === 'lobby' ? 'ended' : s))),
      (e) => setErr((e as Error).message),
    );
  useEffect(() => {
    void load();
  }, [id]);
  if (err) return <div className="meet-lobby card">{err}</div>;
  if (!info) return <Spinner />;
  const back = () => navigate(`team-chat/${info.channel_id}`);
  if (state === 'in' && client)
    return (
      <Room
        client={client}
        title={info.title}
        onLeave={() => client.leave()}
        manage={
          info.can_manage
            ? {
                info,
                onGuests: async (on) => {
                  const r = await act(() => api.post<Info>(`/api/team-chat/meetings/${id}/guests`, { on }));
                  if (r) setInfo(r);
                },
                onEnd: async () => {
                  if (confirmAsk(t('Die Besprechung für alle beenden?'))) await act(() => api.post(`/api/team-chat/meetings/${id}/end`, {}));
                },
              }
            : undefined
        }
      />
    );
  const header = (
    <button className="btn secondary small" onClick={back}>
      <ArrowLeft size={14} /> {t('Zurück zum Chat')}
    </button>
  );
  if (state === 'ended' || info.ended_at)
    return (
      <div className="meet-lobby card">
        <h2>{info.title}</h2>
        <p className="muted">{t('Diese Besprechung ist beendet.')}</p>
        {header}
      </div>
    );
  if (state === 'left' || state === 'lost')
    return (
      <div className="meet-lobby card">
        <h2>{state === 'left' ? t('Du hast die Besprechung verlassen.') : t('Die Verbindung ist abgebrochen.')}</h2>
        <div className="actions" style={{ justifyContent: 'center' }}>
          <button className="btn" onClick={() => (setState('lobby'), void load())}>
            {t('Wieder beitreten')}
          </button>
          {header}
        </div>
      </div>
    );
  const names = info.people.map((p) => p.name);
  return (
    <>
      <div style={{ marginBottom: 12 }}>{header}</div>
      <Lobby
        title={info.title}
        sub={info.scheduled_at && !info.opened ? `${plannedLine(t, info.scheduled_at, info.duration_min)} · ${t('von {name}', { name: info.started_by_name })}` : t('Gestartet von {name}', { name: info.started_by_name })}
        people={names.length ? t('Schon da: {names}', { names: names.join(', ') }) : t('Noch niemand da.')}
        busy={state === 'joining'}
        start={start}
        setStart={setStart}
        onJoin={() => void join(() => api.post(`/api/team-chat/meetings/${id}/ticket`, {}), start).catch((e) => toast((e as Error).message))}
      />
    </>
  );
}

/** For guests without a login: /app/join/:token */
export function GuestMeeting({ token }: { token: string }) {
  const t = useT('meet');
  const [info, setInfo] = useState<GuestInfo | null>(null);
  const [err, setErr] = useState('');
  const [name, setName] = useState(() => localStorage.getItem('pghl.meet.name') ?? '');
  const [start, setStart] = useState({ mic: true, cam: true });
  const { client, state, setState, join } = useJoin();
  useEffect(() => {
    api.get<GuestInfo>(`/api/public/meet/${encodeURIComponent(token)}`).then(setInfo, (e) => setErr((e as Error).message));
  }, [token]);
  let body: React.ReactNode;
  if (err) body = <div className="meet-lobby card">{err}</div>;
  else if (!info) body = <Spinner />;
  else if (state === 'in' && client) body = <Room client={client} title={info.title} onLeave={() => client.leave()} />;
  else if (info.ended || state === 'ended')
    body = (
      <div className="meet-lobby card">
        <h2>{info.title}</h2>
        <p className="muted">{t('Diese Besprechung ist beendet.')}</p>
      </div>
    );
  else if (state === 'left' || state === 'lost')
    body = (
      <div className="meet-lobby card">
        <h2>{state === 'left' ? t('Du hast die Besprechung verlassen.') : t('Die Verbindung ist abgebrochen.')}</h2>
        <button className="btn" onClick={() => setState('lobby')}>
          {t('Wieder beitreten')}
        </button>
      </div>
    );
  else
    body = (
      <Lobby
        title={info.title}
        sub={[info.company ? t('{host} von {company} lädt dich ein.', { host: info.host, company: info.company }) : t('{host} lädt dich ein.', { host: info.host }), plannedLine(t, info.scheduled_at, info.duration_min)].filter(Boolean).join(' ')}
        busy={state === 'joining'}
        start={start}
        setStart={setStart}
        onJoin={() => {
          if (!name.trim()) return toast(t('Bitte gib deinen Namen ein.'));
          localStorage.setItem('pghl.meet.name', name.trim());
          void join(() => api.post(`/api/public/meet/${encodeURIComponent(token)}/ticket`, { name: name.trim() }), start).catch((e) => toast((e as Error).message));
        }}
      >
        <label className="field meet-guest-name">
          <span>{t('Dein Name')}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
        </label>
      </Lobby>
    );
  return <div className="meet-guest">{body}</div>;
}
