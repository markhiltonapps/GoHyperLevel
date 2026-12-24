import { useEffect, useRef, useState } from 'react';
import { Ban, Check, Film, Sparkles, Trash2, Upload } from 'lucide-react';
import { api } from '../api';
import { Modal, Spinner, confirmDialog, toast } from '../ui';
import { useT } from '../i18n';
import { OWN_MAX, backgroundsSupported, ownBackgrounds, processedTrack, saveBackground, saveOwnBackgrounds, type Background, type OwnBackground } from './client';
import { PRESETS, presetBackground, presetUrl, shrinkImage } from './presets';

type TeamBg = { id: string; name: string; url: string; by: string; mine: boolean; can_delete: boolean; motion?: 'video' | 'gif' | null };

/** Moving backgrounds: a short video loop (MP4, WebM, MOV) or an animated GIF – kept as they are, up to 15 MB. */
const MOTION_BYTES = 15 * 1024 * 1024;
const motionOf = (f: File): 'video' | 'gif' | null => (/^video\/(mp4|webm|quicktime)$/.test(f.type) || /\.(mp4|m4v|mov|webm)$/i.test(f.name) ? 'video' : f.type === 'image/gif' || /\.gif$/i.test(f.name) ? 'gif' : null);
const dataUrl = (f: File, type: string) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^;]*;/, `data:${type};`));
    r.onerror = () => fail(new Error('read'));
    r.readAsDataURL(f);
  });

const same = (a: Background, b: Background) =>
  a.kind === b.kind && (a.kind !== 'blur' || a.strength === (b as typeof a).strength) && (a.kind !== 'image' || a.id === (b as typeof a).id);

/** The camera with the chosen background, before joining (in the room the real picture is shown). */
function useLobbyPreview(on: boolean, bg: Background) {
  const [cam, setCam] = useState<MediaStreamTrack | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const proc = useRef<Awaited<ReturnType<typeof processedTrack>> | null>(null);
  useEffect(() => {
    if (!on) return;
    let gone = false;
    let track: MediaStreamTrack | null = null;
    const md = navigator.mediaDevices;
    if (!md?.getUserMedia) {
      setFailed(true);
      return;
    }
    void md.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, aspectRatio: { ideal: 4 / 3 }, facingMode: 'user' } }).then(
      (s) => {
        track = s.getVideoTracks()[0] ?? null;
        if (gone) track?.stop();
        else setCam(track);
      },
      () => setFailed(true),
    );
    return () => {
      gone = true;
      proc.current?.stop();
      proc.current = null;
      track?.stop();
    };
  }, [on]);
  useEffect(() => {
    if (!cam) return;
    let gone = false;
    void (async () => {
      if (bg.kind === 'none') {
        proc.current?.stop();
        proc.current = null;
        setStream(new MediaStream([cam]));
        return;
      }
      setLoading(true);
      try {
        if (!proc.current) {
          const made = await processedTrack(cam, bg);
          if (gone) return made.stop();
          proc.current = made;
        } else {
          await proc.current.setBackground(bg.kind === 'image' && bg.id.startsWith('preset:') ? { ...bg, ...presetBackground(bg.id) } : bg);
        }
        if (!gone) setStream(new MediaStream([proc.current.track]));
      } catch {
        setFailed(true);
      } finally {
        if (!gone) setLoading(false);
      }
    })();
    return () => {
      gone = true;
    };
  }, [bg, cam]);
  return { stream, failed, loading };
}

/**
 * Blur or replace what is behind you: none, light or strong blur, the built-in pictures, the team's own pictures (team
 * members) and pictures kept on this device. `preview` is the room's own picture; without it (before joining) the dialog
 * opens the camera itself. The choice is remembered on this device for the next meeting.
 */
export function BackgroundPicker({ current, preview, busy, team, onPick, onClose }: { current: Background; preview?: MediaStream; busy?: boolean; team: boolean; onPick: (bg: Background) => Promise<boolean>; onClose: () => void }) {
  const t = useT('meet');
  const [chosen, setChosen] = useState<Background>(current);
  const [working, setWorking] = useState(false);
  const [teamBgs, setTeamBgs] = useState<TeamBg[] | null>(team ? null : []);
  const [own, setOwn] = useState<OwnBackground[]>(ownBackgrounds);
  const [share, setShare] = useState(team);
  const [uploading, setUploading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const lobby = useLobbyPreview(!preview, chosen);
  const stream = preview ?? lobby.stream;
  const [thumbs] = useState<Record<string, string>>(() => Object.fromEntries(PRESETS.map((p) => [p.id, presetUrl(p, 160, 120)])));
  const names: Record<string, string> = {
    'home-office': t('Arbeitszimmer'),
    'living-room': t('Wohnzimmer'),
    library: t('Bibliothek'),
    'open-office': t('Großraumbüro'),
    boardroom: t('Konferenzraum'),
    cafe: t('Café'),
    'city-dusk': t('Stadt am Abend'),
    beach: t('Strandveranda'),
    'fireplace-live': t('Kaminfeuer'),
    'rain-live': t('Regen am Fenster'),
    'beach-live': t('Meeresrauschen'),
    'city-live': t('Stadtlichter'),
    soft: t('Sanftes Licht'),
    ocean: t('Ozean'),
    lights: t('Abendlichter'),
    study: t('Bücherregal'),
    slate: t('Schiefer'),
  };

  useEffect(() => {
    if (team) void api.get<{ items: TeamBg[] }>('/api/team-chat/backgrounds').then((r) => setTeamBgs(r.items), () => setTeamBgs([]));
  }, [team]);
  useEffect(() => {
    const v = video.current;
    if (v && v.srcObject !== stream) v.srcObject = stream;
  }, [stream]);

  const pick = async (bg: Background) => {
    setChosen(bg);
    setWorking(true);
    const ok = await onPick(bg);
    setWorking(false);
    if (ok) saveBackground(bg);
    else {
      setChosen(current);
      toast(t('Der Hintergrund lässt sich in diesem Browser nicht einschalten.'));
    }
  };

  const upload = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    const motion = motionOf(f);
    if (!motion && !/^image\//.test(f.type)) return toast(t('Bitte ein Bild, ein animiertes GIF oder ein kurzes Video (MP4) wählen.'));
    if (motion && f.size > MOTION_BYTES) return toast(t('Video oder GIF größer als 15 MB – bitte kürzer oder kleiner speichern.'));
    setUploading(true);
    try {
      const name = f.name.replace(/\.[^.]+$/, '').slice(0, 80) || t('Hintergrund');
      if (motion) {
        // moving backgrounds stay as they are: saved for the team, or kept for this meeting only (too big for this device's storage)
        if (team && share) {
          const type = motion === 'gif' ? 'image/gif' : /webm$/i.test(f.type) || /\.webm$/i.test(f.name) ? 'video/webm' : 'video/mp4';
          const b = await api.post<TeamBg>('/api/team-chat/backgrounds', { name, data: await dataUrl(f, type) });
          setTeamBgs((l) => [b, ...(l ?? [])]);
          await pick({ kind: 'image', id: `team:${b.id}`, url: b.url, motion: b.motion ?? motion });
        } else {
          const o = { id: `own:${Date.now().toString(36)}`, name, url: URL.createObjectURL(f), motion };
          setOwn([o, ...own]);
          toast(team ? t('Gilt nur für diese Besprechung. Zum Behalten „Für das ganze Team speichern“ ankreuzen.') : t('Gilt nur für diese Besprechung.'));
          await pick({ kind: 'image', id: o.id, url: o.url, motion });
        }
        return;
      }
      const data = await shrinkImage(f);
      if (team && share) {
        const b = await api.post<TeamBg>('/api/team-chat/backgrounds', { name, data });
        setTeamBgs((l) => [b, ...(l ?? [])]);
        await pick({ kind: 'image', id: `team:${b.id}`, url: b.url });
      } else {
        if (own.length >= OWN_MAX) return toast(t('Höchstens {n} eigene Bilder auf diesem Gerät – lösche zuerst eins.', { n: OWN_MAX }));
        const o = { id: `own:${Date.now().toString(36)}`, name, url: data };
        const next = [o, ...own];
        if (!saveOwnBackgrounds(next.filter((x) => !x.url.startsWith('blob:')))) return toast(t('Auf diesem Gerät ist kein Platz mehr für das Bild.'));
        setOwn(next);
        await pick({ kind: 'image', id: o.id, url: o.url });
      }
    } catch (e) {
      toast((e as Error).message || t('Das Bild ließ sich nicht öffnen.'));
    } finally {
      setUploading(false);
      if (input.current) input.current.value = '';
    }
  };

  const removeOwn = (o: OwnBackground) => {
    const next = own.filter((x) => x.id !== o.id);
    saveOwnBackgrounds(next.filter((x) => !x.url.startsWith('blob:')));
    if (o.url.startsWith('blob:')) URL.revokeObjectURL(o.url);
    setOwn(next);
    if (chosen.kind === 'image' && chosen.id === o.id) void pick({ kind: 'none' });
  };
  const removeTeam = async (b: TeamBg) => {
    if (!(await confirmDialog(t('„{name}“ für das ganze Team löschen?', { name: b.name })))) return;
    try {
      await api.del(`/api/team-chat/backgrounds/${b.id}`);
      setTeamBgs((l) => (l ?? []).filter((x) => x.id !== b.id));
      if (chosen.kind === 'image' && chosen.id === `team:${b.id}`) void pick({ kind: 'none' });
    } catch (e) {
      toast((e as Error).message);
    }
  };

  /** `full` is the name with "(bewegt)" for tooltips and screen readers; the tile itself shows the short name and the badge. */
  const choice = (key: string, bg: Background, label: string, inner: React.ReactNode, onDelete?: () => void, full = label) => {
    const on = same(chosen, bg);
    return (
      <div key={key} className={`meet-bg-choice${on ? ' on' : ''}`}>
        <button type="button" onClick={() => void pick(bg)} title={full} aria-label={full} aria-pressed={on} disabled={working}>
          {inner}
          {on && (
            <i className="meet-bg-check">
              <Check size={14} />
            </i>
          )}
        </button>
        <span className="meet-bg-name">{label}</span>
        {onDelete && (
          <button type="button" className="meet-bg-del" onClick={onDelete} title={t('Löschen')} aria-label={`${t('Löschen')}: ${label}`}>
            <Trash2 size={13} />
          </button>
        )}
      </div>
    );
  };
  // moving backgrounds carry a visible "Bewegt" label (and say so to screen readers), so nobody picks one by surprise
  const moving = (
    <span className="meet-bg-motion">
      <Film size={11} aria-hidden="true" /> {t('Bewegt')}
    </span>
  );
  const pic = (src: string, motion?: 'video' | 'gif' | null, poster?: string) =>
    motion === 'video' ? (
      <>
        <video src={src} poster={poster} muted loop autoPlay playsInline preload="metadata" />
        {moving}
      </>
    ) : (
      <>
        <img src={src} alt="" loading="lazy" />
        {motion === 'gif' && moving}
      </>
    );
  const icon = (i: React.ReactNode) => <span className="meet-bg-icon">{i}</span>;

  if (!backgroundsSupported())
    return (
      <Modal title={t('Hintergrund')} onClose={onClose}>
        <p>{t('Dieser Browser kann keinen Hintergrund einsetzen. Nimm einen aktuellen Chrome, Edge, Firefox oder Safari.')}</p>
      </Modal>
    );

  return (
    <Modal title={t('Hintergrund')} onClose={onClose} wide className="meet-bg-modal">
      <div className="meet-bg">
        <div className="meet-bg-preview">
          <video ref={video} autoPlay playsInline muted className={chosen.kind === 'image' ? undefined : 'mirror'} />
          {(!stream || working || busy || lobby.loading) && !lobby.failed && (
            <div className="meet-bg-wait">
              <Spinner />
            </div>
          )}
          {!preview && lobby.failed && <div className="meet-bg-wait">{t('Keine Kamera – die Auswahl gilt, sobald eine da ist.')}</div>}
        </div>
        <div className="meet-bg-lists">
          <h4>{t('Weichzeichnen')}</h4>
          <div className="meet-bg-grid">
            {choice('none', { kind: 'none' }, t('Kein Hintergrund'), icon(<Ban size={22} />))}
            {choice('light', { kind: 'blur', strength: 'light' }, t('Leicht unscharf'), icon(<Sparkles size={18} />))}
            {choice('strong', { kind: 'blur', strength: 'strong' }, t('Stark unscharf'), icon(<Sparkles size={24} />))}
          </div>
          <h4>{t('Fotos')}</h4>
          <div className="meet-bg-grid">
            {PRESETS.filter((p) => p.file && !p.motion).map((p) => choice(p.id, { kind: 'image', id: `preset:${p.id}`, url: '' }, names[p.id] ?? p.id, pic(thumbs[p.id])))}
          </div>
          <h4>{t('Mit Bewegung')}</h4>
          <p className="muted small">{t('Diese Hintergründe bewegen sich leicht hinter dir (Feuer, Regen, Wellen, Lichter).')}</p>
          <div className="meet-bg-grid">
            {PRESETS.filter((p) => p.motion).map((p) => choice(p.id, { kind: 'image', id: `preset:${p.id}`, url: '', motion: 'video' }, names[p.id] ?? p.id, pic(presetUrl(p), 'video', thumbs[p.id]), undefined, `${names[p.id] ?? p.id} (${t('bewegt')})`))}
          </div>
          <h4>{t('Einfach')}</h4>
          <div className="meet-bg-grid">
            {PRESETS.filter((p) => !p.file).map((p) => choice(p.id, { kind: 'image', id: `preset:${p.id}`, url: '' }, names[p.id] ?? p.id, pic(thumbs[p.id])))}
          </div>
          {own.length > 0 && (
            <>
              <h4>{t('Eigene')}</h4>
              <div className="meet-bg-grid">
                {own.map((o) => choice(o.id, { kind: 'image', id: o.id, url: o.url, motion: o.motion }, o.name, pic(o.url, o.motion), () => removeOwn(o), o.motion ? `${o.name} (${t('bewegt')})` : o.name))}
              </div>
            </>
          )}
          {team && (
            <>
              <h4>{t('Bilder des Teams')}</h4>
              {teamBgs === null ? (
                <Spinner />
              ) : teamBgs.length ? (
                <div className="meet-bg-grid">
                  {teamBgs.map((b) => choice(b.id, { kind: 'image', id: `team:${b.id}`, url: b.url, motion: b.motion }, b.name, pic(b.url, b.motion), b.can_delete ? () => void removeTeam(b) : undefined, b.motion ? `${b.name} (${t('bewegt')})` : b.name))}
                </div>
              ) : (
                <p className="muted small">{t('Noch keine – lade ein Bild hoch (z. B. mit eurem Logo), dann kann es das ganze Team nehmen.')}</p>
              )}
            </>
          )}
          <div className="meet-bg-upload">
            <input ref={input} type="file" accept="image/*,video/mp4,video/webm,video/quicktime,.mp4,.m4v,.mov,.webm" hidden onChange={(e) => void upload(e.target.files)} />
            <button type="button" className="btn secondary small" onClick={() => input.current?.click()} disabled={uploading}>
              {uploading ? <Spinner /> : <Upload size={14} />} {t('Eigenes Bild oder Video hochladen')}
            </button>
            {team && (
              <label className="small">
                <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /> {t('Für das ganze Team speichern')}
              </label>
            )}
          </div>
          <p className="muted small">{t('Auch mit Bewegung: ein animiertes GIF oder ein kurzes Video (MP4, bis 15 MB) läuft in Schleife hinter dir.')}</p>
          <p className="muted small">{t('Alles passiert auf deinem Gerät: Die anderen sehen nur das fertige Bild, nie deinen echten Raum. Am besten mit Licht von vorn.')}</p>
        </div>
      </div>
    </Modal>
  );
}
