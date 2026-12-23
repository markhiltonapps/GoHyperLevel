/**
 * The browser side of a meeting room (server: modules/teamchat-meet.ts). Every participant has a direct WebRTC connection to every
 * other one; the server's WebSocket only carries the connection offers, the side chat and who has the microphone or camera on.
 *
 * Each connection has exactly one audio and one video line from the start, so muting, switching the camera off and sharing the
 * screen only swap or pause tracks – nothing has to be renegotiated. Whoever joins makes the offers to the people already there.
 */

export type PeerState = { id: string; name: string; guest: boolean; mic: boolean; cam: boolean; screen: boolean };
export type PeerView = PeerState & { stream: MediaStream; status: RTCPeerConnectionState | 'new' };
export type ChatLine = { from: string; name: string; text: string; at: string };

type Conn = { state: PeerState; pc: RTCPeerConnection | null; stream: MediaStream; video: RTCRtpSender | null; audio: RTCRtpSender | null; queued: RTCIceCandidateInit[]; status: PeerView['status'] };

export type MeetEvents = {
  change: () => void;
  chat: (l: ChatLine) => void;
  ended: () => void;
  closed: (reason: 'left' | 'lost' | 'refused') => void;
};

export const canShareScreen = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function';

/** Camera and microphone; falls back to the microphone alone, then to nothing (watch and chat only). */
export async function getLocalMedia(): Promise<{ stream: MediaStream; mic: boolean; cam: boolean }> {
  const md = navigator.mediaDevices;
  if (!md?.getUserMedia) return { stream: new MediaStream(), mic: false, cam: false };
  try {
    const s = await md.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: { width: { ideal: 960 }, height: { ideal: 720 }, aspectRatio: { ideal: 4 / 3 }, facingMode: 'user' } });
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

export class MeetClient {
  me: PeerState | null = null;
  title = '';
  chat: ChatLine[] = [];
  private conns = new Map<string, Conn>();
  private ws: WebSocket | null = null;
  private ice: RTCIceServer[] = [];
  private screenTrack: MediaStreamTrack | null = null;
  private done = false;
  mic: boolean;
  cam: boolean;
  readonly hasMic: boolean;
  readonly hasCam: boolean;

  constructor(
    readonly local: MediaStream,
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
    ws.onmessage = (e) => {
      let m: any;
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (m.type === 'welcome') {
        welcomed = true;
        this.me = m.you;
        this.title = m.title ?? '';
        this.ice = Array.isArray(m.ice) ? m.ice : [];
        this.chat = Array.isArray(m.chat) ? m.chat : [];
        this.sendState();
        for (const p of m.peers as PeerState[]) void this.offerTo(p);
      } else if (m.type === 'join') {
        this.conns.set(m.peer.id, this.blank(m.peer));
      } else if (m.type === 'leave') {
        this.drop(m.id);
      } else if (m.type === 'signal') {
        void this.onSignal(m.from, m.data);
      } else if (m.type === 'state') {
        const c = this.conns.get(m.id);
        if (c) c.state = { ...c.state, mic: !!m.mic, cam: !!m.cam, screen: !!m.screen };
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
      if (this.done) return this.cleanup();
      this.done = true;
      this.cleanup();
      this.on.closed(welcomed ? 'lost' : 'refused');
    };
  }

  leave() {
    this.done = true;
    this.ws?.close(1000);
    this.cleanup();
    this.on.closed('left');
  }

  setMic(on: boolean) {
    if (!this.hasMic) return;
    this.mic = on;
    for (const t of this.local.getAudioTracks()) t.enabled = on;
    this.sendState();
    this.on.change();
  }
  setCam(on: boolean) {
    if (!this.hasCam) return;
    this.cam = on;
    for (const t of this.local.getVideoTracks()) t.enabled = on;
    this.sendState();
    this.on.change();
  }

  async shareScreen(): Promise<boolean> {
    if (this.screenTrack) return true;
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = s.getVideoTracks()[0];
      if (!track) return false;
      this.screenTrack = track;
      track.onended = () => void this.stopScreen();
      await this.setVideo(track);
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
    await this.setVideo(this.camTrack());
    this.sendState();
    this.on.change();
  }
  /** What the own tile shows: the screen while sharing, else the camera. */
  get preview(): MediaStream {
    return this.screenTrack ? new MediaStream([this.screenTrack]) : this.local;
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
    await Promise.all([...this.conns.values()].map((c) => c.video?.replaceTrack(track).catch(() => undefined)));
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
    await v.sender.replaceTrack(this.screenTrack ?? this.camTrack());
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
          if (kind === 'video') (c.video = t.sender), await t.sender.replaceTrack(this.screenTrack ?? this.camTrack());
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
    this.screenTrack?.stop();
    this.screenTrack = null;
  }
}
