import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Module } from '../core/app.js';
import { HttpError, bad, notFound, str, type Ctx } from '../core/http.js';
import { id as newId, now } from '../core/util.js';
import { contentLang } from '../i18n/content-lang.js';
import { loadChannel, messageOut, postMessage, publish, type ChannelRow, type MessageRow } from '../services/teamchat-store.js';
import { notifyMessage } from '../services/teamchat-notify.js';
import { acceptWebSocket, refuse, type ServerWs } from '../services/voice-ws.js';

/**
 * Meeting rooms in the Team-Chat (docs/team-chat.md#meetings): a video call in the browser – camera, microphone, screen sharing and
 * a chat on the side – started from a channel or a direct message. The room is announced in the conversation as a card with a
 * "Join" button; everyone who can read the conversation can join. Optionally a guest link lets people without a login join
 * (customers, partners) – they only type a name.
 *
 * Audio and video go directly between the browsers (WebRTC, every participant to every other – fine for small meetings, at most
 * MAX_PEERS). The server only introduces them: it relays the connection offers over a WebSocket and keeps the side chat for the
 * duration of the room. Nothing is recorded. STUN/TURN servers come from PGHL_MEET_ICE_SERVERS (JSON), else a public STUN server;
 * without a TURN server some company networks cannot connect.
 *
 *   POST /api/team-chat/channels/:id/meetings   location – start (or return the one running in this conversation)
 *   GET  /api/team-chat/meetings/:id            location – state, people in the room, guest link
 *   POST /api/team-chat/meetings/:id/ticket     location – one-time ticket for the socket
 *   POST /api/team-chat/meetings/:id/guests     location – {on} guest link on/off (whoever started it, or the channel's owner)
 *   POST /api/team-chat/meetings/:id/end        location – end for everyone (the same people)
 *   GET  /api/public/meet/:token                public – title and state for the guest page (/app/join/:token)
 *   POST /api/public/meet/:token/ticket         public – {name} → ticket
 *   WS   /ws/meet?t=<ticket>
 *        server → client  {type:"welcome", you, peers, ice, chat} · {type:"join", peer} · {type:"leave", id}
 *                         {type:"signal", from, data} · {type:"chat", from, name, text, at} · {type:"state", id, mic, cam, screen}
 *                         {type:"ended"}
 *        client → server  {type:"signal", to, data} · {type:"chat", text} · {type:"state", mic, cam, screen}
 */

export const MAX_PEERS = 8;
const TICKET_MS = 60_000;
/** An empty room ends by itself after this long. */
const EMPTY_MS = 10 * 60_000;
/** And a room nobody ended after this long. */
const MAX_MS = 8 * 3600_000;
const CHAT_KEPT = 200;

type Meeting = {
  id: string;
  location_id: string | null;
  channel_id: string;
  message_id: string | null;
  title: string;
  guest_token: string;
  guests: number;
  started_by: string;
  started_by_name: string;
  started_at: string;
  ended_at: string | null;
};
type Peer = { id: string; name: string; userId: string | null; guest: boolean; ws: ServerWs; mic: boolean; cam: boolean; screen: boolean };
type Room = { peers: Map<string, Peer>; chat: { from: string; name: string; text: string; at: string }[]; emptySince: number; peak: number };

const TITLE: Record<string, string> = { de: 'Besprechung', en: 'Meeting', es: 'Reunión' };

export function iceServers(): unknown[] {
  try {
    const v = JSON.parse(process.env.PGHL_MEET_ICE_SERVERS || 'null');
    if (Array.isArray(v) && v.length) return v.slice(0, 6);
  } catch {
    /* fall through */
  }
  return [{ urls: 'stun:stun.l.google.com:19302' }];
}

export const teamchatMeetModule: Module = {
  name: 'teamchat-meet',
  migrations: [
    [
      '001-init',
      `
      CREATE TABLE teamchat_meetings (
        id TEXT PRIMARY KEY, location_id TEXT, channel_id TEXT NOT NULL REFERENCES teamchat_channels(id) ON DELETE CASCADE,
        message_id TEXT, title TEXT NOT NULL, guest_token TEXT NOT NULL UNIQUE, guests INTEGER NOT NULL DEFAULT 0,
        started_by TEXT NOT NULL, started_by_name TEXT NOT NULL DEFAULT '', started_at TEXT NOT NULL, ended_at TEXT
      );
      CREATE INDEX teamchat_meetings_channel ON teamchat_meetings(channel_id, ended_at);
      `,
    ],
  ],
  register(app) {
    const { db, router } = app;
    const rooms = new Map<string, Room>();
    const tickets = new Map<string, { meeting: string; name: string; userId: string | null; guest: boolean; exp: number }>();
    const roomOf = (id: string) => {
      let r = rooms.get(id);
      if (!r) rooms.set(id, (r = { peers: new Map(), chat: [], emptySince: Date.now(), peak: 0 }));
      return r;
    };
    const getMeeting = (id: string) => db.get<Meeting>('SELECT * FROM teamchat_meetings WHERE id = ?', String(id));
    const peopleIn = (id: string) => [...(rooms.get(id)?.peers.values() ?? [])].map((p) => ({ id: p.id, name: p.name, guest: p.guest, mic: p.mic, cam: p.cam, screen: p.screen }));

    /** The card in the conversation follows the room: live, then ended with its length. */
    const updateCard = (m: Meeting, extra: Record<string, unknown> = {}) => {
      if (!m.message_id) return;
      const row = db.get<MessageRow>('SELECT * FROM teamchat_messages WHERE id = ?', m.message_id);
      const ch = db.get<ChannelRow>('SELECT * FROM teamchat_channels WHERE id = ?', m.channel_id);
      if (!row || !ch || row.deleted_at) return;
      const meta = { ...JSON.parse(row.meta || '{}') };
      meta.meeting = { ...(meta.meeting ?? {}), id: m.id, title: m.title, ended_at: m.ended_at, ...extra };
      db.run('UPDATE teamchat_messages SET meta = ? WHERE id = ?', JSON.stringify(meta), row.id);
      publish(app, ch, 'message-edit', messageOut(app, [{ ...row, meta: JSON.stringify(meta) }])[0]);
    };

    const endMeeting = (m: Meeting) => {
      if (m.ended_at) return;
      const at = now();
      db.run('UPDATE teamchat_meetings SET ended_at = ? WHERE id = ? AND ended_at IS NULL', at, m.id);
      const room = rooms.get(m.id);
      for (const p of room?.peers.values() ?? []) {
        p.ws.send(JSON.stringify({ type: 'ended' }));
        p.ws.close(1000, 'ended');
      }
      rooms.delete(m.id);
      for (const [k, t] of tickets) if (t.meeting === m.id) tickets.delete(k);
      updateCard({ ...m, ended_at: at }, { duration_sec: Math.round((Date.parse(at) - Date.parse(m.started_at)) / 1000), peak: room?.peak ?? 0 });
    };

    // Rooms nobody is in end by themselves; so do very long ones.
    app.onTick(() => {
      for (const m of db.all<Meeting>('SELECT * FROM teamchat_meetings WHERE ended_at IS NULL')) {
        const r = rooms.get(m.id);
        const empty = !r || r.peers.size === 0;
        const since = r?.emptySince ?? Date.parse(m.started_at);
        if ((empty && Date.now() - since > EMPTY_MS) || Date.now() - Date.parse(m.started_at) > MAX_MS) endMeeting(m);
      }
    });

    // --- team members --------------------------------------------------------------------------------------------
    const access = (ctx: Ctx, meetingId: string) => {
      const m = getMeeting(meetingId);
      if (!m) throw notFound('Besprechung nicht gefunden.');
      const { ch, role } = loadChannel(app, ctx, m.channel_id, 'read');
      return { m, ch, role };
    };
    const canRun = (ctx: Ctx, m: Meeting, role: string) => m.started_by === ctx.user?.id || role === 'owner' || ctx.user?.role === 'admin';
    const out = (ctx: Ctx, m: Meeting, role: string) => ({
      id: m.id,
      title: m.title,
      channel_id: m.channel_id,
      started_by: m.started_by,
      started_by_name: m.started_by_name,
      started_at: m.started_at,
      ended_at: m.ended_at,
      people: m.ended_at ? [] : peopleIn(m.id),
      max_people: MAX_PEERS,
      can_manage: canRun(ctx, m, role),
      guests: !!m.guests,
      guest_link: m.guests && canRun(ctx, m, role) ? `${app.baseUrl()}/app/join/${m.guest_token}` : null,
    });

    router.post('/api/team-chat/channels/:id/meetings', 'location', (ctx) => {
      if (!ctx.user) throw bad('Nur mit Login.');
      const { ch, role } = loadChannel(app, ctx, ctx.params.id, 'member');
      const running = db.get<Meeting>('SELECT * FROM teamchat_meetings WHERE channel_id = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1', ch.id);
      if (running) return out(ctx, running, role);
      const lang = db.get<{ lang: string | null }>('SELECT lang FROM users WHERE id = ?', ctx.user.id)?.lang || contentLang(app, ctx.locationId);
      const title = ctx.body?.title ? str(ctx.body.title, 'Titel', { max: 80 }) : TITLE[lang] ?? TITLE.en;
      const m: Meeting = { id: newId(), location_id: ch.location_id, channel_id: ch.id, message_id: null, title: title || TITLE.en, guest_token: randomBytes(18).toString('base64url'), guests: ctx.body?.guests ? 1 : 0, started_by: ctx.user.id, started_by_name: ctx.user.name, started_at: now(), ended_at: null };
      db.insert('teamchat_meetings', m);
      const posted = postMessage(app, ctx, ch, { body: `📹 ${m.title}`, meta: { meeting: { id: m.id, title: m.title, ended_at: null } }, raw: true });
      db.run('UPDATE teamchat_meetings SET message_id = ? WHERE id = ?', posted.row.id, m.id);
      notifyMessage(app, ctx, ch, posted.row, posted.mentioned);
      return out(ctx, { ...m, message_id: posted.row.id }, role);
    });

    router.get('/api/team-chat/meetings/:id', 'location', (ctx) => {
      const { m, role } = access(ctx, ctx.params.id);
      return out(ctx, m, role);
    });

    router.post('/api/team-chat/meetings/:id/ticket', 'location', (ctx) => {
      if (!ctx.user) throw bad('Nur mit Login.');
      const { m } = access(ctx, ctx.params.id);
      if (m.ended_at) throw new HttpError(409, 'Diese Besprechung ist schon beendet.');
      return issue(m, ctx.user.name, ctx.user.id, false);
    });

    router.post('/api/team-chat/meetings/:id/guests', 'location', (ctx) => {
      const { m, role } = access(ctx, ctx.params.id);
      if (!canRun(ctx, m, role)) throw new HttpError(403, 'Das darf nur, wer die Besprechung gestartet hat.');
      const on = !!ctx.body?.on;
      // a new link each time it is switched on: an old link stops working
      db.run('UPDATE teamchat_meetings SET guests = ?, guest_token = CASE WHEN ? = 1 AND guests = 0 THEN ? ELSE guest_token END WHERE id = ?', on ? 1 : 0, on ? 1 : 0, randomBytes(18).toString('base64url'), m.id);
      if (!on) for (const p of rooms.get(m.id)?.peers.values() ?? []) if (p.guest) p.ws.close(1000, 'guests off');
      return out(ctx, getMeeting(m.id)!, role);
    });

    router.post('/api/team-chat/meetings/:id/end', 'location', (ctx) => {
      const { m, role } = access(ctx, ctx.params.id);
      if (!canRun(ctx, m, role)) throw new HttpError(403, 'Das darf nur, wer die Besprechung gestartet hat.');
      endMeeting(m);
      return out(ctx, getMeeting(m.id)!, role);
    });

    // --- guests --------------------------------------------------------------------------------------------------
    const byToken = (token: string) => {
      const m = db.get<Meeting>('SELECT * FROM teamchat_meetings WHERE guest_token = ? AND guests = 1', String(token));
      if (!m) throw notFound('Diesen Link gibt es nicht (mehr).');
      return m;
    };
    router.get('/api/public/meet/:token', 'public', (ctx) => {
      const m = byToken(ctx.params.token);
      const loc = m.location_id ? app.location(m.location_id) : null;
      return { title: m.title, host: m.started_by_name, company: loc?.name ?? '', ended: !!m.ended_at, people: m.ended_at ? 0 : (rooms.get(m.id)?.peers.size ?? 0), max_people: MAX_PEERS };
    });
    router.post('/api/public/meet/:token/ticket', 'public', (ctx) => {
      const m = byToken(ctx.params.token);
      if (m.ended_at) throw new HttpError(409, 'Diese Besprechung ist schon beendet.');
      const name = str(ctx.body?.name, 'Name', { max: 60 }).trim();
      if (!name) throw bad('Bitte gib deinen Namen ein.');
      return issue(m, name, null, true);
    });

    const issue = (m: Meeting, name: string, userId: string | null, guest: boolean) => {
      if ((rooms.get(m.id)?.peers.size ?? 0) >= MAX_PEERS) throw new HttpError(409, 'Die Besprechung ist voll.');
      for (const [k, v] of tickets) if (v.exp < Date.now()) tickets.delete(k);
      if (tickets.size > 5000) throw new HttpError(503, 'Gerade zu viele Anfragen – bitte gleich noch einmal.');
      const t = randomBytes(24).toString('base64url');
      tickets.set(t, { meeting: m.id, name, userId, guest, exp: Date.now() + TICKET_MS });
      return { ticket: t, path: `/ws/meet?t=${t}` };
    };

    // --- the socket: introduce the browsers to each other ----------------------------------------------------------
    const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): boolean => {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://x');
      } catch {
        return false;
      }
      if (url.pathname !== '/ws/meet') return false;
      const key = url.searchParams.get('t') ?? '';
      const t = tickets.get(key);
      if (t) tickets.delete(key);
      const m = t && t.exp >= Date.now() ? getMeeting(t.meeting) : undefined;
      if (!t || !m || m.ended_at || (t.guest && !m.guests)) return refuse(socket, 403, 'Forbidden'), true;
      const room = roomOf(m.id);
      if (room.peers.size >= MAX_PEERS) return refuse(socket, 409, 'Full'), true;
      const ws = acceptWebSocket(req, socket, head, { maxPayload: 64 * 1024, idleMs: 120_000 });
      if (!ws) return true;
      join(m, room, ws, t);
      return true;
    };
    app.services.upgradeHandlers = [...(app.services.upgradeHandlers ?? []), upgrade];

    const join = (m: Meeting, room: Room, ws: ServerWs, t: { name: string; userId: string | null; guest: boolean }) => {
      const me: Peer = { id: newId(), name: t.name, userId: t.userId, guest: t.guest, ws, mic: true, cam: true, screen: false };
      const send = (p: Peer, o: unknown) => p.ws.send(JSON.stringify(o));
      const others = () => [...room.peers.values()].filter((p) => p.id !== me.id);
      const card = (p: Peer) => ({ id: p.id, name: p.name, guest: p.guest, mic: p.mic, cam: p.cam, screen: p.screen });
      send(me, { type: 'welcome', you: card(me), peers: [...room.peers.values()].map(card), ice: iceServers(), chat: room.chat.slice(-50), title: m.title });
      for (const p of room.peers.values()) send(p, { type: 'join', peer: card(me) });
      room.peers.set(me.id, me);
      room.peak = Math.max(room.peak, room.peers.size);
      updateCard(m, { people: room.peers.size });
      ws.on('message', (raw, isBinary) => {
        if (isBinary) return;
        let msg: any;
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (msg?.type === 'signal' && typeof msg.to === 'string') {
          const to = room.peers.get(msg.to);
          if (to && to !== me) send(to, { type: 'signal', from: me.id, data: msg.data });
        } else if (msg?.type === 'chat' && typeof msg.text === 'string') {
          const text = msg.text.replace(/\u0000/g, '').trim().slice(0, 1000);
          if (!text) return;
          const line = { from: me.id, name: me.name, text, at: now() };
          room.chat.push(line);
          if (room.chat.length > CHAT_KEPT) room.chat.splice(0, room.chat.length - CHAT_KEPT);
          for (const p of room.peers.values()) send(p, { type: 'chat', ...line });
        } else if (msg?.type === 'state') {
          me.mic = !!msg.mic;
          me.cam = !!msg.cam;
          me.screen = !!msg.screen;
          for (const p of others()) send(p, { type: 'state', ...card(me) });
        }
      });
      const leave = () => {
        if (!room.peers.delete(me.id)) return;
        for (const p of room.peers.values()) send(p, { type: 'leave', id: me.id });
        if (!room.peers.size) room.emptySince = Date.now();
        const now_ = getMeeting(m.id);
        if (now_ && !now_.ended_at) updateCard(now_, { people: room.peers.size });
      };
      ws.on('close', leave);
      ws.on('error', leave);
    };

    app.services.teamchatMeet = { rooms, endMeeting: (id: string) => getMeeting(id) && endMeeting(getMeeting(id)!) };
  },
};
