/**
 * The browser side of a meeting room (server: modules/teamchat-meet.ts). Every participant has a direct WebRTC connection to every
 * other one; the server's WebSocket only carries the connection offers, the side chat and who has the microphone or camera on.
 *
 * Each connection has exactly one audio and one video line from the start, so muting, switching the camera off and sharing the
 * screen only swap or pause tracks – nothing has to be renegotiated. Whoever joins makes the offers to the people already there.
 */

import { ScreenCam } from './screen-cam';

export type PeerState = { id: string; name: string; guest: boolean; host?: boolean; mic: boolean; cam: boolean; screen: boolean; hand?: number; /** profile picture (team members who set one), through the meeting */ avatar?: string | null; /** company name and logo on the name bar */ company?: string | null; logo?: string | null };
export type PeerView = PeerState & { stream: MediaStream; status: RTCPeerConnectionState | 'new' };
export type ChatFile = { name: string; mime: string; size: number; image: boolean; url: string };
export type ChatLine = { from: string; name: string; text: string; at: string; file?: ChatFile };
export type Waiting = { id: string; name: string; since: string };
/** What a host can do to someone else (mute and camera off only switch things off; "ask-unmute" only asks). */
export type ControlAction = 'mute' | 'cam-off' | 'ask-unmute' | 'lower-hand' | 'remove' | 'mute-all';
export const REACTIONS = ['👍', '👏', '😂', '❤️', '🎉', '😮', '🙌', '🤔'];
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
/** Videos and sound shared in the meeting: up to 100 MB, sent as raw bytes, played in the chat. */
export const MAX_MEDIA_BYTES = 100 * 1024 * 1024;
export const isMediaFile = (f: { type: string }) => /^(video\/(mp4|quicktime|webm)|audio\/(mpeg|mp4|x-m4a|wav|x-wav|wave|ogg|webm))$/.test(f.type);

type Conn = { state: PeerState; pc: RTCPeerConnection | null; stream: MediaStream; video: RTCRtpSender | null; audio: RTCRtpSender | null; queued: RTCIceCandidateInit[]; status: PeerView['status'] };

export type MeetEvents = {
  change: () => void;
  chat: (l: ChatLine) => void;
  ended: () => void;
  closed: (reason: 'left' | 'lost' | 'refused' | 'removed' | 'denied') => void;
  /** someone's reaction (float it over their tile) */
  react?: (from: string, emoji: string) => void;
  /** a host muted you, switched your camera off, asks you to unmute, lowered your hand */
  control?: (action: ControlAction, by: string) => void;
  /** a guest knocks (hosts only) */
  knock?: (name: string) => void;
  /** you wait in the lobby until a host lets you in */
  waiting?: () => void;
  /** someone came in (the join sound) */
  joined?: (name: string) => void;
  /** a recording started or stopped (everyone is told) */
  recording?: (rec: RecState | null) => void;
};

export const canShareScreen = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function';

const AUDIO: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true };
/**
 * Video quality (⋯ → Camera, microphone and speaker): the camera's size and the most a picture may use on the line.
 * "auto" is what meetings always did – 960×720, and the browser adapts to the connection by itself.
 */
export type VideoQuality = 'saver' | 'standard' | 'auto' | 'hd' | 'fullhd';
export const VIDEO_QUALITIES: VideoQuality[] = ['saver', 'standard', 'auto', 'hd', 'fullhd'];
const QUALITY: Record<VideoQuality, { w: number; h: number; fps: number; bitrate?: number }> = {
  saver: { w: 480, h: 360, fps: 15, bitrate: 300_000 },
  standard: { w: 640, h: 480, fps: 24, bitrate: 800_000 },
  auto: { w: 960, h: 720, fps: 30 },
  hd: { w: 1280, h: 960, fps: 30, bitrate: 2_500_000 },
  fullhd: { w: 1440, h: 1080, fps: 30, bitrate: 4_500_000 },
};
const QUALITY_KEY = 'pghl.meet.quality';
export function savedQuality(): VideoQuality {
  try {
    const q = localStorage.getItem(QUALITY_KEY) as VideoQuality | null;
    return q && q in QUALITY ? q : 'auto';
  } catch {
    return 'auto';
  }
}
const videoFor = (q: VideoQuality): MediaTrackConstraints => {
  const v = QUALITY[q];
  return { width: { ideal: v.w }, height: { ideal: v.h }, aspectRatio: { ideal: 4 / 3 }, frameRate: { ideal: v.fps }, facingMode: 'user' };
};

/** The cameras, microphones and speakers the browser lets us choose from (names only after camera/mic were allowed). */
export async function listDevices(): Promise<{ cams: MediaDeviceInfo[]; mics: MediaDeviceInfo[]; speakers: MediaDeviceInfo[] }> {
  const all = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])) ?? [];
  return { cams: all.filter((d) => d.kind === 'videoinput'), mics: all.filter((d) => d.kind === 'audioinput'), speakers: all.filter((d) => d.kind === 'audiooutput') };
}
/** Whether the browser can send sound to a chosen speaker (Chrome, Edge; not Safari/Firefox on every system). */
export const canPickSpeaker = () => typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

// --- backgrounds (web/src/meet/background.ts, loaded only when one is chosen) -----------------------------------------
/** `motion`: a moving background – a short video loop or an animated GIF (background.ts plays it behind you). */
export type Background = { kind: 'none' } | { kind: 'blur'; strength: 'light' | 'strong' } | { kind: 'image'; id: string; url: string; motion?: 'video' | 'gif' | null };
type Processor = import('./background').BackgroundProcessor;
const BG_KEY = 'pghl.meet.bg';
const BGS_KEY = 'pghl.meet.bgs';
/** Can this browser put a background behind you? (Canvas video and WebAssembly – every current browser.) */
export const backgroundsSupported = () =>
  typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype && typeof WebAssembly === 'object';
/** The background picked last time on this device (it is used again in the next meeting). */
export function savedBackground(): Background {
  try {
    const b = JSON.parse(localStorage.getItem(BG_KEY) || 'null');
    if (b?.kind === 'blur' && (b.strength === 'light' || b.strength === 'strong')) return b;
    // a video kept only for one meeting (blob:) is gone after a reload
    if (b?.kind === 'image' && typeof b.id === 'string' && typeof b.url === 'string' && !b.url.startsWith('blob:')) return b;
  } catch {
    /* none */
  }
  return { kind: 'none' };
}
export function saveBackground(b: Background) {
  try {
    localStorage.setItem(BG_KEY, JSON.stringify(b));
  } catch {
    /* storage full: it just is not remembered */
  }
}
/** Pictures uploaded on this device only (guests; team members can also keep one private). At most 6. */
export type OwnBackground = { id: string; name: string; url: string; motion?: 'video' | 'gif' | null };
export const OWN_MAX = 6;
export function ownBackgrounds(): OwnBackground[] {
  try {
    const l = JSON.parse(localStorage.getItem(BGS_KEY) || '[]');
    return Array.isArray(l) ? l.filter((x) => typeof x?.id === 'string' && typeof x?.url === 'string').slice(0, OWN_MAX) : [];
  } catch {
    return [];
  }
}
export function saveOwnBackgrounds(l: OwnBackground[]): boolean {
  try {
    localStorage.setItem(BGS_KEY, JSON.stringify(l.slice(0, OWN_MAX)));
    return true;
  } catch {
    return false;
  }
}
/** A built-in background is stored by name ("preset:beach") and its file (or drawing) looked up when used. */
async function resolveBackground(bg: Background): Promise<Background> {
  if (bg.kind !== 'image' || !bg.id.startsWith('preset:')) return bg;
  const { presetBackground } = await import('./presets');
  return { ...bg, ...presetBackground(bg.id) };
}
/** A camera picture with the background already replaced (the preview before joining). */
export async function processedTrack(raw: MediaStreamTrack, bg: Background): Promise<Processor> {
  const { BackgroundProcessor } = await import('./background');
  return BackgroundProcessor.create(raw, await resolveBackground(bg));
}

/** Camera and microphone; falls back to the microphone alone, then to nothing (watch and chat only). */
export async function getLocalMedia(): Promise<{ stream: MediaStream; mic: boolean; cam: boolean }> {
  const md = navigator.mediaDevices;
  if (!md?.getUserMedia) return { stream: new MediaStream(), mic: false, cam: false };
  try {
    const s = await md.getUserMedia({ audio: AUDIO, video: videoFor(savedQuality()) });
    return { stream: s, mic: s.getAudioTracks().length > 0, cam: s.getVideoTracks().length > 0 };
  } catch {
    try {
      const s = await md.getUserMedia({ audio: true });
      return { stream: s, mic: true, cam: false };
    } catch {
      return { stream: new MediaStream(), mic: false, cam: false };
    }
  }
}

/** A recording running in the room (modules/teamchat-meet-rec.ts): everyone sees who records since when. */
export type RecState = { by: string; since: string };

export class MeetClient {
  me: PeerState | null = null;
  title = '';
  chat: ChatLine[] = [];
  /** proves "I am in this room" for file uploads */
  key = '';
  room: { locked: boolean; lobby: boolean; rec: RecState | null } = { locked: false, lobby: false, rec: null };
  /** guests waiting in the lobby (hosts see them) */
  waiting: Waiting[] = [];
  /** chosen speaker (setSinkId), '' = the system's */
  speaker = '';
  /** true while a guest waits in the lobby */
  inLobby = false;
  private conns = new Map<string, Conn>();
  private ws: WebSocket | null = null;
  private ice: RTCIceServer[] = [];
  private screenTrack: MediaStreamTrack | null = null;
  /** the chosen video quality (kept on this device) */
  quality: VideoQuality = savedQuality();
  /** while sharing with the camera on: the screen with your camera in a bubble (screen-cam.ts) */
  private screenCam: ScreenCam | null = null;
  private done = false;
  /**
   * A fresh way in after the line to the server broke (phone asleep, Wi-Fi switch, a server restart): the room screen
   * sets it (a new ticket each time). Camera, microphone and background stay on while it reconnects.
   */
  rejoin?: () => Promise<string>;
  /** true while the line is being restored (the room shows "Reconnecting …") */
  reconnecting = false;
  private tries = 0;
  private beat: ReturnType<typeof setInterval> | null = null;
  /** the background behind you; while one is on, `local` carries the processed picture and rawCam the camera */
  bg: Background = { kind: 'none' };
  bgBusy = false;
  /** set when the saved background could not be switched on while joining (the room tells the person) */
  bgFailed = false;
  private proc: Processor | null = null;
  private rawCam: MediaStreamTrack | null = null;
  private bgChain: Promise<boolean> = Promise.resolve(true);
  mic: boolean;
  cam: boolean;
  readonly hasMic: boolean;
  readonly hasCam: boolean;

  constructor(
    public local: MediaStream,
    private readonly on: MeetEvents,
    start: { mic: boolean; cam: boolean },
  ) {
    this.hasMic = local.getAudioTracks().length > 0;
    this.hasCam = local.getVideoTracks().length > 0;
    this.mic = this.hasMic && start.mic;
    this.cam = this.hasCam && start.cam;
    for (const t of local.getAudioTracks()) t.enabled = this.mic;
    for (const t of local.getVideoTracks()) t.enabled = this.cam;
  }

  get sharing() {
    return !!this.screenTrack;
  }
  get peers(): PeerView[] {
    return [...this.conns.values()].map((c) => ({ ...c.state, stream: c.stream, status: c.status }));
  }

  connect(path: string) {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    let welcomed = false;
    // a heartbeat: pictures and sound go straight between the browsers, so in a quiet meeting nothing else would cross
    // this line, and the server (and proxies on the way) close lines that stay silent
    if (this.beat) clearInterval(this.beat);
    this.beat = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('{"type":"ping"}'), 25_000);
    ws.onmessage = (e) => {
      let m: any;
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (m.type === 'pong') return;
      if (m.type === 'welcome') {
        welcomed = true;
        this.reconnecting = false;
        this.tries = 0;
        this.inLobby = false;
        this.me = m.you;
        this.key = String(m.key ?? '');
        this.room = { locked: !!m.room?.locked, lobby: !!m.room?.lobby, rec: m.room?.rec ?? null };
        this.waiting = Array.isArray(m.waiting) ? m.waiting : [];
        this.title = m.title ?? '';
        this.ice = Array.isArray(m.ice) ? m.ice : [];
        this.chat = Array.isArray(m.chat) ? m.chat : [];
        this.sendState();
        for (const p of m.peers as PeerState[]) void this.offerTo(p);
      } else if (m.type === 'join') {
        this.conns.set(m.peer.id, this.blank(m.peer));
        this.on.joined?.(m.peer.name);
      } else if (m.type === 'leave') {
        this.drop(m.id);
      } else if (m.type === 'signal') {
        void this.onSignal(m.from, m.data);
      } else if (m.type === 'state') {
        const c = this.conns.get(m.id);
        if (c) c.state = { ...c.state, mic: !!m.mic, cam: !!m.cam, screen: !!m.screen, hand: m.hand ?? 0, host: !!m.host };
        else if (this.me && m.id === this.me.id) this.me = { ...this.me, hand: m.hand ?? 0 };
      } else if (m.type === 'react') {
        this.on.react?.(m.from, m.emoji);
      } else if (m.type === 'control') {
        if (m.action === 'mute') this.setMic(false, true);
        if (m.action === 'cam-off') this.setCam(false, true);
        if (m.action === 'lower-hand' && this.me) this.me = { ...this.me, hand: 0 };
        this.on.control?.(m.action, String(m.by ?? ''));
      } else if (m.type === 'room') {
        const was = this.room.rec;
        this.room = { locked: !!m.locked, lobby: !!m.lobby, rec: m.rec ?? null };
        if (!was !== !this.room.rec) this.on.recording?.(this.room.rec);
      } else if (m.type === 'knock') {
        this.waiting = Array.isArray(m.waiting) ? m.waiting : [];
        if (m.name) this.on.knock?.(m.name);
      } else if (m.type === 'waiting') {
        this.inLobby = true;
        welcomed = true;
        this.on.waiting?.();
      } else if (m.type === 'removed' || m.type === 'denied') {
        this.done = true;
        this.cleanup();
        this.on.closed(m.type);
      } else if (m.type === 'chat') {
        this.chat = [...this.chat, m].slice(-200);
        this.on.chat(m);
      } else if (m.type === 'ended') {
        this.done = true;
        this.on.ended();
      }
      this.on.change();
    };
    ws.onclose = () => {
      if (ws !== this.ws) return;
      if (this.beat) clearInterval(this.beat);
      this.beat = null;
      if (this.done) return this.cleanup();
      // the line broke while in the meeting: come back in by ourselves (a few tries, waiting a little longer each time)
      if ((welcomed || this.reconnecting) && this.rejoin && this.tries < 8) return this.retry();
      this.done = true;
      this.cleanup();
      this.on.closed(welcomed || this.reconnecting ? 'lost' : 'refused');
    };
  }

  private retry() {
    this.reconnecting = true;
    // the others get new connections to the new me; the old ones are of no use any more
    for (const id of [...this.conns.keys()]) this.drop(id);
    this.on.change();
    const wait = Math.min(8000, 1000 * 2 ** this.tries++);
    setTimeout(async () => {
      if (this.done) return;
      try {
        this.connect(await this.rejoin!());
      } catch {
        // no way in right now (offline, the server restarting): try again, or give up after the last try
        if (this.tries < 8) return this.retry();
        this.done = true;
        this.cleanup();
        this.on.closed('lost');
      }
    }, wait);
  }

  leave() {
    if (this.beat) clearInterval(this.beat);
    this.done = true;
    this.ws?.close(1000);
    this.cleanup();
    this.on.closed('left');
  }

  /** quiet: the server already knows (a host switched it off), so do not echo it back */
  setMic(on: boolean, quiet = false) {
    if (!this.hasMic) return;
    this.mic = on;
    for (const t of this.local.getAudioTracks()) t.enabled = on;
    if (!quiet) this.sendState();
    this.on.change();
  }
  setCam(on: boolean, quiet = false) {
    if (!this.hasCam) return;
    this.cam = on;
    for (const t of this.local.getVideoTracks()) t.enabled = on;
    if (this.rawCam) this.rawCam.enabled = on;
    if (!quiet) this.sendState();
    this.on.change();
  }

  /** Another camera or microphone: a fresh track goes to everyone, nothing is renegotiated. */
  async useDevice(kind: 'audioinput' | 'videoinput', deviceId: string) {
    const audio = kind === 'audioinput';
    const s = await navigator.mediaDevices.getUserMedia(audio ? { audio: { ...AUDIO, deviceId: { exact: deviceId } } } : { video: { ...videoFor(this.quality), facingMode: undefined, deviceId: { exact: deviceId } } });
    const track = s.getTracks()[0];
    if (!track) return;
    track.enabled = audio ? this.mic : this.cam;
    if (!audio && this.proc && this.rawCam) {
      // a background is on: the new camera feeds it, the picture the others get stays the same track
      const before = this.rawCam;
      this.rawCam = track;
      await this.proc.setSource(track);
      before.stop();
      this.on.change();
      return;
    }
    const old = audio ? this.micTrack() : this.camTrack();
    const tracks = this.local.getTracks().filter((t) => t !== old);
    old?.stop();
    // a new stream object, so every <video> showing it picks the new track up
    this.local = new MediaStream([...tracks, track]);
    await Promise.all(
      [...this.conns.values()].map((c) => (audio ? c.audio?.replaceTrack(track) : this.screenTrack ? undefined : c.video?.replaceTrack(track))?.catch(() => undefined)),
    );
    this.on.change();
  }
  /** Another video quality: the camera changes its size and every connection its limit, nothing is renegotiated. */
  async setQuality(q: VideoQuality) {
    if (!(q in QUALITY)) return;
    this.quality = q;
    try {
      localStorage.setItem(QUALITY_KEY, q);
    } catch {
      /* private mode */
    }
    const cam = this.rawCam ?? this.camTrack();
    const { facingMode: _f, ...size } = videoFor(q);
    await cam?.applyConstraints(size).catch(() => undefined);
    await this.applyBitrates();
    this.on.change();
  }
  /** The most a picture may use: the quality's limit for the camera; a shared screen gets more (text must stay sharp). */
  private bitrate(): number | undefined {
    const b = QUALITY[this.quality].bitrate;
    if (!this.screenTrack) return b;
    if (this.quality === 'saver') return 1_000_000;
    return b === undefined ? undefined : Math.max(b, 3_000_000);
  }
  private async applyBitrate(sender: RTCRtpSender | null | undefined) {
    if (!sender) return;
    try {
      const p = sender.getParameters();
      if (!p.encodings?.length) return; // not connected yet – done again once it is
      const max = this.bitrate();
      for (const e of p.encodings) {
        if (max) e.maxBitrate = max;
        else delete e.maxBitrate;
      }
      await sender.setParameters(p);
    } catch {
      /* closed, or the browser does not allow it */
    }
  }
  private async applyBitrates() {
    await Promise.all([...this.conns.values()].map((c) => this.applyBitrate(c.video)));
  }
  /** The id of the camera or microphone in use. */
  deviceOf(kind: 'audioinput' | 'videoinput') {
    return (kind === 'audioinput' ? this.micTrack() : (this.rawCam ?? this.camTrack()))?.getSettings().deviceId ?? '';
  }

  /**
   * Blur or replace the background (or { kind: 'none' }). False when it could not be switched on – the caller then tells
   * the person (and, before joining, keeps the camera off: their room should not be seen by surprise). One change at a time.
   */
  setBackground(bg: Background): Promise<boolean> {
    this.bgChain = this.bgChain.then(() => this.applyBackground(bg));
    return this.bgChain;
  }
  private async applyBackground(bg: Background): Promise<boolean> {
    if (this.done) return false;
    if (bg.kind === 'none') {
      this.bg = bg;
      if (this.proc && this.rawCam) {
        const raw = this.rawCam;
        this.proc.stop();
        this.proc = null;
        this.rawCam = null;
        this.swapVideo(raw);
      }
      this.on.change();
      return true;
    }
    const raw = this.rawCam ?? this.camTrack();
    if (!raw || !backgroundsSupported()) return false;
    this.bgBusy = true;
    this.on.change();
    try {
      const resolved = await resolveBackground(bg);
      if (this.proc) await this.proc.setBackground(resolved);
      else {
        const proc = await processedTrack(raw, bg);
        if (this.done) {
          proc.stop();
          return false;
        }
        proc.enabled = this.cam;
        this.proc = proc;
        this.rawCam = raw;
        this.swapVideo(proc.track);
      }
      this.bg = bg;
      return true;
    } catch {
      return false;
    } finally {
      this.bgBusy = false;
      this.on.change();
    }
  }
  /** The camera picture in `local` and at everyone's end (not while the screen is shared – that comes back after). */
  private swapVideo(track: MediaStreamTrack) {
    this.local = new MediaStream([...this.local.getTracks().filter((t) => t.kind !== 'video'), track]);
    if (!this.screenTrack) void this.setVideo(track);
  }

  raiseHand(up: boolean) {
    if (this.me) this.me = { ...this.me, hand: up ? Date.now() : 0 };
    this.send({ type: 'hand', up });
    this.on.change();
  }
  react(emoji: string) {
    if (REACTIONS.includes(emoji)) this.send({ type: 'react', emoji });
  }
  /** Hosts only (the server ignores everyone else). */
  control(to: string | null, action: ControlAction) {
    this.send({ type: 'control', to, action });
  }
  setRoom(o: { locked?: boolean; lobby?: boolean }) {
    this.send({ type: 'room', ...o });
  }
  admit(id: string) {
    this.send({ type: 'admit', id });
  }
  deny(id: string) {
    this.send({ type: 'deny', id });
  }
  /** A file for everyone in the room; it is also saved in the conversation's Files. */
  async shareFile(file: File, post: (path: string, body: unknown) => Promise<unknown>, upload?: (path: string, file: Blob) => Promise<unknown>) {
    if (upload && isMediaFile(file)) return void (await upload(`/api/public/meet/files?key=${encodeURIComponent(this.key)}&name=${encodeURIComponent(file.name)}`, file));
    const data = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(r.error ?? new Error('read'));
      r.readAsDataURL(file);
    });
    await post('/api/public/meet/files', { key: this.key, name: file.name, data });
  }

  async shareScreen(): Promise<boolean> {
    if (this.screenTrack) return true;
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = s.getVideoTracks()[0];
      if (!track) return false;
      this.screenTrack = track;
      track.onended = () => void this.stopScreen();
      // your camera stays visible: a bubble in the corner of the shared picture (only drawn while the camera is on)
      if (this.hasCam) {
        try {
          this.screenCam = new ScreenCam(track, () => (this.cam ? this.camTrack() : null));
        } catch {
          this.screenCam = null;
        }
      }
      await this.setVideo(this.screenOut());
      await this.applyBitrates();
      this.sendState();
      this.on.change();
      return true;
    } catch {
      return false;
    }
  }
  async stopScreen() {
    if (!this.screenTrack) return;
    this.screenTrack.onended = null;
    this.screenTrack.stop();
    this.screenTrack = null;
    this.screenCam?.stop();
    this.screenCam = null;
    await this.setVideo(this.camTrack());
    await this.applyBitrates();
    this.sendState();
    this.on.change();
  }
  /** The camera bubble on the shared screen while sharing with the camera on (for moving and resizing it), else null. */
  get bubble(): ScreenCam | null {
    return this.cam ? this.screenCam : null;
  }
  /** What goes out while sharing: the screen with the camera bubble, or the bare screen. */
  private screenOut(): MediaStreamTrack | null {
    return this.screenCam?.track ?? this.screenTrack;
  }
  private previewOf: { track: MediaStreamTrack; stream: MediaStream } | null = null;
  /** What the own tile shows: what the others see while sharing (one stream object while it lasts), else the camera. */
  get preview(): MediaStream {
    const out = this.screenOut();
    if (!out) return this.local;
    if (this.previewOf?.track !== out) this.previewOf = { track: out, stream: new MediaStream([out]) };
    return this.previewOf.stream;
  }

  say(text: string) {
    const t = text.trim();
    if (t) this.send({ type: 'chat', text: t.slice(0, 1000) });
  }

  // --- internals ---------------------------------------------------------------------------------------------------
  private send(o: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o));
  }
  private sendState() {
    this.send({ type: 'state', mic: this.mic, cam: this.cam || !!this.screenTrack, screen: !!this.screenTrack });
  }
  private camTrack() {
    return this.local.getVideoTracks()[0] ?? null;
  }
  private micTrack() {
    return this.local.getAudioTracks()[0] ?? null;
  }
  private async setVideo(track: MediaStreamTrack | null) {
    // a connection that just closed throws right away rather than rejecting – that must not stop the others
    await Promise.all(
      [...this.conns.values()].map(async (c) => {
        try {
          await c.video?.replaceTrack(track);
        } catch {
          /* gone */
        }
      }),
    );
  }
  private blank(state: PeerState): Conn {
    return { state, pc: null, stream: new MediaStream(), video: null, audio: null, queued: [], status: 'new' };
  }
  private pcFor(c: Conn) {
    const pc = new RTCPeerConnection({ iceServers: this.ice });
    c.pc = pc;
    pc.onicecandidate = (e) => {
      if (e.candidate) this.send({ type: 'signal', to: c.state.id, data: { kind: 'ice', candidate: e.candidate.toJSON() } });
    };
    pc.ontrack = (e) => {
      for (const t of c.stream.getTracks()) if (t.kind === e.track.kind && t !== e.track) c.stream.removeTrack(t);
      if (!c.stream.getTracks().includes(e.track)) c.stream.addTrack(e.track);
      // a new MediaStream object makes the <video> pick the tracks up everywhere
      c.stream = new MediaStream(c.stream.getTracks());
      this.on.change();
    };
    pc.onconnectionstatechange = () => {
      c.status = pc.connectionState;
      // the quality's limit, once the line is up (before that the sender has no encodings to limit)
      if (pc.connectionState === 'connected') void this.applyBitrate(c.video);
      this.on.change();
    };
    return pc;
  }
  private async offerTo(state: PeerState) {
    const c = this.blank(state);
    this.conns.set(state.id, c);
    const pc = this.pcFor(c);
    const a = pc.addTransceiver('audio', { direction: 'sendrecv' });
    const v = pc.addTransceiver('video', { direction: 'sendrecv' });
    c.audio = a.sender;
    c.video = v.sender;
    await a.sender.replaceTrack(this.micTrack());
    await v.sender.replaceTrack(this.screenOut() ?? this.camTrack());
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this.send({ type: 'signal', to: state.id, data: { kind: 'offer', sdp: pc.localDescription } });
  }
  private async onSignal(from: string, data: any) {
    let c = this.conns.get(from);
    if (!c) this.conns.set(from, (c = this.blank({ id: from, name: '', guest: false, mic: true, cam: true, screen: false })));
    try {
      if (data?.kind === 'offer') {
        const pc = c.pc ?? this.pcFor(c);
        await pc.setRemoteDescription(data.sdp);
        for (const t of pc.getTransceivers()) {
          const kind = t.receiver.track?.kind;
          t.direction = 'sendrecv';
          if (kind === 'audio') (c.audio = t.sender), await t.sender.replaceTrack(this.micTrack());
          if (kind === 'video') (c.video = t.sender), await t.sender.replaceTrack(this.screenOut() ?? this.camTrack());
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.send({ type: 'signal', to: from, data: { kind: 'answer', sdp: pc.localDescription } });
        await this.flush(c);
      } else if (data?.kind === 'answer' && c.pc) {
        await c.pc.setRemoteDescription(data.sdp);
        await this.flush(c);
      } else if (data?.kind === 'ice' && data.candidate) {
        if (c.pc?.remoteDescription) await c.pc.addIceCandidate(data.candidate);
        else c.queued.push(data.candidate);
      }
    } catch (e) {
      console.warn('[meet] signal', (e as Error).message);
    }
  }
  private async flush(c: Conn) {
    const q = c.queued.splice(0);
    for (const cand of q) await c.pc?.addIceCandidate(cand).catch(() => undefined);
  }
  private drop(id: string) {
    const c = this.conns.get(id);
    c?.pc?.close();
    this.conns.delete(id);
  }
  private cleanup() {
    for (const id of [...this.conns.keys()]) this.drop(id);
    for (const t of this.local.getTracks()) t.stop();
    this.proc?.stop();
    this.proc = null;
    this.rawCam?.stop();
    this.rawCam = null;
    this.screenTrack?.stop();
    this.screenTrack = null;
    this.screenCam?.stop();
    this.screenCam = null;
  }
}
