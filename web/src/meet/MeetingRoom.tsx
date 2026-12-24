import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { dragFrom, saveNumber, savedNumber } from '../drag';
import { ArrowLeft, Check, ChevronUp, Circle, Download, FileText, Hand, Link2, Lock, Maximize2, MessageSquare, Mic, MicOff, Minimize2, MonitorUp, MoreHorizontal, Paperclip, PhoneOff, Pin, PinOff, Send, SlidersHorizontal, Smile, Sparkles, Users, Video, VideoOff, X } from 'lucide-react';
import { api } from '../api';
import { BASE, Copy, Modal, Spinner, act, confirmDialog, navigate, toast, toastError } from '../ui';
import { fmtDateTime, useT } from '../i18n';
import { Menu } from '../pages/CollabKit';
import { MAX_FILE_BYTES, MAX_MEDIA_BYTES, MeetClient, isMediaFile, REACTIONS, backgroundsSupported, canPickSpeaker, canShareScreen, getLocalMedia, listDevices, savedBackground, VIDEO_QUALITIES, type Background, type ChatLine, type ControlAction, type VideoQuality } from './client';
import { BackgroundPicker } from './BackgroundPicker';
import { BUBBLE_MAX, BUBBLE_MIN, type ScreenCam } from './screen-cam';
import { MeetingRecorder, canRecord, stopOnServer, type RecSource } from './recorder';
import { lastKind, rememberKind, useMeetingKinds, type MeetingKind } from './kinds';
import { ProfileCard } from '../pages/ProfileCard';
import { looksLikeSite, logoPng, squareJpeg } from '../pictures';
import { useSession } from '../session';
import './meet.css';

/**
 * A meeting room of the Team-Chat (server: modules/teamchat-meet.ts; engine: ./client.ts). Team members come from the card in a
 * conversation (/app/team-chat/meet/:id); guests from a shared link (/app/join/:token) and only type their name.
 */

type Info = { id: string; title: string; channel_id: string; started_by_name: string; ended_at: string | null; people: { id: string; name: string; guest: boolean }[]; max_people: number; can_manage: boolean; guests: boolean; guest_link: string | null; scheduled_at?: string | null; duration_min?: number; opened?: boolean; recording?: boolean };
type GuestInfo = { title: string; host: string; company: string; ended: boolean; recording?: boolean; people: number; max_people: number; scheduled_at?: string | null; duration_min?: number };
/** "Planned for Tue, Dec 29, 3:00 PM · 30 min" while a planned meeting waits for its time. */
const plannedLine = (t: ReturnType<typeof useT>, at?: string | null, min?: number) => (at ? t('Geplant für {when} · {n} Min.', { when: fmtDateTime(at, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), n: min ?? 30 }) : '');

/**
 * The tile width that fits n tiles of the given ratio (4:3 for cameras) into a w × h stage with the largest tiles:
 * try every column count, keep the one whose tiles come out biggest. Like a video-call gallery view.
 */
/** Space between the pictures – keep in step with .meet-grid's gap in meet.css. */
const GRID_GAP = 16;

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

// --- sound: who is talking, the join chime ----------------------------------------------------------------------------------
let audioCtx: AudioContext | null = null;
const ctxAudio = () => {
  if (typeof AudioContext === 'undefined') return null;
  audioCtx ??= new AudioContext();
  if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => undefined);
  return audioCtx;
};
/** True while the stream carries speech (a short level check, like the green frame in every video call). */
function useSpeaking(stream: MediaStream, on: boolean) {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    const track = stream.getAudioTracks()[0];
    const ac = on && track ? ctxAudio() : null;
    if (!ac || !track) {
      setSpeaking(false);
      return;
    }
    let src: MediaStreamAudioSourceNode;
    try {
      src = ac.createMediaStreamSource(new MediaStream([track]));
    } catch {
      return;
    }
    const an = ac.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    const buf = new Uint8Array(an.fftSize);
    let last = 0;
    let state = false;
    const timer = setInterval(() => {
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += ((v - 128) / 128) ** 2;
      if (Math.sqrt(sum / buf.length) > 0.035) last = Date.now();
      const now = Date.now() - last < 700;
      if (now !== state) setSpeaking((state = now));
    }, 150);
    return () => {
      clearInterval(timer);
      src.disconnect();
    };
  }, [stream, on]);
  return speaking;
}
function chime(high = false) {
  const ac = ctxAudio();
  if (!ac) return;
  try {
    const t0 = ac.currentTime;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.frequency.value = high ? 880 : 660;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.06, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
    o.connect(g).connect(ac.destination);
    o.start(t0);
    o.stop(t0 + 0.4);
  } catch {
    /* no sound then */
  }
}

/** Web addresses in a chat line become links: https://…, www.… and name.com/… (the same rule as Team chat, server/services/wiki-markdown.ts). */
const BARE_HOST =
  /^(?:www\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|io|co|ai|app|dev|biz|info|me|tv|us|uk|ca|au|nz|ie|de|at|ch|es|fr|it|nl|be|eu|se|no|dk|fi|pl|pt|br|mx|in|jp|xyz|site|online|store|shop|tech|cloud|page|link|ly|gg|fm|so|edu|gov)(?![a-z0-9-])(?=$|[/?#:]|[.,;:!?'")\]}]*(?:\s|$))/i;
function linked(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let plain = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (/[a-z0-9]/i.test(c) && (i === 0 || /[\s(]/.test(text[i - 1]))) {
      const scheme = /^https?:\/\//i.test(text.slice(i, i + 8));
      if (scheme || BARE_HOST.test(text.slice(i, i + 260))) {
        let k = i;
        while (k < text.length && !/[\s<>"]/.test(text[k])) k++;
        let url = text.slice(i, k);
        while (/[.,;:!?'*_~\])}]$/.test(url) && !(url.endsWith(')') && url.includes('('))) url = url.slice(0, -1);
        if (!url.includes('@') && /^(?:https?:\/\/)?[^/\s]+\.[^/\s]+/i.test(url)) {
          if (plain) out.push(plain);
          plain = '';
          out.push(
            <a key={i} href={scheme ? url : `https://${url}`} target="_blank" rel="noopener noreferrer nofollow">
              {url}
            </a>,
          );
          i += url.length;
          continue;
        }
      }
    }
    plain += c;
    i++;
  }
  if (plain) out.push(plain);
  return out;
}

const sizeText = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

type Float = { key: number; from: string; emoji: string };

function Tile({ stream, name, avatar, company, logo, me, mic, cam, screen, status, hand, host, guest, speaker, floats, focused, onPin, small, unmirrored, bubble }: { bubble?: ScreenCam | null; stream: MediaStream; name: string; avatar?: string | null; company?: string | null; logo?: string | null; me?: boolean; unmirrored?: boolean; mic: boolean; cam: boolean; screen: boolean; status?: string; hand?: number; host?: boolean; guest?: boolean; speaker?: string; floats?: Float[]; focused?: boolean; onPin?: () => void; small?: boolean }) {
  const t = useT('meet');
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (v && v.srcObject !== stream) v.srcObject = stream;
  }, [stream]);
  useEffect(() => {
    const v = ref.current as (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (v && !me && v.setSinkId) void v.setSinkId(speaker ?? '').catch(() => undefined);
  }, [speaker, me]);
  const speaking = useSpeaking(stream, mic);
  const showVideo = (cam || screen) && stream.getVideoTracks().length > 0;
  return (
    <div className={`meet-tile${screen ? ' screen' : ''}${speaking ? ' speaking' : ''}${small ? ' small' : ''}${showVideo ? '' : ' cam-off'}`} onDoubleClick={onPin}>
      <video ref={ref} autoPlay playsInline muted={me} className={me && !screen && !unmirrored ? 'mirror' : undefined} style={{ visibility: showVideo ? 'visible' : 'hidden' }} />
      {bubble && showVideo && !small && <BubbleEditor cam={bubble} video={ref} />}
      {!showVideo && <div className="meet-avatar">{avatar ? <img src={avatar} alt="" /> : (name || '?').trim().slice(0, 1).toUpperCase()}</div>}
      {!!hand && (
        <div className="meet-hand" title={t('Hand gehoben')}>
          <Hand size={16} />
        </div>
      )}
      {onPin && (
        <button type="button" className="meet-pin" onClick={onPin} title={focused ? t('Nicht mehr groß zeigen') : t('Groß zeigen')} aria-label={focused ? t('Nicht mehr groß zeigen') : t('Groß zeigen')}>
          {focused ? <PinOff size={14} /> : <Pin size={14} />}
        </button>
      )}
      <div className="meet-floats" aria-hidden="true">
        {floats?.map((f) => (
          <span key={f.key}>{f.emoji}</span>
        ))}
      </div>
      {/* the name as a TV lower third: the company logo on a light plate, the name, then company, role and state */}
      <div className={`meet-name${logo ? ' has-logo' : ''}`}>
        {logo && (
          <span className="meet-logo">
            <img src={logo} alt={company || ''} />
          </span>
        )}
        <span className="meet-name-text">
          <span className="meet-name-main">
            {!mic && <MicOff size={small ? 12 : 14} aria-label={t('Stumm')} />}
            <b>{name}</b>
          </span>
          {(() => {
            const bad = status === 'failed';
            const sub = [me ? t('Du') : null, company || null, host ? t('Gastgeber') : guest ? t('Gast') : null, status === 'connecting' || status === 'new' ? t('verbindet …') : bad ? t('keine Verbindung') : !showVideo ? t('Kamera ist aus') : null].filter(Boolean);
            return !small && sub.length > 0 && <span className={`meet-name-sub${bad ? ' meet-bad' : ''}`}>{sub.join(' · ')}</span>;
          })()}
        </span>
      </div>
    </div>
  );
}

/**
 * Move and resize your camera bubble while you share your screen – on your own tile, over the bubble in the picture. Drag the
 * bubble to move it, drag the dot on its edge (or scroll) to make it bigger or smaller, double-click to put it back. Keys: arrows
 * move it, + and − change its size. What you see here is exactly what the others see.
 */
function BubbleEditor({ cam, video }: { cam: ScreenCam; video: React.RefObject<HTMLVideoElement | null> }) {
  const t = useT('meet');
  const [, redraw] = useState(0);
  const bump = () => redraw((n) => n + 1);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const ro = new ResizeObserver(bump);
    ro.observe(v);
    v.addEventListener('resize', bump);
    v.addEventListener('loadedmetadata', bump);
    return () => {
      ro.disconnect();
      v.removeEventListener('resize', bump);
      v.removeEventListener('loadedmetadata', bump);
    };
  }, [video]);
  const v = video.current;
  const { w: W, h: H } = cam.size;
  if (!v || !v.clientWidth || !W) return null;
  // the picture inside the tile (object-fit: contain): its scale and offset
  const s = Math.min(v.clientWidth / W, v.clientHeight / H);
  const ox = (v.clientWidth - W * s) / 2;
  const oy = (v.clientHeight - H * s) / 2;
  const unit = Math.min(W, H) * s; // pixels on screen for size 1
  const d = cam.place.size * unit;
  const left = ox + cam.place.x * W * s - d / 2;
  const top = oy + cam.place.y * H * s - d / 2;
  const moveFrom = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.meet-bubble-size')) return;
    e.stopPropagation();
    const p0 = { ...cam.place };
    dragFrom(
      e,
      (dx, dy) => (cam.move({ x: p0.x + dx / (W * s), y: p0.y + dy / (H * s) }), bump()),
      () => cam.move({}, true),
    );
  };
  const sizeFrom = (e: React.PointerEvent) => {
    e.stopPropagation();
    const p0 = cam.place.size;
    dragFrom(
      e,
      (dx, dy) => (cam.move({ size: p0 + (dx + dy) / unit }), bump()),
      () => cam.move({}, true),
    );
  };
  const key = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const p = cam.place;
    const next =
      e.key === 'ArrowLeft' ? { x: p.x - step } : e.key === 'ArrowRight' ? { x: p.x + step } : e.key === 'ArrowUp' ? { y: p.y - step } : e.key === 'ArrowDown' ? { y: p.y + step } : e.key === '+' || e.key === '=' ? { size: p.size + 0.02 } : e.key === '-' || e.key === '_' ? { size: p.size - 0.02 } : null;
    if (!next) return;
    e.preventDefault();
    cam.move(next, true);
    bump();
  };
  return (
    <div
      className="meet-bubble-edit"
      style={{ left, top, width: d, height: d }}
      role="slider"
      tabIndex={0}
      aria-label={t('Kamerablase: ziehen zum Verschieben, Rand ziehen für die Größe')}
      aria-valuemin={Math.round(BUBBLE_MIN * 100)}
      aria-valuemax={Math.round(BUBBLE_MAX * 100)}
      aria-valuenow={Math.round(cam.place.size * 100)}
      title={t('Ziehen zum Verschieben · Punkt am Rand ziehen oder scrollen für die Größe · Doppelklick: zurück in die Ecke')}
      onPointerDown={moveFrom}
      onKeyDown={key}
      onDoubleClick={(e) => {
        e.stopPropagation();
        cam.reset();
        bump();
      }}
      onWheel={(e) => {
        cam.move({ size: cam.place.size + (e.deltaY < 0 ? 0.02 : -0.02) }, true);
        bump();
      }}
    >
      <span className="meet-bubble-size" onPointerDown={sizeFrom} aria-hidden="true" />
    </div>
  );
}

const qualityLabel = (t: ReturnType<typeof useT>, q: VideoQuality) =>
  ({
    saver: t('Datensparend (360p)'),
    standard: t('Standard (480p)'),
    auto: t('Automatisch (empfohlen)'),
    hd: t('HD (720p)'),
    fullhd: t('Full HD (1080p)'),
  })[q];

/** Camera, microphone and speaker to use, and the video quality. */
function DevicesDialog({ client, onClose }: { client: MeetClient; onClose: () => void }) {
  const t = useT('meet');
  const [d, setD] = useState<Awaited<ReturnType<typeof listDevices>> | null>(null);
  const [, bump] = useState(0);
  useEffect(() => {
    void listDevices().then(setD);
  }, []);
  const pick = async (kind: 'audioinput' | 'videoinput', id: string) => {
    try {
      await client.useDevice(kind, id);
      bump((n) => n + 1);
    } catch {
      toast(t('Dieses Gerät lässt sich gerade nicht verwenden – ist es in einem anderen Programm offen?'));
    }
  };
  const label = (x: MediaDeviceInfo, i: number, what: string) => x.label || `${what} ${i + 1}`;
  return (
    <Modal title={t('Kamera, Mikrofon und Videoqualität')} onClose={onClose}>
      {!d ? (
        <Spinner />
      ) : (
        <div className="meet-devices">
          <label className="field">
            <span>{t('Kamera')}</span>
            <select value={client.deviceOf('videoinput')} disabled={!client.hasCam} onChange={(e) => void pick('videoinput', e.target.value)}>
              {!client.hasCam && <option value="">{t('Keine Kamera')}</option>}
              {d.cams.map((x, i) => (
                <option key={x.deviceId} value={x.deviceId}>
                  {label(x, i, t('Kamera'))}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('Videoqualität')}</span>
            <select
              value={client.quality}
              disabled={!client.hasCam}
              onChange={(e) => {
                void client.setQuality(e.target.value as VideoQuality).then(() => bump((n) => n + 1));
              }}
            >
              {VIDEO_QUALITIES.map((q) => (
                <option key={q} value={q}>
                  {qualityLabel(t, q)}
                </option>
              ))}
            </select>
            <span className="muted small">{t('Höher ist schärfer, braucht aber schnelleres Internet und mehr Akku. Ruckelt das Bild, eine Stufe niedriger wählen. Gilt auf diesem Gerät für alle Besprechungen.')}</span>
          </label>
          <label className="field">
            <span>{t('Mikrofon')}</span>
            <select value={client.deviceOf('audioinput')} disabled={!client.hasMic} onChange={(e) => void pick('audioinput', e.target.value)}>
              {!client.hasMic && <option value="">{t('Kein Mikrofon')}</option>}
              {d.mics.map((x, i) => (
                <option key={x.deviceId} value={x.deviceId}>
                  {label(x, i, t('Mikrofon'))}
                </option>
              ))}
            </select>
          </label>
          {canPickSpeaker() && d.speakers.length > 0 && (
            <label className="field">
              <span>{t('Lautsprecher')}</span>
              <select
                value={client.speaker}
                onChange={(e) => {
                  client.speaker = e.target.value;
                  bump((n) => n + 1);
                  chime();
                }}
              >
                <option value="">{t('Wie im System eingestellt')}</option>
                {d.speakers
                  .filter((x) => x.deviceId !== 'default')
                  .map((x, i) => (
                    <option key={x.deviceId} value={x.deviceId}>
                      {label(x, i, t('Lautsprecher'))}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <p className="muted small">{t('Die Auswahl gilt für diese Besprechung. Fehlt ein Gerät, schließe es an und öffne dieses Fenster neu.')}</p>
        </div>
      )}
    </Modal>
  );
}

/**
 * The small ^ next to the microphone and camera buttons (as in other meeting apps): pick the microphone and speaker, or the
 * camera, background and video quality, without going through ⋯. The full settings window stays in ⋯ and at the end of the list.
 */
function DeviceMenu({ client, kind, onBackground, onSettings }: { client: MeetClient; kind: 'audio' | 'video'; onBackground: () => void; onSettings: () => void }) {
  const t = useT('meet');
  const [open, setOpen] = useState(false);
  const [d, setD] = useState<Awaited<ReturnType<typeof listDevices>> | null>(null);
  const [, bump] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    void listDevices().then(setD);
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('mousedown', down);
    window.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);
  const use = async (k: 'audioinput' | 'videoinput', id: string) => {
    setOpen(false);
    try {
      await client.useDevice(k, id);
      bump((n) => n + 1);
    } catch {
      toast(t('Dieses Gerät lässt sich gerade nicht verwenden – ist es in einem anderen Programm offen?'));
    }
  };
  const row = (key: string, label: string, on: boolean, act: () => void, disabled = false) => (
    <button key={key} type="button" role="menuitemradio" aria-checked={on} className="meet-dev-row" disabled={disabled} onClick={act}>
      <span className="meet-dev-check">{on && <Check size={14} />}</span> <span className="meet-dev-name">{label}</span>
    </button>
  );
  const name = (x: MediaDeviceInfo, i: number, what: string) => x.label || `${what} ${i + 1}`;
  const title = kind === 'video' ? t('Kamera und Hintergrund wählen') : t('Mikrofon und Lautsprecher wählen');
  const cur = client.deviceOf(kind === 'video' ? 'videoinput' : 'audioinput');
  return (
    <div className="ck-menu-wrap meet-caret-wrap" ref={ref}>
      <button type="button" className={`meet-caret${open ? ' on' : ''}`} title={title} aria-label={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronUp size={14} />
      </button>
      {open && (
        <div className="ck-menu up meet-dev-menu" role="menu">
          {!d ? (
            <Spinner />
          ) : kind === 'video' ? (
            <>
              <h5>{t('Kamera')}</h5>
              {d.cams.length ? d.cams.map((x, i) => row(x.deviceId, name(x, i, t('Kamera')), x.deviceId === cur, () => void use('videoinput', x.deviceId), !client.hasCam)) : <p className="muted small">{t('Keine Kamera')}</p>}
              <hr />
              <button type="button" role="menuitem" disabled={!client.hasCam} onClick={() => (setOpen(false), onBackground())}>
                <Sparkles size={15} /> {t('Hintergrund …')}
              </button>
              <h5>{t('Videoqualität')}</h5>
              {VIDEO_QUALITIES.map((q) => row(q, qualityLabel(t, q), client.quality === q, () => (setOpen(false), void client.setQuality(q).then(() => bump((n) => n + 1))), !client.hasCam))}
              <hr />
              <button type="button" role="menuitem" onClick={() => (setOpen(false), onSettings())}>
                <SlidersHorizontal size={15} /> {t('Kamera-Einstellungen …')}
              </button>
            </>
          ) : (
            <>
              <h5>{t('Mikrofon')}</h5>
              {d.mics.length ? d.mics.filter((x) => x.deviceId !== 'communications').map((x, i) => row(x.deviceId, name(x, i, t('Mikrofon')), x.deviceId === cur, () => void use('audioinput', x.deviceId), !client.hasMic)) : <p className="muted small">{t('Kein Mikrofon')}</p>}
              {canPickSpeaker() && d.speakers.length > 0 && (
                <>
                  <h5>{t('Lautsprecher')}</h5>
                  {row('', t('Wie im System eingestellt'), !client.speaker, () => ((client.speaker = ''), setOpen(false), chime()))}
                  {d.speakers
                    .filter((x) => x.deviceId !== 'default' && x.deviceId !== 'communications')
                    .map((x, i) => row(x.deviceId, name(x, i, t('Lautsprecher')), client.speaker === x.deviceId, () => ((client.speaker = x.deviceId), setOpen(false), chime())))}
                </>
              )}
              <hr />
              <button type="button" role="menuitem" onClick={() => (setOpen(false), onSettings())}>
                <SlidersHorizontal size={15} /> {t('Audio-Einstellungen …')}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Everyone in the room; hosts can mute, ask to unmute, switch cameras off, lower hands, remove, let guests in. */
function PeoplePanel({ client, onClose, style, handle }: { client: MeetClient; onClose: () => void; style?: CSSProperties; handle?: ReactNode }) {
  const t = useT('meet');
  const me = client.me;
  const host = !!me?.host;
  const peers = [...client.peers].sort((a, b) => (a.hand || Infinity) - (b.hand || Infinity) || a.name.localeCompare(b.name));
  const row = (p: { id: string; name: string; avatar?: string | null; mic: boolean; cam: boolean; hand?: number; host?: boolean; guest: boolean }, self: boolean) => (
    <div key={p.id} className="meet-person">
      <span className="meet-person-av">{p.avatar ? <img src={p.avatar} alt="" /> : (p.name || '?').slice(0, 1).toUpperCase()}</span>
      <span className="grow meet-person-name">
        {self ? t('{name} (du)', { name: p.name }) : p.name}
        {p.host && <span className="meet-tag">{t('Gastgeber')}</span>}
        {p.guest && <span className="meet-tag">{t('Gast')}</span>}
      </span>
      {!!p.hand && <Hand size={15} className="meet-hand-ico" aria-label={t('Hand gehoben')} />}
      {p.mic ? <Mic size={15} aria-label={t('Mikrofon an')} /> : <MicOff size={15} className="muted" aria-label={t('Stumm')} />}
      {p.cam ? <Video size={15} aria-label={t('Kamera an')} /> : <VideoOff size={15} className="muted" aria-label={t('Kamera aus')} />}
      {host && !self && (
        <Menu
          className="icon-btn"
          title={t('Aktionen für {name}', { name: p.name })}
          trigger={<MoreHorizontal size={16} />}
          left
          items={[
            { label: t('Stumm schalten'), icon: <MicOff size={15} />, onClick: () => client.control(p.id, 'mute'), hidden: !p.mic },
            { label: t('Bitten, das Mikrofon einzuschalten'), icon: <Mic size={15} />, onClick: () => (client.control(p.id, 'ask-unmute'), toast(t('Gefragt – {name} entscheidet selbst.', { name: p.name }))), hidden: p.mic },
            { label: t('Kamera ausschalten'), icon: <VideoOff size={15} />, onClick: () => client.control(p.id, 'cam-off'), hidden: !p.cam },
            { label: t('Hand senken'), icon: <Hand size={15} />, onClick: () => client.control(p.id, 'lower-hand'), hidden: !p.hand },
            { sep: true, label: '' },
            { label: t('Aus der Besprechung entfernen'), icon: <X size={15} />, danger: true, onClick: async () => (await confirmDialog(t('{name} aus der Besprechung entfernen? Diese Person kann dann nicht wieder beitreten.', { name: p.name }))) && client.control(p.id, 'remove') },
          ]}
        />
      )}
    </div>
  );
  return (
    <aside className="meet-chat meet-people" aria-label={t('Teilnehmende')} style={style}>
      {handle}
      <div className="meet-chat-head">
        <strong className="grow">{t('Teilnehmende ({n})', { n: peers.length + 1 })}</strong>
        <button className="icon-btn" onClick={onClose} aria-label={t('Schließen')}>
          <X size={16} />
        </button>
      </div>
      <div className="meet-chat-feed">
        {host && (
          <div className="meet-host-tools">
            <button className="btn small secondary" onClick={() => client.control(null, 'mute-all')} disabled={!peers.some((p) => p.mic)}>
              <MicOff size={14} /> {t('Alle stumm schalten')}
            </button>
            <label className="meet-switch">
              <input type="checkbox" checked={client.room.locked} onChange={(e) => client.setRoom({ locked: e.target.checked })} />
              <span>
                <b>
                  <Lock size={13} /> {t('Besprechung sperren')}
                </b>
                <small className="muted">{t('Niemand Neues kommt hinein.')}</small>
              </span>
            </label>
            <label className="meet-switch">
              <input type="checkbox" checked={client.room.lobby} onChange={(e) => client.setRoom({ lobby: e.target.checked })} />
              <span>
                <b>
                  <Users size={13} /> {t('Warteraum für Gäste')}
                </b>
                <small className="muted">{t('Gäste warten, bis du sie hereinlässt.')}</small>
              </span>
            </label>
          </div>
        )}
        {host && client.waiting.length > 0 && (
          <div className="meet-waiting">
            <strong className="small">{t('Im Warteraum ({n})', { n: client.waiting.length })}</strong>
            {client.waiting.map((w) => (
              <div key={w.id} className="meet-person">
                <span className="meet-person-av">{w.name.slice(0, 1).toUpperCase()}</span>
                <span className="grow">{w.name}</span>
                <button className="btn small" onClick={() => client.admit(w.id)}>
                  {t('Hereinlassen')}
                </button>
                <button className="btn small ghost" onClick={() => client.deny(w.id)}>
                  {t('Ablehnen')}
                </button>
              </div>
            ))}
          </div>
        )}
        {me && row({ ...me, mic: client.mic, cam: client.cam }, true)}
        {peers.map((p) => row(p, false))}
        {!host && <p className="muted small">{t('Wer die Besprechung gestartet hat, kann andere stumm schalten und Gäste hereinlassen.')}</p>}
      </div>
    </aside>
  );
}

type Notice = { key: number; text: string; actions?: { label: string; onClick: () => void; primary?: boolean }[] };

function Room({ client, title, onLeave, manage }: { client: MeetClient; title: string; onLeave: () => void; manage?: { info: Info; onGuests: (on: boolean) => void; onEnd: () => void } }) {
  const t = useT('meet');
  const [panel, setPanel] = useState<'chat' | 'people' | null>(null);
  const [unread, setUnread] = useState(0);
  const [text, setText] = useState('');
  const [invite, setInvite] = useState(false);
  const [devices, setDevices] = useState(false);
  const [bgOpen, setBgOpen] = useState(false);
  const [pin, setPin] = useState<string>('auto');
  const [floats, setFloats] = useState<Float[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [uploading, setUploading] = useState(0);
  const [full, setFull] = useState(false);
  // the recording this browser makes (hosts only); everyone sees client.room.rec
  const recorder = useRef<MeetingRecorder | null>(null);
  const mounted = useRef(true);
  const [recBusy, setRecBusy] = useState(false);
  /** the "record this meeting?" question, with the meeting type the summary is written for */
  const [recAsk, setRecAsk] = useState<MeetingKind | null>(null);
  const kinds = useMeetingKinds();
  const [, tick] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const chatOpen = panel === 'chat';
  // the side panel (chat, people) is as wide as you dragged it last time; double-click the edge for the normal width
  const [sideW, setSideW] = useState(() => savedNumber('pghl.meet.side') || 320);
  const clampSide = (w: number) => Math.round(Math.min(Math.max(260, w), Math.max(260, Math.min(760, window.innerWidth * 0.6))));
  const sideStyle = { '--meet-side': `${sideW}px` } as CSSProperties;
  const sideHandle = (
    <div
      className="meet-side-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('Breite ändern')}
      title={t('Ziehen ändert die Breite, Doppelklick setzt sie zurück')}
      tabIndex={0}
      onPointerDown={(e) => {
        const start = (e.currentTarget.parentElement?.getBoundingClientRect().width ?? sideW) | 0;
        let w = start;
        dragFrom(e, (dx) => setSideW((w = clampSide(start - dx))), () => saveNumber('pghl.meet.side', w));
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const w = clampSide(sideW + (e.key === 'ArrowLeft' ? 24 : -24));
        setSideW(w);
        saveNumber('pghl.meet.side', w);
      }}
      onDoubleClick={() => (setSideW(320), saveNumber('pghl.meet.side', 0))}
    />
  );
  useEffect(() => {
    if (chatOpen) setUnread(0);
    feed.current?.scrollTo({ top: feed.current.scrollHeight });
  }, [chatOpen, client.chat.length]);
  useEffect(() => {
    // the chosen background could not be switched on while joining: the camera stayed off so the room is not seen by surprise
    if (client.bgFailed) {
      client.bgFailed = false;
      notice({ text: t('Der Hintergrund ließ sich nicht einschalten – deine Kamera bleibt deshalb erst einmal aus.'), actions: [{ label: t('Hintergrund …'), primary: true, onClick: () => setBgOpen(true) }] }, 12000);
    }
  }, []);
  useEffect(() => {
    // joined while it records: say so right away
    if (client.room.rec) notice({ text: t('Diese Besprechung wird aufgenommen ({by}).', { by: client.room.rec.by }) }, 8000);
  }, []);
  const recording = !!client.room.rec;
  useEffect(() => {
    if (!recording) return;
    // the clock next to REC
    const iv = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(iv);
  }, [recording]);
  useEffect(() => {
    // leaving or the end of the meeting stops this browser's recording (what is left is still sent)
    const warn = (e: BeforeUnloadEvent) => {
      if (recorder.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.removeEventListener('beforeunload', warn);
      void recorder.current?.stop();
      recorder.current = null;
    };
  }, []);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const notice = (n: Omit<Notice, 'key'>, ms = 0) => {
    const key = Date.now() + Math.random();
    setNotices((l) => [...l.slice(-3), { ...n, key }]);
    if (ms) setTimeout(() => setNotices((l) => l.filter((x) => x.key !== key)), ms);
    return key;
  };
  const drop = (key: number) => setNotices((l) => l.filter((x) => x.key !== key));
  // the engine's events (set on every render: they read the latest state)
  (client as any).onChatLine = (l: ChatLine) => {
    if (!chatOpen && l.from !== client.me?.id) setUnread((n) => n + 1);
  };
  (client as any).ui = {
    react: (from: string, emoji: string) => {
      const key = Date.now() + Math.random();
      setFloats((l) => [...l.slice(-20), { key, from, emoji }]);
      setTimeout(() => setFloats((l) => l.filter((f) => f.key !== key)), 3200);
    },
    control: (action: ControlAction, by: string) => {
      if (action === 'mute') notice({ text: t('{by} hat dich stumm geschaltet.', { by }) }, 5000);
      else if (action === 'cam-off') notice({ text: t('{by} hat deine Kamera ausgeschaltet.', { by }) }, 5000);
      else if (action === 'lower-hand') notice({ text: t('{by} hat deine Hand gesenkt.', { by }) }, 5000);
      else if (action === 'ask-unmute') {
        const k: number = notice({
          text: t('{by} bittet dich, dein Mikrofon einzuschalten.', { by }),
          actions: [
            { label: t('Mikrofon an'), primary: true, onClick: () => (client.setMic(true), drop(k)) },
            { label: t('Lieber nicht'), onClick: () => drop(k) },
          ],
        });
      }
    },
    // the bar above the videos shows who waits (with Let in / Decline); a knock only rings
    knock: () => chime(true),
    joined: () => chime(),
    recording: (rec: { by: string } | null) => {
      if (rec) notice({ text: t('{by} nimmt die Besprechung jetzt auf. Alle hier sind in der Aufnahme.', { by: rec.by }) }, 8000);
      else {
        notice({ text: t('Die Aufnahme ist beendet.') }, 5000);
        // another host or the server stopped it: this browser stops too
        if (recorder.current) void stopRec();
      }
    },
  };
  /** Everyone's picture and sound, for the recording (read on every frame). */
  const sources = (): RecSource[] => {
    const list: RecSource[] = [];
    const self = client.me;
    if (self) list.push({ id: self.id, name: self.name, video: client.preview.getVideoTracks()[0] ?? null, audio: client.local.getAudioTracks()[0] ?? null, cam: client.cam, screen: client.sharing, avatar: self.avatar, logo: self.logo, role: [self.company, self.host ? t('Gastgeber') : null].filter(Boolean).join(' · ') || undefined });
    for (const p of client.peers) list.push({ id: p.id, name: p.name, video: p.stream.getVideoTracks()[0] ?? null, audio: p.stream.getAudioTracks()[0] ?? null, cam: p.cam, screen: p.screen, avatar: p.avatar, logo: p.logo, role: [p.company, p.host ? t('Gastgeber') : p.guest ? t('Gast') : null].filter(Boolean).join(' · ') || undefined });
    return list;
  };
  const startRec = () => {
    if (!manage || recorder.current) return;
    setRecAsk(lastKind());
  };
  const doStartRec = async (kind: MeetingKind) => {
    setRecAsk(null);
    if (!manage || recorder.current) return;
    rememberKind(kind);
    setRecBusy(true);
    let id = '';
    try {
      const r = await api.post<{ id: string; max_sec: number }>(`/api/team-chat/meetings/${manage.info.id}/recording`, { kind });
      id = r.id;
      // left the room while asking: nothing to record
      if (!mounted.current) return void stopOnServer(id);
      const rec = new MeetingRecorder(
        r.id,
        sources,
        (msg) => {
          toastError(msg);
          void stopRec();
        },
        r.max_sec,
      );
      rec.start();
      recorder.current = rec;
    } catch (e) {
      toastError(e);
      // the server records but this browser could not start: the red sign goes away again
      if (id) void stopOnServer(id);
    } finally {
      if (mounted.current) setRecBusy(false);
    }
  };
  async function stopRec() {
    const rec = recorder.current;
    if (!rec) return;
    recorder.current = null;
    setRecBusy(true);
    try {
      await rec.stop();
      if (rec.ok) toast(t('Aufnahme gespeichert – Transkript und Zusammenfassung erscheinen gleich im Chat.'));
    } finally {
      if (mounted.current) setRecBusy(false);
    }
  }
  const recSince = client.room.rec ? Math.max(0, Math.round((Date.now() - Date.parse(client.room.rec.since)) / 1000)) : 0;
  const recClock = `${Math.floor(recSince / 60)}:${String(recSince % 60).padStart(2, '0')}`;
  const me = client.me;
  const peers = client.peers;
  const count = peers.length + 1;
  const sharer = client.sharing ? 'me' : peers.find((p) => p.screen)?.id;
  const focus = pin === 'auto' ? (sharer ?? null) : pin === 'none' ? null : pin;
  const focusValid = focus === 'me' || (focus && peers.some((p) => p.id === focus)) ? focus : null;
  const togglePin = (id: string) => setPin(focusValid === id ? 'none' : id);
  const floatsOf = (id: string) => floats.filter((f) => f.from === id);
  // camera pictures are 4:3; while someone shares a screen, the wider 16:9 keeps text readable
  const sharing = !!sharer;
  const [stage, size] = useSize<HTMLDivElement>();
  const big = focusValid ? 1 : count;
  const bigRatio = focusValid ? (focusValid === sharer ? 16 / 9 : 4 / 3) : sharing ? 16 / 9 : 4 / 3;
  const tileW = size.w ? galleryTileWidth(big, size.w, size.h, bigRatio, GRID_GAP) : 0;
  // your own picture is mirrored like a mirror – but not over a background picture: a logo on it would read backwards
  const meTile = me && <Tile key="me" stream={client.preview} name={me.name} avatar={me.avatar} company={me.company} logo={me.logo} me unmirrored={client.bg.kind === 'image'} mic={client.mic} cam={client.cam} screen={client.sharing} hand={me.hand} host={me.host} floats={floatsOf(me.id)} focused={focusValid === 'me'} onPin={() => togglePin('me')} small={!!focusValid && focusValid !== 'me'} bubble={client.sharing ? client.bubble : null} />;
  const peerTile = (p: (typeof peers)[number]) => <Tile key={p.id} stream={p.stream} name={p.name} avatar={p.avatar} company={p.company} logo={p.logo} mic={p.mic} cam={p.cam} screen={p.screen} status={p.status} hand={p.hand} host={p.host} guest={p.guest} speaker={client.speaker} floats={floatsOf(p.id)} focused={focusValid === p.id} onPin={() => togglePin(p.id)} small={!!focusValid && focusValid !== p.id} />;
  const share = async (files: FileList | File[] | null) => {
    for (const f of [...(files ?? [])].slice(0, 5)) {
      const media = isMediaFile(f);
      if (f.size > (media ? MAX_MEDIA_BYTES : MAX_FILE_BYTES)) {
        toast(media ? t('{name} ist größer als 100 MB.', { name: f.name }) : t('{name} ist größer als 8 MB.', { name: f.name }));
        continue;
      }
      setUploading((n) => n + 1);
      try {
        await client.shareFile(f, (path, body) => api.post(path, body), (path, file) => api.upload(path, file));
      } catch (e) {
        toast((e as Error).message);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };
  const handUp = !!me?.hand;
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void root.current?.requestFullscreen?.().catch(() => undefined);
  };
  return (
    <div className="meet" data-look="broadcast" ref={root}>
      {/* the slowly moving studio light behind the pictures (meet.css, "broadcast") */}
      <div className="meet-backdrop" aria-hidden="true">
        <i />
        <i />
      </div>
      <div className="meet-top">
        <strong className="grow meet-title">{title}</strong>
        {client.reconnecting && (
          <span className="meet-reconnecting" role="status">
            <Spinner /> {t('Verbindung wird wiederhergestellt …')}
          </span>
        )}
        {client.room.rec && (
          <span className="meet-rec" title={t('Wird aufgenommen von {by}', { by: client.room.rec.by })} role="status">
            <Circle size={10} fill="currentColor" /> {t('REC')} {recClock}
          </span>
        )}
        {client.room.locked && (
          <span className="muted small" title={t('Gesperrt: niemand Neues kommt hinein.')}>
            <Lock size={14} /> {t('Gesperrt')}
          </span>
        )}
        <button type="button" className="meet-count" onClick={() => setPanel(panel === 'people' ? null : 'people')} title={t('Teilnehmende')}>
          <Users size={14} /> {count}
        </button>
      </div>
      <div className="meet-body">
        <div className="meet-stage">
          {notices.length > 0 && (
            <div className="meet-notices" role="status">
              {notices.map((n) => (
                <div key={n.key} className="meet-notice">
                  <span className="grow">{n.text}</span>
                  {n.actions?.map((a) => (
                    <button key={a.label} className={`btn small${a.primary ? '' : ' ghost'}`} onClick={a.onClick}>
                      {a.label}
                    </button>
                  ))}
                  {!n.actions && (
                    <button className="icon-btn" onClick={() => drop(n.key)} aria-label={t('Schließen')}>
                      <X size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {me?.host && client.waiting.length > 0 && (
            <div className="meet-notice">
              <span className="grow">{client.waiting.length === 1 ? t('{name} möchte herein.', { name: client.waiting[0].name }) : t('{n} Personen warten im Warteraum.', { n: client.waiting.length })}</span>
              {client.waiting.length === 1 ? (
                <>
                  <button className="btn small" onClick={() => client.admit(client.waiting[0].id)}>
                    {t('Hereinlassen')}
                  </button>
                  <button className="btn small ghost" onClick={() => client.deny(client.waiting[0].id)}>
                    {t('Ablehnen')}
                  </button>
                </>
              ) : (
                <button className="btn small" onClick={() => setPanel('people')}>
                  {t('Anzeigen')}
                </button>
              )}
            </div>
          )}
          <div ref={stage} className={`meet-grid${(focusValid ? focusValid === sharer : sharing) ? ' wide' : ''}`} style={tileW ? ({ '--tile-w': `${tileW}px` } as React.CSSProperties) : undefined}>
            {focusValid ? (focusValid === 'me' ? meTile : peerTile(peers.find((p) => p.id === focusValid)!)) : [meTile, ...peers.map(peerTile)]}
          </div>
          {focusValid && (
            <div className="meet-strip">
              {focusValid !== 'me' && meTile}
              {peers.filter((p) => p.id !== focusValid).map(peerTile)}
            </div>
          )}
          {!peers.length && <div className="meet-alone muted">{t('Noch niemand da. Die anderen sehen die Besprechung im Chat und können beitreten.')}</div>}
        </div>
        {panel === 'people' && <PeoplePanel client={client} onClose={() => setPanel(null)} style={sideStyle} handle={sideHandle} />}
        {chatOpen && (
          <aside
            className="meet-chat"
            style={sideStyle}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void share(e.dataTransfer.files);
            }}
          >
            {sideHandle}
            <div className="meet-chat-head">
              <strong className="grow">{t('Chat')}</strong>
              <button className="icon-btn" onClick={() => setPanel(null)} aria-label={t('Schließen')}>
                <X size={16} />
              </button>
            </div>
            <div className="meet-chat-feed" ref={feed}>
              {!client.chat.length && <p className="muted small">{t('Nachrichten hier sehen alle in der Besprechung. Geteilte Dateien landen außerdem im Chat der Unterhaltung unter Dateien.')}</p>}
              {client.chat.map((l, i) => (
                <div key={i} className="meet-line">
                  <b>{l.from === me?.id ? t('Du') : l.name}</b> <span className="muted small">{new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  {l.text && <div>{linked(l.text)}</div>}
                  {l.file &&
                    (l.file.image ? (
                      <a className="meet-file-img" href={l.file.url} target="_blank" rel="noopener noreferrer">
                        <img src={l.file.url} alt={l.file.name} loading="lazy" />
                      </a>
                    ) : /^(video|audio)\//.test(l.file.mime) ? (
                      <div className="meet-file-media">
                        {l.file.mime.startsWith('video/') ? <video src={l.file.url} controls preload="metadata" playsInline /> : <audio src={l.file.url} controls preload="metadata" />}
                        <a className="muted small" href={`${l.file.url}?download=1`} download={l.file.name}>
                          <Download size={12} /> {l.file.name} · {sizeText(l.file.size)}
                        </a>
                      </div>
                    ) : (
                      <a className="meet-file" href={`${l.file.url}?download=1`} download={l.file.name}>
                        <FileText size={16} />
                        <span className="grow">{l.file.name}</span>
                        <span className="muted small">{sizeText(l.file.size)}</span>
                        <Download size={14} />
                      </a>
                    ))}
                </div>
              ))}
              {uploading > 0 && (
                <p className="muted small">
                  <Spinner /> {t('Wird hochgeladen …')}
                </p>
              )}
            </div>
            <form
              className="meet-chat-form"
              onSubmit={(e) => {
                e.preventDefault();
                client.say(text);
                setText('');
              }}
            >
              <input ref={fileInput} type="file" hidden multiple onChange={(e) => (void share(e.target.files), (e.target.value = ''))} />
              <button type="button" className="icon-btn" onClick={() => fileInput.current?.click()} title={t('Datei teilen')} aria-label={t('Datei teilen')}>
                <Paperclip size={16} />
              </button>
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
        <div className={`meet-split${client.mic ? '' : ' off'}`}>
          <button className={`meet-btn${client.mic ? '' : ' off'}`} disabled={!client.hasMic} onClick={() => client.setMic(!client.mic)} title={!client.hasMic ? t('Kein Mikrofon') : client.mic ? t('Stumm schalten') : t('Mikrofon an')}>
            {client.mic ? <Mic size={18} /> : <MicOff size={18} />}
          </button>
          <DeviceMenu client={client} kind="audio" onBackground={() => setBgOpen(true)} onSettings={() => setDevices(true)} />
        </div>
        <div className={`meet-split${client.cam ? '' : ' off'}`}>
          <button className={`meet-btn${client.cam ? '' : ' off'}`} disabled={!client.hasCam} onClick={() => client.setCam(!client.cam)} title={!client.hasCam ? t('Keine Kamera') : client.cam ? t('Kamera aus') : t('Kamera an')}>
            {client.cam ? <Video size={18} /> : <VideoOff size={18} />}
          </button>
          <DeviceMenu client={client} kind="video" onBackground={() => setBgOpen(true)} onSettings={() => setDevices(true)} />
        </div>
        {canShareScreen() && (
          <button className={`meet-btn meet-wide-only${client.sharing ? ' on' : ''}`} onClick={() => void (client.sharing ? client.stopScreen() : client.shareScreen())} title={client.sharing ? t('Teilen beenden') : t('Bildschirm teilen')}>
            <MonitorUp size={18} />
          </button>
        )}
        <button className={`meet-btn${handUp ? ' on' : ''}`} onClick={() => client.raiseHand(!handUp)} title={handUp ? t('Hand senken') : t('Hand heben')} aria-pressed={handUp}>
          <Hand size={18} />
        </button>
        <Menu
          className="meet-btn"
          title={t('Reaktion')}
          trigger={<Smile size={18} />}
          up
          items={REACTIONS.map((e) => ({ label: e, onClick: () => client.react(e) }))}
        />
        <button className={`meet-btn${chatOpen ? ' on' : ''}`} onClick={() => setPanel(chatOpen ? null : 'chat')} title={t('Chat')}>
          <MessageSquare size={18} />
          {unread > 0 && <span className="meet-dot">{unread}</span>}
        </button>
        <button className={`meet-btn${panel === 'people' ? ' on' : ''}`} onClick={() => setPanel(panel === 'people' ? null : 'people')} title={t('Teilnehmende')}>
          <Users size={18} />
          {me?.host && client.waiting.length > 0 && <span className="meet-dot">{client.waiting.length}</span>}
        </button>
        <Menu
          className="meet-btn"
          title={t('Mehr')}
          trigger={<MoreHorizontal size={18} />}
          up
          items={[
            { label: t('Hintergrund …'), icon: <Sparkles size={15} />, onClick: () => setBgOpen(true), hidden: !client.hasCam },
            { label: t('Kamera, Mikrofon, Videoqualität …'), icon: <SlidersHorizontal size={15} />, onClick: () => setDevices(true) },
            { label: full ? t('Vollbild beenden') : t('Vollbild'), icon: full ? <Minimize2 size={15} /> : <Maximize2 size={15} />, onClick: toggleFull, hidden: !document.fullscreenEnabled },
            { label: client.sharing ? t('Teilen beenden') : t('Bildschirm teilen'), icon: <MonitorUp size={15} />, onClick: () => void (client.sharing ? client.stopScreen() : client.shareScreen()), hidden: !canShareScreen() },
            { label: t('Datei teilen …'), icon: <Paperclip size={15} />, onClick: () => (setPanel('chat'), setTimeout(() => fileInput.current?.click(), 50)) },
            { label: t('Gäste einladen …'), icon: <Link2 size={15} />, onClick: () => setInvite((o) => !o), hidden: !manage },
            { label: t('Aufnehmen'), icon: <Circle size={15} />, onClick: () => void startRec(), hidden: !manage || recording || recBusy || !canRecord() },
            { label: t('Aufnahme beenden'), icon: <Circle size={15} fill="currentColor" />, onClick: () => void stopRec(), hidden: !recorder.current },
            { label: t('Wieder alle gleich groß'), icon: <PinOff size={15} />, onClick: () => setPin('none'), hidden: !focusValid },
            { sep: true, label: '', hidden: !manage },
            { label: t('Für alle beenden'), icon: <PhoneOff size={15} />, danger: true, onClick: () => manage?.onEnd(), hidden: !manage },
          ]}
        />
        <button className="meet-btn leave" onClick={onLeave} title={t('Verlassen')}>
          <PhoneOff size={18} /> <span>{t('Verlassen')}</span>
        </button>
        {manage && (
          <button className="btn small ghost meet-end" onClick={manage.onEnd}>
            {t('Für alle beenden')}
          </button>
        )}
      </div>
      {devices && <DevicesDialog client={client} onClose={() => setDevices(false)} />}
      {recAsk && (
        <Modal
          title={t('Besprechung aufnehmen')}
          onClose={() => setRecAsk(null)}
          footer={
            <>
              <button className="btn secondary" onClick={() => setRecAsk(null)}>
                {t('Abbrechen')}
              </button>
              <button className="btn" onClick={() => void doStartRec(recAsk)} data-tour="meet-rec-start">
                <Circle size={14} fill="currentColor" /> {t('Aufnehmen')}
              </button>
            </>
          }
        >
          <p>{t('Alle im Raum sehen, dass aufgenommen wird. Danach kommen das Video, ein Transkript und eine KI-Zusammenfassung in den Chat – und unter Besprechungen.')}</p>
          <label className="field">
            <span>{t('Art der Besprechung')}</span>
            <select value={recAsk} onChange={(e) => setRecAsk(e.target.value as MeetingKind)}>
              {kinds.list.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
            <small className="muted">{t('Die Zusammenfassung achtet darauf: {what}. Das lässt sich später noch ändern.', { what: kinds.list.find((k) => k.id === recAsk)?.hint ?? '' })}</small>
          </label>
        </Modal>
      )}
      {bgOpen && <BackgroundPicker current={client.bg} preview={client.local} busy={client.bgBusy} team={!me?.guest} onPick={(bg) => client.setBackground(bg)} onClose={() => setBgOpen(false)} />}
    </div>
  );
}

/** Joins: asks for camera and microphone, then connects. */
function useJoin() {
  const [client, setClient] = useState<MeetClient | null>(null);
  const [state, setState] = useState<'lobby' | 'joining' | 'in' | 'left' | 'ended' | 'lost' | 'removed' | 'denied'>('lobby');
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
        closed: (why) => setState((s) => (s === 'ended' ? s : why === 'left' || why === 'removed' || why === 'denied' ? why : 'lost')),
        // the room screen sets these (Room → client.ui)
        react: (from, emoji) => (c as any).ui?.react(from, emoji),
        control: (action, by) => (c as any).ui?.control(action, by),
        knock: (name) => (c as any).ui?.knock(name),
        joined: (name) => (c as any).ui?.joined(name),
        recording: (rec) => (c as any).ui?.recording?.(rec),
        waiting: bump,
      },
      start,
    );
    // the background picked last time goes on before anyone sees the picture; if it cannot, the camera starts off
    const bg = savedBackground();
    if (bg.kind !== 'none' && c.hasCam) {
      const ok = await Promise.race([c.setBackground(bg), new Promise<boolean>((r) => setTimeout(() => r(false), 15_000))]);
      if (!ok) {
        c.setCam(false, true);
        c.bgFailed = true;
      }
    }
    c.rejoin = async () => (await ticket()).path;
    c.connect(path);
    setClient(c);
    setState('in');
    return media;
  };
  return { client, state, setState, join };
}

function Lobby({ title, sub, people, children, onJoin, busy, start, setStart, team, recording }: { title: string; sub?: string; people?: string; children?: React.ReactNode; onJoin: () => void; busy: boolean; start: { mic: boolean; cam: boolean }; setStart: (s: { mic: boolean; cam: boolean }) => void; team: boolean; recording?: boolean }) {
  const t = useT('meet');
  const [bg, setBg] = useState<Background>(savedBackground);
  const [bgOpen, setBgOpen] = useState(false);
  const bgName = bg.kind === 'blur' ? (bg.strength === 'strong' ? t('Stark unscharf') : t('Leicht unscharf')) : bg.kind === 'image' ? t('Bild') : t('Keiner');
  return (
    <div className="meet-lobby card">
      <Video size={28} className="meet-lobby-icon" />
      <h2>{title}</h2>
      {sub && <p className="muted">{sub}</p>}
      {people && <p className="small">{people}</p>}
      {recording && (
        <p className="meet-rec-note" role="status">
          <Circle size={10} fill="currentColor" /> {t('Diese Besprechung wird aufgenommen (Bild, Ton und Transkript). Wenn du beitrittst, bist du in der Aufnahme.')}
        </p>
      )}
      {children}
      <div className="meet-lobby-toggles">
        <label>
          <input type="checkbox" checked={start.mic} onChange={(e) => setStart({ ...start, mic: e.target.checked })} /> {t('Mit Mikrofon')}
        </label>
        <label>
          <input type="checkbox" checked={start.cam} onChange={(e) => setStart({ ...start, cam: e.target.checked })} /> {t('Mit Kamera')}
        </label>
      </div>
      {backgroundsSupported() && (
        <button type="button" className="btn ghost small meet-lobby-bg" onClick={() => setBgOpen(true)}>
          <Sparkles size={14} /> {t('Hintergrund: {name}', { name: bgName })}
        </button>
      )}
      {bgOpen && <BackgroundPicker current={bg} team={team} onPick={async (b) => (setBg(b), true)} onClose={() => setBgOpen(false)} />}
      <button className="btn" onClick={onJoin} disabled={busy}>
        {busy ? <Spinner /> : <Video size={16} />} {t('Beitreten')}
      </button>
      <p className="muted small">{t('Der Browser fragt nach Kamera und Mikrofon. Ohne sie kannst du trotzdem zusehen und schreiben.')}</p>
    </div>
  );
}

/** Team members on the join screen: the picture and name the others will see, with a way to change both. */
function JoinAs() {
  const t = useT('meet');
  const s = useSession();
  const [edit, setEdit] = useState(false);
  return (
    <div className="meet-joinas">
      <span className="meet-person-av">{s.user.avatar_url ? <img src={s.user.avatar_url} alt="" /> : (s.user.name || '?').slice(0, 1).toUpperCase()}</span>
      <span className="meet-joinas-text">
        <span>{t('Du trittst bei als {name}', { name: s.user.name })}</span>
        {s.user.company ? <span className="muted small">{s.user.company}</span> : null}
      </span>
      <button type="button" className="btn ghost small meet-joinas-edit" onClick={() => setEdit(true)}>
        {t('Name, Bild und Firma ändern')}
      </button>
      {edit && (
        <Modal title={t('Dein Profil')} onClose={() => setEdit(false)}>
          <ProfileCard />
        </Modal>
      )}
    </div>
  );
}

function Gone({ text, children }: { text: string; children?: React.ReactNode }) {
  return (
    <div className="meet-lobby card">
      <h2>{text}</h2>
      {children}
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
                  if ((await confirmDialog(t('Die Besprechung für alle beenden?')))) await act(() => api.post(`/api/team-chat/meetings/${id}/end`, {}));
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
  if (state === 'removed') return <Gone text={t('Du wurdest aus der Besprechung entfernt.')}>{header}</Gone>;
  if (state === 'ended' || info.ended_at) return <AfterMeeting id={id} title={info.title} ended back={header} />;
  if (state === 'left' || state === 'lost')
    return (
      <AfterMeeting id={id} title={state === 'left' ? t('Du hast die Besprechung verlassen.') : t('Die Verbindung ist abgebrochen.')} back={header}>
        <button className="btn" onClick={() => (setState('lobby'), void load())}>
          {t('Wieder beitreten')}
        </button>
      </AfterMeeting>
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
        team
        recording={info.recording}
        onJoin={() => void join(() => api.post(`/api/team-chat/meetings/${id}/ticket`, {}), start).catch((e) => toast((e as Error).message))}
      >
        <JoinAs />
      </Lobby>
    </>
  );
}

type AfterRec = { id: string; status: string; mine: boolean };
/**
 * The screen after a meeting (docs/team-chat.md#after-the-meeting). Whoever recorded it goes straight to the recording page,
 * where the transcript and summary are being written (it replaces this address, so Back does not bounce). Everyone else
 * gets a thank-you and, when it was recorded, where the notes will be. Left or cut off: the same card with "Join again".
 */
function AfterMeeting({ id, title, ended, back, children }: { id: string; title: string; ended?: boolean; back: ReactNode; children?: ReactNode }) {
  const t = useT('meet');
  const [recs, setRecs] = useState<AfterRec[] | null>(null);
  useEffect(() => {
    let gone = false;
    api.get<{ recordings: AfterRec[] }>(`/api/team-chat/meetings/${id}/recordings`).then(
      (r) => {
        if (gone) return;
        const mine = ended ? r.recordings.find((x) => x.mine) : undefined;
        if (mine) {
          history.replaceState(null, '', `${BASE}/team-chat/recording/${mine.id}?from=meeting`);
          window.dispatchEvent(new Event('pghl:nav'));
          return;
        }
        setRecs(r.recordings);
      },
      () => !gone && setRecs([]),
    );
    return () => {
      gone = true;
    };
  }, [id, ended]);
  if (!recs) return <Spinner />;
  const rec = recs.find((x) => x.mine) ?? recs[0];
  return (
    <div className="meet-lobby card meet-after">
      {ended ? (
        <>
          <h2>{t('Danke fürs Mitmachen!')}</h2>
          <p className="muted">{t('„{title}“ ist beendet.', { title })}</p>
        </>
      ) : (
        <h2>{title}</h2>
      )}
      {rec && <p>{t('Die Besprechung wurde aufgenommen. Video, Transkript und Zusammenfassung erscheinen in ein paar Minuten unter „Aufnahmen“ und im Chat.')}</p>}
      <div className="actions" style={{ justifyContent: 'center' }}>
        {children}
        {rec && (
          <button className={children ? 'btn secondary' : 'btn'} onClick={() => navigate(`team-chat/recording/${rec.id}?from=meeting`)}>
            <Video size={14} /> {t('Zur Aufnahme')}
          </button>
        )}
        {back}
      </div>
    </div>
  );
}

/** For guests without a login: /app/join/:token */
export function GuestMeeting({ token }: { token: string }) {
  const t = useT('meet');
  const [info, setInfo] = useState<GuestInfo | null>(null);
  const [err, setErr] = useState('');
  const [name, setName] = useState(() => localStorage.getItem('pghl.meet.name') ?? '');
  const [company, setCompany] = useState(() => localStorage.getItem('pghl.meet.company') ?? '');
  // their own picture and company logo (optional) – kept on this device for the next meeting
  const [photo, setPhoto] = useState(() => localStorage.getItem('pghl.meet.avatar') ?? '');
  const [logo, setLogo] = useState(() => localStorage.getItem('pghl.meet.logo') ?? '');
  const [start, setStart] = useState({ mic: true, cam: true });
  const { client, state, setState, join } = useJoin();
  useEffect(() => {
    api.get<GuestInfo>(`/api/public/meet/${encodeURIComponent(token)}`).then(setInfo, (e) => setErr((e as Error).message));
  }, [token]);
  let body: React.ReactNode;
  if (err) body = <div className="meet-lobby card">{err}</div>;
  else if (!info) body = <Spinner />;
  else if (state === 'removed' || state === 'denied') body = <Gone text={state === 'removed' ? t('Du wurdest aus der Besprechung entfernt.') : t('Du wurdest nicht hereingelassen.')} />;
  else if (state === 'in' && client && client.inLobby)
    body = (
      <div className="meet-lobby card">
        <Spinner />
        <h2>{info.title}</h2>
        <p className="muted">{t('Bitte warte kurz – der Gastgeber lässt dich gleich herein.')}</p>
        <button className="btn secondary" onClick={() => client.leave()}>
          {t('Verlassen')}
        </button>
      </div>
    );
  else if (state === 'in' && client) body = <Room client={client} title={info.title} onLeave={() => client.leave()} />;
  else if (info.ended || state === 'ended')
    body = (
      <div className="meet-lobby card meet-after">
        <h2>{t('Danke fürs Mitmachen!')}</h2>
        <p className="muted">{t('„{title}“ ist beendet. Du kannst dieses Fenster jetzt schließen.', { title: info.title })}</p>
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
        team={false}
        recording={info.recording}
        onJoin={() => {
          if (!name.trim()) return toast(t('Bitte gib deinen Namen ein.'));
          localStorage.setItem('pghl.meet.name', name.trim());
          localStorage.setItem('pghl.meet.company', company.trim());
          const keep = (k: string, v: string) => {
            try {
              if (v) localStorage.setItem(k, v);
              else localStorage.removeItem(k);
            } catch {
              /* storage full – it only means asking again next time */
            }
          };
          keep('pghl.meet.avatar', photo);
          keep('pghl.meet.logo', logo);
          void join(() => api.post(`/api/public/meet/${encodeURIComponent(token)}/ticket`, { name: name.trim(), company: company.trim(), avatar: photo || undefined, logo: logo || undefined }), start).catch((e) => toast((e as Error).message));
        }}
      >
        <label className="field meet-guest-name">
          <span>{t('Dein Name')}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus autoComplete="name" />
        </label>
        <label className="field meet-guest-name">
          <span>{t('Firma (freiwillig)')}</span>
          <input value={company} onChange={(e) => setCompany(e.target.value)} maxLength={60} autoComplete="organization" />
        </label>
        <GuestPictures token={token} name={name} photo={photo} setPhoto={setPhoto} logo={logo} setLogo={setLogo} />
      </Lobby>
    );
  return <div className="meet-guest">{body}</div>;
}

/**
 * The guest's own picture and company logo on the join screen (both optional): a photo shows on their tile while their camera
 * is off, the logo on their name bar. The logo can come from their company's website. Made small here, kept only while they
 * are in the meeting (server: /api/public/meet/:token/ticket).
 */
function GuestPictures({ token, name, photo, setPhoto, logo, setLogo }: { token: string; name: string; photo: string; setPhoto: (v: string) => void; logo: string; setLogo: (v: string) => void }) {
  const t = useT('meet');
  const [site, setSite] = useState('');
  const [busy, setBusy] = useState(false);
  const photoFile = useRef<HTMLInputElement>(null);
  const logoFile = useRef<HTMLInputElement>(null);
  const initials = (name.trim() || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  const pickPhoto = async (f: File | undefined) => {
    if (photoFile.current) photoFile.current.value = '';
    if (!f) return;
    const data = await squareJpeg(f, 256, 0.85).catch(() => null);
    if (!data) return toastError(t('Dieses Bild kann der Browser nicht öffnen – bitte als JPG oder PNG speichern.'));
    setPhoto(data);
  };
  const pickLogo = async (src: Blob | string | undefined) => {
    if (logoFile.current) logoFile.current.value = '';
    if (!src) return false;
    const data = await logoPng(src, 480, 160, 380_000).catch(() => null);
    if (!data) {
      toastError(t('Dieses Bild kann der Browser nicht öffnen – bitte als JPG oder PNG speichern.'));
      return false;
    }
    setLogo(data);
    return true;
  };
  const fromSite = async () => {
    if (!looksLikeSite(site)) return toastError(t('Bitte gib eine Web-Adresse ein, z. B. muster-gmbh.de'));
    setBusy(true);
    try {
      const found = await api.post<{ data: string }>(`/api/public/meet/${encodeURIComponent(token)}/logo-from-site`, { url: site.trim() }).catch((e) => (toastError((e as Error).message), null));
      if (found && (await pickLogo(found.data))) toast(t('Logo gefunden – so steht es in deiner Namensleiste.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="meet-guest-pics">
      <div className="meet-guest-pic-row">
        <button type="button" className="meet-guest-photo" onClick={() => photoFile.current?.click()} aria-label={t('Dein Bild wählen')}>
          {photo ? <img src={photo} alt="" /> : <span>{initials}</span>}
        </button>
        <div className="meet-guest-pic-text">
          <b>{t('Dein Bild (freiwillig)')}</b>
          <small className="muted">{t('Zu sehen, solange deine Kamera aus ist.')}</small>
          <span className="meet-guest-pic-btns">
            <button type="button" className="btn small secondary" onClick={() => photoFile.current?.click()}>
              {photo ? t('Anderes Bild …') : t('Bild hochladen …')}
            </button>
            {photo && (
              <button type="button" className="btn small ghost" onClick={() => setPhoto('')}>
                {t('Entfernen')}
              </button>
            )}
          </span>
        </div>
        <input ref={photoFile} type="file" accept="image/*" hidden onChange={(e) => void pickPhoto(e.target.files?.[0])} />
      </div>
      <div className="meet-guest-pic-row">
        <button type="button" className="meet-guest-logo" onClick={() => logoFile.current?.click()} aria-label={t('Firmenlogo wählen')}>
          {logo ? <img src={logo} alt="" /> : <span>{t('Logo')}</span>}
        </button>
        <div className="meet-guest-pic-text">
          <b>{t('Firmenlogo (freiwillig)')}</b>
          <small className="muted">{t('Steht vorn in deiner Namensleiste.')}</small>
          <form
            className="meet-guest-site"
            onSubmit={(e) => {
              e.preventDefault();
              void fromSite();
            }}
          >
            <input value={site} onChange={(e) => setSite(e.target.value)} placeholder={t('Website, z. B. muster-gmbh.de')} inputMode="url" autoComplete="url" maxLength={300} aria-label={t('Website deiner Firma')} />
            <button type="submit" className="btn small" disabled={busy || !site.trim()}>
              {busy ? t('Sucht …') : t('Logo holen')}
            </button>
          </form>
          <span className="meet-guest-pic-btns">
            <button type="button" className="btn small secondary" onClick={() => logoFile.current?.click()}>
              {t('Logo hochladen …')}
            </button>
            {logo && (
              <button type="button" className="btn small ghost" onClick={() => setLogo('')}>
                {t('Entfernen')}
              </button>
            )}
          </span>
        </div>
        <input ref={logoFile} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" hidden onChange={(e) => void pickLogo(e.target.files?.[0])} />
      </div>
    </div>
  );
}
