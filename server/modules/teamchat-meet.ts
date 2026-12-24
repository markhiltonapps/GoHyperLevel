import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Module } from '../core/app.js';
import { contentMatches, rangedFile } from '../core/files.js';
import { avatarOf, avatarResponse, companyLogoOf, companyOf } from './profile.js';
import { HttpError, bad, notFound, str, text, type Ctx, type RawResult } from '../core/http.js';
import { id as newId, now } from '../core/util.js';
import { contentLang } from '../i18n/content-lang.js';
import { icsFeed } from '../services/ical.js';
import { findSiteLogo, siteUrl } from '../services/site-logo.js';
import { parseRange } from '../services/webinar-video.js';
import { deliverEmail } from '../services/messaging.js';
import { agendaLines, meetingMail } from '../services/meeting-mail.js';
import { LIMITS, MEDIA_TYPES, filePath, loadChannel, messageOut, postMessage, publish, saveFile, type ChannelRow, type MessageRow } from '../services/teamchat-store.js';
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
 * duration of the room. Nothing is recorded unless a host starts a recording (modules/teamchat-meet-rec.ts) – then
 * everyone in the room sees it. STUN/TURN servers come from PGHL_MEET_ICE_SERVERS (JSON), else a public STUN server;
 * without a TURN server some company networks cannot connect.
 *
 *   POST /api/team-chat/channels/:id/meetings   location – start (or return the one running in this conversation)
 *   POST /api/team-chat/channels/:id/meetings/preview  location – {title, at, duration_min, invite, agenda} → the invitation e-mail {subject, html, to} (nothing saved)
 *   GET  /api/public/meet/:token/host-logo      public – the host's company logo, for the invitation e-mail
 *   GET  /api/team-chat/meetings/:id            location – state, people in the room, guest link
 *   POST /api/team-chat/meetings/:id/ticket     location – one-time ticket for the socket
 *   POST /api/team-chat/meetings/:id/guests     location – {on} guest link on/off (whoever started it, or the channel's owner)
 *   POST /api/team-chat/meetings/:id/end        location – end for everyone (the same people)
 *   GET  /api/public/meet/:token                public – title and state for the guest page (/app/join/:token)
 *   POST /api/public/meet/:token/ticket         public – {name, company?, avatar?, logo?} → ticket (pictures as data URLs, ≤ 300 KB)
 *   POST /api/public/meet/:token/logo-from-site public – {url} → the logo found on that website (data URL)
 *   GET  /api/public/meet/guest-pic/:meeting/:peer/:kind  public – a guest's picture or logo while they are in the room
 *   POST /api/public/meet/files                 public – {key, name, data} a file shared in the room (key: the person's room key
 *                                               from "welcome"); also saved in the conversation, so it stays in its Files
 *   GET  /api/public/meet/f/:key                public – that file, while the meeting runs
 *   GET  /api/public/meet/avatar/:meeting/:user public – the profile picture of someone in that running meeting
 *   GET  /api/public/meet/logo/:meeting/:user   public – their company logo (shown on their name bar)
 *   GET  /api/team-chat/backgrounds             location – the team's own meeting backgrounds (pictures for behind you)
 *   POST /api/team-chat/backgrounds             location – {name, data} upload one (JPEG, PNG or WebP, ≤ 3 MB, ≤ 60 per team)
 *   DELETE /api/team-chat/backgrounds/:id       location – whoever uploaded it, or an admin
 *   GET  /api/team-chat/backgrounds/:id/file    location – the picture
 *   WS   /ws/meet?t=<ticket>
 *        server → client  {type:"welcome", you, key, peers, ice, chat, room, waiting} · {type:"join", peer} · {type:"leave", id}
 *                         {type:"signal", from, data} · {type:"chat", from, name, text, at, file?} · {type:"state", …card}
 *                         {type:"react", from, emoji} · {type:"control", action, by} (the host muted you, asks you to unmute …)
 *                         {type:"room", locked, lobby} · {type:"waiting"} (you wait to be let in) · {type:"knock", waiting}
 *                         {type:"removed", by} · {type:"denied"} · {type:"ended"}
 *        client → server  {type:"signal", to, data} · {type:"chat", text} · {type:"state", mic, cam, screen} · {type:"hand", up}
 *                         {type:"react", emoji} · host only: {type:"control", to, action} (mute, cam-off, ask-unmute,
 *                         lower-hand, remove, mute-all) · {type:"room", locked?, lobby?} · {type:"admit"|"deny", id}
 *
 * The host (whoever started the meeting, the conversation's owner, an admin) can mute people and switch their camera off – but
 * never switch someone's microphone or camera on: that only asks them ("ask-unmute"), they decide. Removed people cannot come
 * back into this meeting (team members by account, guests by name). "Locked": nobody new gets in except hosts. "Lobby": guests
 * wait until a host lets them in.
 */

export const MAX_PEERS = 8;

/** What the meeting rooms offer the recordings module (modules/teamchat-meet-rec.ts) through app.services.teamchatMeet. */
export interface MeetApi {
  rooms: Map<string, { peers: Map<string, { userId: string | null }>; rec: { id: string; userId: string; by: string; since: string } | null }>;
  endMeeting: (id: string) => unknown;
  getMeeting: (id: string) => { id: string; location_id: string | null; channel_id: string; title: string; started_by: string; ended_at: string | null } | undefined;
  access: (ctx: Ctx, meetingId: string) => { m: { id: string; location_id: string | null; channel_id: string; title: string; ended_at: string | null }; ch: ChannelRow; role: string; canRun: boolean };
  setRec: (meetingId: string, rec: { id: string; userId: string; by: string; since: string } | null) => void;
  onLeave: ((meetingId: string, userId: string | null) => void)[];
  onEnd: ((meetingId: string) => void)[];
}
/** The team's own meeting backgrounds: how many, and how large each. */
export const BG_MAX = 60;
const BG_BYTES = 3 * 1024 * 1024;
/** A moving background: a short MP4/WebM loop or an animated GIF. */
const BG_MOTION_BYTES = 15 * 1024 * 1024;
const BG_TYPES: Record<string, { ext: string; motion?: 'video' | 'gif'; ok: (b: Buffer) => boolean }> = {
  'image/jpeg': { ext: 'jpg', ok: (b) => contentMatches('image/jpeg', b) },
  'image/png': { ext: 'png', ok: (b) => contentMatches('image/png', b) },
  'image/webp': { ext: 'webp', ok: (b) => contentMatches('image/webp', b) },
  'image/gif': { ext: 'gif', motion: 'gif', ok: (b) => contentMatches('image/gif', b) },
  // an MP4/MOV container starts with a box called ftyp; WebM with the EBML magic number
  'video/mp4': { ext: 'mp4', motion: 'video', ok: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' },
  'video/webm': { ext: 'webm', motion: 'video', ok: (b) => b.length > 4 && b.readUInt32BE(0) === 0x1a45dfa3 },
};
const TICKET_MS = 60_000;
/** An empty room ends by itself after this long. */
const EMPTY_MS = 10 * 60_000;
/** And a room nobody ended after this long. */
const MAX_MS = 8 * 3600_000;
const CHAT_KEPT = 200;
/** A planned meeting nobody joined ends this long after its planned end. */
const NO_SHOW_MS = 30 * 60_000;
/** The team is reminded this long before a planned meeting. */
const REMIND_MS = 10 * 60_000;
const MAX_INVITEES = 20;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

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
  /** Planned meetings: the planned start (also in started_at), length, guests invited by e-mail, reminder sent. */
  scheduled_at?: string | null;
  duration_min?: number;
  invitees?: string;
  reminded_at?: string | null;
  /** When the first person joined; until then a planned meeting waits. Meetings started right away have it at once. */
  opened_at?: string | null;
  /** Agenda points, one per line (planned meetings). */
  agenda?: string;
};
/** A guest's own picture or company logo: kept in memory while they are in the meeting, never saved. */
type GuestPic = { buf: Buffer; mime: string; v: string };
type Peer = { id: string; name: string; userId: string | null; guest: boolean; host: boolean; ws: ServerWs; mic: boolean; cam: boolean; screen: boolean; hand: number; key: string; files: number; reactedAt: number; avatar: string | null; company: string; logo: string | null; pics?: { avatar?: GuestPic; logo?: GuestPic } };
type ChatLine = { from: string; name: string; text: string; at: string; file?: { name: string; mime: string; size: number; image: boolean; url: string } };
type Ticket = { meeting: string; name: string; userId: string | null; guest: boolean; host: boolean; exp: number; company?: string; pics?: { avatar?: GuestPic; logo?: GuestPic } };
type Waiting = { id: string; name: string; guest: boolean; ws: ServerWs; t: Ticket; since: string };
type Room = {
  peers: Map<string, Peer>;
  chat: ChatLine[];
  emptySince: number;
  peak: number;
  locked: boolean;
  lobby: boolean;
  waiting: Map<string, Waiting>;
  /** removed people: "u:<user id>" or "g:<guest name>" */
  banned: Set<string>;
  /** file key → teamchat_files id, for the links in the room's chat */
  files: Map<string, string>;
  /** a recording running (modules/teamchat-meet-rec.ts): everyone in the room sees it */
  rec: { id: string; userId: string; by: string; since: string } | null;
};
/** The reactions everyone sees float over a tile. */
export const REACTIONS = ['👍', '👏', '😂', '❤️', '🎉', '😮', '🙌', '🤔'];
const FILES_PER_PERSON = 20;
const GUEST_WORD: Record<string, string> = { de: 'Gast', en: 'guest', es: 'invitado' };

const TITLE: Record<string, string> = { de: 'Besprechung', en: 'Meeting', es: 'Reunión' };

/** The e-mails to guests, in the sub-account's language. */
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
    [
      '002-schedule',
      `
      ALTER TABLE teamchat_meetings ADD COLUMN scheduled_at TEXT;
      ALTER TABLE teamchat_meetings ADD COLUMN duration_min INTEGER NOT NULL DEFAULT 30;
      ALTER TABLE teamchat_meetings ADD COLUMN invitees TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE teamchat_meetings ADD COLUMN reminded_at TEXT;
      ALTER TABLE teamchat_meetings ADD COLUMN opened_at TEXT;
      UPDATE teamchat_meetings SET opened_at = started_at WHERE opened_at IS NULL;
      `,
    ],
    [
      '003-backgrounds',
      `
      CREATE TABLE teamchat_meet_backgrounds (
        id TEXT PRIMARY KEY, location_id TEXT, name TEXT NOT NULL, file TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
        uploaded_by TEXT NOT NULL, uploaded_by_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
      );
      CREATE INDEX teamchat_meet_backgrounds_location ON teamchat_meet_backgrounds(location_id, created_at);
      `,
    ],
    ['004-agenda', `ALTER TABLE teamchat_meetings ADD COLUMN agenda TEXT NOT NULL DEFAULT '';`],
  ],
  register(app) {
    const { db, router } = app;
    const rooms = new Map<string, Room>();
    /** the recordings module hears when someone leaves and when a meeting ends */
    const onLeave: ((meetingId: string, userId: string | null) => void)[] = [];
    const onEnd: ((meetingId: string) => void)[] = [];
    const tickets = new Map<string, Ticket>();
    /** room key of a person in a room → where they are (file uploads) */
    const keys = new Map<string, { meeting: string; peer: string }>();
    const roomOf = (id: string) => {
      let r = rooms.get(id);
      if (!r) rooms.set(id, (r = { peers: new Map(), chat: [], emptySince: Date.now(), peak: 0, locked: false, lobby: false, waiting: new Map(), banned: new Set(), files: new Map(), rec: null }));
      return r;
    };
    const getMeeting = (id: string) => db.get<Meeting>('SELECT * FROM teamchat_meetings WHERE id = ?', String(id));
    const card = (p: Peer) => ({ id: p.id, name: p.name, avatar: p.avatar, company: p.company || null, logo: p.logo, guest: p.guest, host: p.host, mic: p.mic, cam: p.cam, screen: p.screen, hand: p.hand });
    const peopleIn = (id: string) => [...(rooms.get(id)?.peers.values() ?? [])].map(card);
    const banKey = (t: { userId: string | null; name: string }) => (t.userId ? `u:${t.userId}` : `g:${t.name.trim().toLowerCase()}`);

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

    const endMeeting = (m: Meeting, how: { cancelled?: boolean } = {}) => {
      if (m.ended_at) return;
      const at = now();
      db.run('UPDATE teamchat_meetings SET ended_at = ? WHERE id = ? AND ended_at IS NULL', at, m.id);
      const room = rooms.get(m.id);
      for (const p of [...(room?.peers.values() ?? []), ...(room?.waiting.values() ?? [])]) {
        p.ws.send(JSON.stringify({ type: 'ended' }));
        p.ws.close(1000, 'ended');
      }
      for (const [k, v] of keys) if (v.meeting === m.id) keys.delete(k);
      for (const fn of onEnd) fn(m.id);
      rooms.delete(m.id);
      for (const [k, t] of tickets) if (t.meeting === m.id) tickets.delete(k);
      const held = !!m.opened_at;
      updateCard({ ...m, ended_at: at }, { duration_sec: held ? Math.round((Date.parse(at) - Date.parse(m.opened_at!)) / 1000) : 0, peak: room?.peak ?? 0, ...(held ? {} : { not_held: true }), ...(how.cancelled ? { cancelled: true } : {}) });
    };

    // Rooms nobody is in end by themselves; so do very long ones. Planned meetings wait for their time: the team is
    // reminded shortly before, and one nobody joined ends half an hour after its planned end.
    app.onTick(() => {
      const t = Date.now();
      for (const m of db.all<Meeting>('SELECT * FROM teamchat_meetings WHERE ended_at IS NULL')) {
        if (!m.opened_at) {
          const start = Date.parse(m.scheduled_at ?? m.started_at);
          if (!m.reminded_at && start - t <= REMIND_MS && t - start < 5 * 60_000) remind(m);
          if (t > start + (m.duration_min ?? 30) * 60_000 + NO_SHOW_MS) endMeeting(m);
          continue;
        }
        const r = rooms.get(m.id);
        const empty = !r || r.peers.size === 0;
        const since = r?.emptySince ?? Date.parse(m.opened_at);
        if ((empty && t - since > EMPTY_MS) || t - Date.parse(m.opened_at) > MAX_MS) endMeeting(m);
      }
    });

    /** "Starts in 10 minutes": the bell and a push for everyone in the conversation. */
    const remind = (m: Meeting) => {
      db.run('UPDATE teamchat_meetings SET reminded_at = ? WHERE id = ? AND reminded_at IS NULL', now(), m.id);
      const users = db.all<{ user_id: string }>('SELECT user_id FROM teamchat_members WHERE channel_id = ?', m.channel_id).map((r) => r.user_id);
      if (!users.length || !m.location_id) return;
      const link = `/app/team-chat/meet/${m.id}`;
      const title = `📹 ${m.title}`;
      const body = whenText(m, contentLang(app, m.location_id));
      for (const u of users) db.insert('pm_notifications', { id: newId(), location_id: m.location_id, user_id: u, kind: 'meeting', task_id: null, project_id: null, title: title.slice(0, 200), body, link, ref: `meet:${m.id}`, read_at: null, created_at: now() });
      void Promise.resolve(app.services.pushNotify?.({ locationId: m.location_id, userIds: users, kind: 'chat', title, body, url: link, tag: `meet-${m.id}` })).catch(() => undefined);
    };

    /** "Tue, Dec 29, 3:00 PM (30 min)" in the sub-account's time zone and language. */
    const whenText = (m: Meeting, lang: string, withLength = true) => {
      const tz = (m.location_id && app.location(m.location_id)?.timezone) || 'UTC';
      const at = new Date(m.scheduled_at ?? m.started_at);
      const locale = lang === 'de' ? 'de-DE' : lang === 'es' ? 'es-ES' : 'en-US';
      const d = new Intl.DateTimeFormat(locale, { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(at);
      return withLength ? `${d} (${m.duration_min ?? 30} min)` : d;
    };
    const icsOf = (m: Meeting, joinUrl: string) =>
      icsFeed(m.title, [{ id: `meet-${m.id}`, start_at: new Date(m.scheduled_at ?? m.started_at).toISOString(), end_at: new Date(Date.parse(m.scheduled_at ?? m.started_at) + (m.duration_min ?? 30) * 60_000).toISOString(), title: m.title, description: [joinUrl, ...agendaOf(m).map((a, i) => `${i + 1}. ${a}`)].join('\n'), status: m.ended_at && !m.opened_at ? 'cancelled' : 'confirmed' }]);
    /**
     * The sub-account a new meeting belongs to: the chat's, or, for an agency-wide chat or direct message (no sub-account),
     * the one the host is working in – so invitations go out through that sub-account's e-mail sending, in its time zone.
     */
    const meetingLocation = (ctx: Ctx, ch: { location_id: string | null }) => ch.location_id ?? ctx.locationId ?? null;
    const guestUrl = (m: Meeting) => `${app.baseUrl()}/app/join/${m.guest_token}`;

    const agendaOf = (m: Meeting) => (m.agenda ? m.agenda.split('\n').filter(Boolean) : []);
    /** The designed invitation (or cancellation) e-mail – the same one the scheduling dialog shows as its preview. */
    const inviteMail = (m: Meeting, joinUrl: string, cancelled = false, preview = false) => {
      const loc = m.location_id ? app.location(m.location_id) : null;
      const lang = contentLang(app, m.location_id);
      const logo = companyLogoOf(db, app.config.dataDir, m.started_by);
      return meetingMail({
        lang,
        host: m.started_by_name,
        company: companyOf(db, m.started_by) || loc?.name || 'NeatoOS',
        title: m.title,
        when: whenText(m, lang, false),
        durationMin: m.duration_min ?? 30,
        agenda: agendaOf(m),
        joinUrl,
        // the preview's meeting is not saved yet, so its logo address would not answer: the preview carries the picture itself
        logoUrl: !logo ? null : preview ? `data:${logo.mime};base64,${readFileSync(logo.path).toString('base64')}` : `${app.baseUrl()}/api/public/meet/${m.guest_token}/host-logo?v=${logo.v}`,
        heroUrl: `${app.baseUrl()}/email/meeting-invite.jpg`,
        cancelled,
      });
    };

    /**
     * Invitation (or cancellation) for the guests invited by e-mail, with the calendar file. Says how many really went out:
     * `logged` = no e-mail sending is set up for the sub-account (Settings → Email & SMS), `failed` = the provider refused.
     */
    const mailInvitees = async (m: Meeting, cancelled = false) => {
      const res = { sent: 0, logged: 0, failed: 0 };
      const to = JSON.parse(m.invitees || '[]') as string[];
      const loc = m.location_id ? app.location(m.location_id) : null;
      if (!to.length) return res;
      // nowhere to send from: say so instead of reporting nothing
      if (!loc) return { ...res, logged: to.length };
      const mail = inviteMail(m, guestUrl(m), cancelled);
      const ics = icsOf(m, guestUrl(m)).replace('METHOD:PUBLISH', cancelled ? 'METHOD:CANCEL' : 'METHOD:REQUEST');
      for (const email of to) {
        await deliverEmail(loc as any, { to: email, subject: mail.subject, text: mail.text, html: mail.html, attachments: [{ filename: 'meeting.ics', content: ics, contentType: 'text/calendar; charset=utf-8' }] }).then(
          (r) => (r.status === 'logged' ? res.logged++ : res.sent++),
          (e) => {
            res.failed++;
            console.warn(`meeting invitation to a guest failed: ${(e as Error).message}`);
          },
        );
      }
      return res;
    };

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
      scheduled_at: m.scheduled_at ?? null,
      duration_min: m.duration_min ?? 30,
      agenda: agendaOf(m),
      opened: !!m.opened_at,
      invitees: canRun(ctx, m, role) ? (JSON.parse(m.invitees || '[]') as string[]) : [],
      people: m.ended_at ? [] : peopleIn(m.id),
      max_people: MAX_PEERS,
      can_manage: canRun(ctx, m, role),
      recording: !!rooms.get(m.id)?.rec,
      guests: !!m.guests,
      guest_link: m.guests && canRun(ctx, m, role) ? `${app.baseUrl()}/app/join/${m.guest_token}` : null,
    });

    router.post('/api/team-chat/channels/:id/meetings', 'location', (ctx) => {
      if (!ctx.user) throw bad('Nur mit Login.');
      const { ch, role } = loadChannel(app, ctx, ctx.params.id, 'member');
      // a running meeting, or a planned one that starts within the next 10 minutes, is joined instead of starting another
      const soon = new Date(Date.now() + REMIND_MS).toISOString();
      const running = db.get<Meeting>('SELECT * FROM teamchat_meetings WHERE channel_id = ? AND ended_at IS NULL AND (opened_at IS NOT NULL OR started_at <= ?) ORDER BY opened_at IS NULL, started_at DESC LIMIT 1', ch.id, soon);
      if (running) return out(ctx, running, role);
      const lang = db.get<{ lang: string | null }>('SELECT lang FROM users WHERE id = ?', ctx.user!.id)?.lang || contentLang(app, ctx.locationId);
      const title = ctx.body?.title ? str(ctx.body.title, 'Titel', { max: 80 }) : TITLE[lang] ?? TITLE.en;
      const m: Meeting = { id: newId(), location_id: meetingLocation(ctx, ch), channel_id: ch.id, message_id: null, title: title || TITLE.en, guest_token: randomBytes(18).toString('base64url'), guests: ctx.body?.guests ? 1 : 0, started_by: ctx.user.id, started_by_name: ctx.user.name, started_at: now(), ended_at: null, opened_at: now() };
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

    /** A meeting for later: a card with the time in the conversation, a reminder before, e-mail invitations for guests. */
    /** A planned meeting from the dialog's fields, checked – for planning it and for the e-mail preview. */
    const planOf = (ctx: Ctx, ch: ChannelRow): Meeting => {
      const at = Date.parse(String(ctx.body?.at ?? ''));
      if (!Number.isFinite(at) || at < Date.now() - 60_000) throw bad('Bitte wähle einen Zeitpunkt in der Zukunft.');
      if (at > Date.now() + 366 * 86_400_000) throw bad('Höchstens ein Jahr im Voraus.');
      const duration = Math.round(Number(ctx.body?.duration_min ?? 30));
      if (!Number.isFinite(duration) || duration < 5 || duration > 480) throw bad('Die Dauer muss zwischen 5 und 480 Minuten liegen.');
      const raw: unknown[] = Array.isArray(ctx.body?.invite) ? ctx.body.invite : String(ctx.body?.invite ?? '').split(/[\s,;]+/);
      const invitees = [...new Set(raw.map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
      if (invitees.length > MAX_INVITEES) throw bad('Höchstens 20 Gäste per E-Mail.');
      const wrong = invitees.find((e) => !EMAIL.test(e) || e.length > 200);
      if (wrong) throw bad(`Keine gültige E-Mail-Adresse: ${wrong.slice(0, 60)}`);
      const lang = db.get<{ lang: string | null }>('SELECT lang FROM users WHERE id = ?', ctx.user!.id)?.lang || contentLang(app, ctx.locationId);
      const title = (ctx.body?.title ? str(ctx.body.title, 'Titel', { max: 80 }).trim() : '') || (TITLE[lang] ?? TITLE.en);
      const start = new Date(at).toISOString();
      const agenda = agendaLines(String(ctx.body?.agenda ?? '')).join('\n');
      return { id: newId(), location_id: meetingLocation(ctx, ch), channel_id: ch.id, message_id: null, title, guest_token: randomBytes(18).toString('base64url'), guests: invitees.length || ctx.body?.guests ? 1 : 0, started_by: ctx.user!.id, started_by_name: ctx.user!.name, started_at: start, ended_at: null, scheduled_at: start, duration_min: duration, invitees: JSON.stringify(invitees), reminded_at: null, opened_at: null, agenda };
    };

    /** The invitation e-mail exactly as the guests will get it (nothing is saved or sent). */
    router.post('/api/team-chat/channels/:id/meetings/preview', 'location', (ctx) => {
      if (!ctx.user) throw bad('Nur mit Login.');
      const { ch } = loadChannel(app, ctx, ctx.params.id, 'member');
      const m = planOf(ctx, ch);
      const { subject, html } = inviteMail(m, `${app.baseUrl()}/app/join/…`, false, true);
      return { subject, html, to: JSON.parse(m.invitees || '[]') as string[] };
    });

    router.post('/api/team-chat/channels/:id/meetings/schedule', 'location', async (ctx) => {
      if (!ctx.user) throw bad('Nur mit Login.');
      const { ch, role } = loadChannel(app, ctx, ctx.params.id, 'member');
      const m = planOf(ctx, ch);
      const lang = db.get<{ lang: string | null }>('SELECT lang FROM users WHERE id = ?', ctx.user.id)?.lang || contentLang(app, ctx.locationId);
      db.insert('teamchat_meetings', m);
      const posted = postMessage(app, ctx, ch, { body: `📅 ${m.title} – ${whenText(m, lang)}`, meta: { meeting: { id: m.id, title: m.title, ended_at: null, scheduled_at: m.scheduled_at, duration_min: m.duration_min, started_by: m.started_by, agenda: agendaOf(m) } }, raw: true });
      db.run('UPDATE teamchat_meetings SET message_id = ? WHERE id = ?', posted.row.id, m.id);
      notifyMessage(app, ctx, ch, posted.row, posted.mentioned);
      const mail = await mailInvitees(m);
      return { ...out(ctx, { ...m, message_id: posted.row.id }, role), mail };
    });

    /** Call off a planned meeting nobody has joined yet (the guests get a cancellation). */
    router.post('/api/team-chat/meetings/:id/cancel', 'location', async (ctx) => {
      const { m, role } = access(ctx, ctx.params.id);
      if (!canRun(ctx, m, role)) throw new HttpError(403, 'Das darf nur, wer die Besprechung gestartet hat.');
      if (m.ended_at) throw new HttpError(409, 'Diese Besprechung ist schon beendet.');
      if (m.opened_at) throw new HttpError(409, 'Die Besprechung läuft schon – beende sie im Raum.');
      endMeeting(m, { cancelled: true });
      await mailInvitees(getMeeting(m.id)!, true);
      return out(ctx, getMeeting(m.id)!, role);
    });

    /** The meeting for your calendar (Google, Outlook, Apple). */
    router.get('/api/team-chat/meetings/:id/ics', 'location', (ctx) => {
      const { m } = access(ctx, ctx.params.id);
      const r = text(icsOf(m, `${app.baseUrl()}/app/team-chat/meet/${m.id}`), 'text/calendar; charset=utf-8');
      r.headers['content-disposition'] = 'attachment; filename="meeting.ics"';
      return r;
    });

    router.post('/api/team-chat/meetings/:id/ticket', 'location', (ctx) => {
      if (!ctx.user) throw bad('Nur mit Login.');
      const { m, role } = access(ctx, ctx.params.id);
      if (m.ended_at) throw new HttpError(409, 'Diese Besprechung ist schon beendet.');
      return issue(m, ctx.user.name, ctx.user.id, false, canRun(ctx, m, role));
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
      return { title: m.title, host: m.started_by_name, company: loc?.name ?? '', ended: !!m.ended_at, recording: !!rooms.get(m.id)?.rec, people: m.ended_at ? 0 : (rooms.get(m.id)?.peers.size ?? 0), max_people: MAX_PEERS, scheduled_at: m.opened_at ? null : (m.scheduled_at ?? null), duration_min: m.duration_min ?? 30 };
    });
    router.get('/api/public/meet/:token/ics', 'public', (ctx) => {
      const m = byToken(ctx.params.token);
      const r = text(icsOf(m, guestUrl(m)), 'text/calendar; charset=utf-8');
      r.headers['content-disposition'] = 'attachment; filename="meeting.ics"';
      return r;
    });
    router.post('/api/public/meet/:token/ticket', 'public', (ctx) => {
      const m = byToken(ctx.params.token);
      if (m.ended_at) throw new HttpError(409, 'Diese Besprechung ist schon beendet.');
      const name = str(ctx.body?.name, 'Name', { max: 60 }).trim();
      if (!name) throw bad('Bitte gib deinen Namen ein.');
      const company = str(ctx.body?.company, 'Firma', { max: 60 }).replace(/\s+/g, ' ').trim();
      // their own picture and company logo, if they added them (made small in the browser first)
      const pics = { avatar: guestPic(ctx.body?.avatar), logo: guestPic(ctx.body?.logo) };
      return issue(m, name, null, true, false, company, pics);
    });
    // "Fill in from website" for guests: the logo found on their company's site (a few tries per meeting and minute)
    const logoLooks = new Map<string, number[]>();
    router.post('/api/public/meet/:token/logo-from-site', 'public', async (ctx) => {
      const m = byToken(ctx.params.token);
      if (m.ended_at) throw new HttpError(409, 'Diese Besprechung ist schon beendet.');
      const now = Date.now();
      const recent = (logoLooks.get(m.id) ?? []).filter((t) => now - t < 60_000);
      if (recent.length >= 20) throw new HttpError(429, 'Zu viele Versuche – bitte in einer Minute noch einmal.');
      logoLooks.set(m.id, [...recent, now]);
      if (logoLooks.size > 2000) logoLooks.clear();
      if (!siteUrl(ctx.body?.url)) throw bad('Bitte gib eine Web-Adresse ein, z. B. muster-gmbh.de');
      const logo = await findSiteLogo(ctx.body?.url);
      if (!logo) throw notFound('Auf dieser Website wurde kein Logo gefunden – lade es bitte selbst hoch.');
      return logo;
    });

    /** May this person come in now? (full, locked, removed) – checked for the ticket and again at the socket. */
    const admission = (m: Meeting, t: { name: string; userId: string | null; host: boolean }) => {
      const room = rooms.get(m.id);
      if (room?.banned.has(banKey(t))) return 'Du wurdest aus dieser Besprechung entfernt.';
      if (room?.locked && !t.host) return 'Die Besprechung ist gesperrt – es kommt gerade niemand Neues hinein.';
      if ((room?.peers.size ?? 0) >= MAX_PEERS) return 'Die Besprechung ist voll.';
      return '';
    };
    const GUEST_PIC_BYTES = 300 * 1024;
    const guestPic = (data: unknown): GuestPic | undefined => {
      if (data == null || data === '') return undefined;
      const mm = String(data).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!mm) throw bad('Erlaubt sind Bilder als JPG, PNG oder WebP.');
      const buf = Buffer.from(mm[2], 'base64');
      if (!buf.length || buf.length > GUEST_PIC_BYTES || !contentMatches(mm[1], buf)) throw bad('Das Bild ist zu groß oder beschädigt.');
      return { buf, mime: mm[1], v: randomBytes(6).toString('base64url') };
    };
    const issue = (m: Meeting, name: string, userId: string | null, guest: boolean, host: boolean, company?: string, pics?: Ticket['pics']) => {
      const no = admission(m, { name, userId, host });
      if (no) throw new HttpError(409, no);
      for (const [k, v] of tickets) if (v.exp < Date.now()) tickets.delete(k);
      if (tickets.size > 5000) throw new HttpError(503, 'Gerade zu viele Anfragen – bitte gleich noch einmal.');
      const t = randomBytes(24).toString('base64url');
      tickets.set(t, { meeting: m.id, name, userId, guest, host, exp: Date.now() + TICKET_MS, company, pics });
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
      if (admission(m, t)) return refuse(socket, 409, 'Not admitted'), true;
      if (!m.opened_at) {
        // a planned meeting starts when the first person comes in (early is fine)
        m.opened_at = now();
        db.run('UPDATE teamchat_meetings SET opened_at = ? WHERE id = ? AND opened_at IS NULL', m.opened_at, m.id);
        updateCard(m, { opened: true });
      }
      const ws = acceptWebSocket(req, socket, head, { maxPayload: 64 * 1024, idleMs: 120_000 });
      if (!ws) return true;
      if (room.lobby && t.guest) wait(m, room, ws, t);
      else enter(m, room, ws, t);
      return true;
    };
    app.services.upgradeHandlers = [...(app.services.upgradeHandlers ?? []), upgrade];

    const send = (p: { ws: ServerWs }, o: unknown) => p.ws.send(JSON.stringify(o));
    const hosts = (room: Room) => [...room.peers.values()].filter((p) => p.host);
    const waitingList = (room: Room) => [...room.waiting.values()].map((w) => ({ id: w.id, name: w.name, since: w.since }));
    const roomState = (room: Room) => ({ type: 'room', locked: room.locked, lobby: room.lobby, rec: room.rec ? { by: room.rec.by, since: room.rec.since } : null });

    /** A guest while the lobby is on: waits until a host lets them in (or not). */
    const wait = (m: Meeting, room: Room, ws: ServerWs, t: Ticket) => {
      const w: Waiting = { id: newId(), name: t.name, guest: t.guest, ws, t, since: now() };
      room.waiting.set(w.id, w);
      send(w, { type: 'waiting', title: m.title });
      for (const h of hosts(room)) send(h, { type: 'knock', waiting: waitingList(room), name: w.name });
      const gone = () => {
        if (!room.waiting.delete(w.id)) return;
        for (const h of hosts(room)) send(h, { type: 'knock', waiting: waitingList(room) });
      };
      ws.on('close', gone);
      ws.on('error', gone);
    };
    const admit = (m: Meeting, room: Room, id: string) => {
      const w = room.waiting.get(id);
      if (!w) return;
      room.waiting.delete(id);
      if (room.peers.size >= MAX_PEERS) {
        send(w, { type: 'denied', full: true });
        w.ws.close(1000, 'full');
      } else enter(m, room, w.ws, w.t);
      for (const h of hosts(room)) send(h, { type: 'knock', waiting: waitingList(room) });
    };

    const enter = (m: Meeting, room: Room, ws: ServerWs, t: Ticket) => {
      const me: Peer = { id: newId(), name: t.name, userId: t.userId, guest: t.guest, host: t.host, ws, mic: true, cam: true, screen: false, hand: 0, key: randomBytes(18).toString('base64url'), files: 0, reactedAt: 0, avatar: null, company: t.userId ? companyOf(db, t.userId) : (t.company ?? ''), logo: null };
      // the profile picture, through the meeting (guests have no login): only while this person is in this room
      const pic = me.userId ? avatarOf(db, app.config.dataDir, me.userId) : null;
      if (pic) me.avatar = `/api/public/meet/avatar/${m.id}/${me.userId}?v=${pic.v}`;
      const logo = me.userId ? companyLogoOf(db, app.config.dataDir, me.userId) : null;
      if (logo) me.logo = `/api/public/meet/logo/${m.id}/${me.userId}?v=${logo.v}`;
      if (!me.userId && t.pics) {
        me.pics = t.pics;
        if (t.pics.avatar) me.avatar = `/api/public/meet/guest-pic/${m.id}/${me.id}/avatar?v=${t.pics.avatar.v}`;
        if (t.pics.logo) me.logo = `/api/public/meet/guest-pic/${m.id}/${me.id}/logo?v=${t.pics.logo.v}`;
      }
      const others = () => [...room.peers.values()].filter((p) => p.id !== me.id);
      const everyone = (o: unknown) => {
        for (const p of room.peers.values()) send(p, o);
      };
      send(me, { type: 'welcome', you: card(me), key: me.key, peers: [...room.peers.values()].map(card), ice: iceServers(), chat: room.chat.slice(-50), title: m.title, room: roomState(room), waiting: me.host ? waitingList(room) : [] });
      everyone({ type: 'join', peer: card(me) });
      room.peers.set(me.id, me);
      keys.set(me.key, { meeting: m.id, peer: me.id });
      room.peak = Math.max(room.peak, room.peers.size);
      updateCard(m, { people: room.peers.size });
      const control = (to: Peer, action: string) => {
        if (to.id === me.id) return;
        if (action === 'mute') to.mic = false;
        if (action === 'cam-off') to.cam = false;
        if (action === 'lower-hand') to.hand = 0;
        if (action === 'remove') {
          room.banned.add(banKey(to));
          send(to, { type: 'removed', by: me.name });
          to.ws.close(1000, 'removed');
          return;
        }
        send(to, { type: 'control', action, by: me.name });
        if (action !== 'ask-unmute') everyone({ type: 'state', ...card(to) });
      };
      ws.on('message', (raw, isBinary) => {
        if (isBinary) return;
        let msg: any;
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (msg?.type === 'ping') {
          // the heartbeat of a quiet meeting (keeps the line from timing out); answered so the browser side stays busy too
          send(me, { type: 'pong' });
        } else if (msg?.type === 'signal' && typeof msg.to === 'string') {
          const to = room.peers.get(msg.to);
          if (to && to !== me) send(to, { type: 'signal', from: me.id, data: msg.data });
        } else if (msg?.type === 'chat' && typeof msg.text === 'string') {
          const text = msg.text.replace(/\u0000/g, '').trim().slice(0, 1000);
          if (!text) return;
          const line = { from: me.id, name: me.name, text, at: now() };
          room.chat.push(line);
          if (room.chat.length > CHAT_KEPT) room.chat.splice(0, room.chat.length - CHAT_KEPT);
          everyone({ type: 'chat', ...line });
        } else if (msg?.type === 'state') {
          me.mic = !!msg.mic;
          me.cam = !!msg.cam;
          me.screen = !!msg.screen;
          for (const p of others()) send(p, { type: 'state', ...card(me) });
        } else if (msg?.type === 'hand') {
          me.hand = msg.up ? Date.now() : 0;
          everyone({ type: 'state', ...card(me) });
        } else if (msg?.type === 'react' && REACTIONS.includes(msg.emoji)) {
          if (Date.now() - me.reactedAt < 300) return;
          me.reactedAt = Date.now();
          everyone({ type: 'react', from: me.id, emoji: msg.emoji });
        } else if (!me.host) {
          // everything below is for hosts only
        } else if (msg?.type === 'control' && typeof msg.action === 'string') {
          if (msg.action === 'mute-all') for (const p of others()) control(p, 'mute');
          else if (['mute', 'cam-off', 'ask-unmute', 'lower-hand', 'remove'].includes(msg.action)) {
            const to = room.peers.get(String(msg.to));
            if (to) control(to, msg.action);
          }
        } else if (msg?.type === 'room') {
          if (typeof msg.locked === 'boolean') room.locked = msg.locked;
          if (typeof msg.lobby === 'boolean') room.lobby = msg.lobby;
          // lobby off: whoever waits comes in
          if (!room.lobby) for (const id of [...room.waiting.keys()]) admit(m, room, id);
          everyone(roomState(room));
        } else if (msg?.type === 'admit' && typeof msg.id === 'string') {
          admit(m, room, msg.id);
        } else if (msg?.type === 'deny' && typeof msg.id === 'string') {
          const w = room.waiting.get(msg.id);
          if (w) {
            send(w, { type: 'denied' });
            w.ws.close(1000, 'denied');
          }
        }
      });
      const leave = () => {
        if (!room.peers.delete(me.id)) return;
        keys.delete(me.key);
        everyone({ type: 'leave', id: me.id });
        if (!room.peers.size) room.emptySince = Date.now();
        for (const fn of onLeave) fn(m.id, me.userId);
        const now_ = getMeeting(m.id);
        if (now_ && !now_.ended_at) updateCard(now_, { people: room.peers.size });
      };
      ws.on('close', leave);
      ws.on('error', leave);
    };

    // --- files shared in the room -------------------------------------------------------------------------------------
    // The person proves they are in the room with their room key; the file is saved in the conversation (it stays in its
    // Files, team members find it later) and gets a link that works for everyone in the room while the meeting runs.
    app.services.bodyLimits = [...(app.services.bodyLimits ?? []), { match: (method: string, path: string) => method === 'POST' && path === '/api/public/meet/files', bytes: 12 * 1024 * 1024 }];
    // A video or sound file comes as raw bytes (?key=&name=, its type in content-type), up to 100 MB – read only for
    // someone who is in a meeting right now (their room key), so nobody else can make the server take 100 MB.
    const prevRaw = app.services.rawBodyLimit;
    app.services.rawBodyLimit = (method: string, path: string, req: any, cookies: Record<string, string>): number | undefined => {
      if (method !== 'POST' || path !== '/api/public/meet/files' || !/^(video|audio)\//.test(String(req.headers['content-type'] ?? ''))) return prevRaw?.(method, path, req, cookies);
      const key = new URL(String(req.url ?? ''), 'http://x').searchParams.get('key') ?? '';
      const where = keys.get(key);
      return where && rooms.get(where.meeting)?.peers.has(where.peer) ? LIMITS.mediaBytes + 1024 : undefined;
    };
    router.post('/api/public/meet/files', 'public', (ctx) => {
      const where = keys.get(String(ctx.body?.key ?? ctx.query.get('key') ?? ''));
      const room = where && rooms.get(where.meeting);
      const me = room?.peers.get(where!.peer);
      const m = where && getMeeting(where.meeting);
      if (!where || !room || !me || !m || m.ended_at) throw new HttpError(403, 'Du bist nicht (mehr) in dieser Besprechung.');
      if (me.files >= FILES_PER_PERSON) throw new HttpError(429, 'Höchstens 20 Dateien pro Person und Besprechung.');
      const ch = db.get<ChannelRow>('SELECT * FROM teamchat_channels WHERE id = ?', m.channel_id);
      if (!ch || ch.archived_at) throw new HttpError(409, 'Dieser Kanal ist archiviert');
      const f = ctx.rawBuffer ? saveFile(app, ctx, ch, { name: ctx.query.get('name'), raw: ctx.rawBuffer, mime: ctx.req.headers['content-type'] }) : saveFile(app, ctx, ch, { name: ctx.body?.name, data: ctx.body?.data });
      me.files++;
      const lang = contentLang(app, m.location_id);
      const posted = postMessage(app, ctx, ch, { body: '', fileIds: [f.id], as: { id: me.userId, name: me.guest ? `${me.name} (${GUEST_WORD[lang] ?? GUEST_WORD.en})` : me.name }, kind: 'user', quiet: true, meta: { meeting_file: m.id } });
      void posted;
      const fk = randomBytes(18).toString('base64url');
      room.files.set(fk, f.id);
      const line: ChatLine = { from: me.id, name: me.name, text: '', at: now(), file: { name: f.name, mime: f.mime, size: f.size, image: f.image, url: `/api/public/meet/f/${fk}` } };
      room.chat.push(line);
      if (room.chat.length > CHAT_KEPT) room.chat.splice(0, room.chat.length - CHAT_KEPT);
      for (const p of room.peers.values()) send(p, { type: 'chat', ...line });
      return { ok: true, file: line.file };
    });
    router.get('/api/public/meet/f/:key', 'public', (ctx): RawResult => {
      let fid: string | undefined;
      for (const r of rooms.values()) if ((fid = r.files.get(ctx.params.key))) break;
      const f = fid ? db.get<any>('SELECT * FROM teamchat_files WHERE id = ?', fid) : undefined;
      const p = f && filePath(app, f.file);
      if (!f || !p) throw notFound('Datei nicht gefunden – nach der Besprechung liegt sie im Chat unter Dateien.');
      const image = /^image\/(png|jpeg|gif|webp)$/.test(f.mime);
      if (MEDIA_TYPES.test(f.mime))
        return rangedFile(p, ctx.req.headers.range, {
          'content-type': f.mime,
          'content-disposition': `${ctx.query.get('download') === '1' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
          'cache-control': 'private, max-age=3600',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "sandbox; default-src 'none'",
        });
      return {
        __raw: true,
        status: 200,
        headers: {
          'content-type': f.mime,
          'content-disposition': `${image && ctx.query.get('download') !== '1' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
          'cache-control': 'private, max-age=3600',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
        },
        body: readFileSync(p),
      };
    });

    // the profile pictures of the people in a running meeting – for everyone in it, guests too, nothing else
    router.get('/api/public/meet/avatar/:meeting/:user', 'public', (ctx): RawResult => {
      const room = rooms.get(ctx.params.meeting);
      const inRoom = room && [...room.peers.values()].some((p) => p.userId === ctx.params.user);
      const pic = inRoom ? avatarOf(db, app.config.dataDir, ctx.params.user) : null;
      if (!pic) throw notFound('Kein Profilbild');
      return avatarResponse(pic, 'private, max-age=3600');
    });
    // a guest's picture or logo – only while they are in the room
    router.get('/api/public/meet/guest-pic/:meeting/:peer/:kind', 'public', (ctx): RawResult => {
      const peer = rooms.get(ctx.params.meeting)?.peers.get(ctx.params.peer);
      const pic = ctx.params.kind === 'avatar' ? peer?.pics?.avatar : ctx.params.kind === 'logo' ? peer?.pics?.logo : undefined;
      if (!pic) throw notFound('Kein Bild');
      return { __raw: true, status: 200, headers: { 'content-type': pic.mime, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" }, body: pic.buf };
    });
    /** The host's company logo for the invitation e-mail (whoever has the meeting's guest link may see it). */
    router.get('/api/public/meet/:token/host-logo', 'public', (ctx): RawResult => {
      const m = db.get<Meeting>('SELECT * FROM teamchat_meetings WHERE guest_token = ?', ctx.params.token);
      const logo = m ? companyLogoOf(db, app.config.dataDir, m.started_by) : null;
      if (!logo) throw notFound('Kein Logo');
      return avatarResponse(logo, 'public, max-age=86400');
    });

    router.get('/api/public/meet/logo/:meeting/:user', 'public', (ctx): RawResult => {
      const room = rooms.get(ctx.params.meeting);
      const inRoom = room && [...room.peers.values()].some((p) => p.userId === ctx.params.user);
      const logo = inRoom ? companyLogoOf(db, app.config.dataDir, ctx.params.user) : null;
      if (!logo) throw notFound('Kein Logo');
      return avatarResponse(logo, 'private, max-age=3600');
    });

    // --- the team's meeting backgrounds ----------------------------------------------------------------------------------
    // Pictures to put behind you in a video call, shared by everyone in the sub-account – still pictures, or moving ones (a short
    // MP4/WebM loop or an animated GIF). The blur and the cut-out happen in the browser (web/src/meet/background.ts); the server
    // only keeps the files.
    type Bg = { id: string; location_id: string | null; name: string; file: string; mime: string; size: number; uploaded_by: string; uploaded_by_name: string; created_at: string };
    const bgDir = join(app.config.dataDir, 'meet-backgrounds');
    const bgOut = (ctx: Ctx, b: Bg) => ({ id: b.id, name: b.name, url: `/api/team-chat/backgrounds/${b.id}/file?locationId=${encodeURIComponent(ctx.locationId ?? '')}`, by: b.uploaded_by_name, mine: b.uploaded_by === ctx.user?.id, can_delete: b.uploaded_by === ctx.user?.id || ctx.user?.role === 'admin', created_at: b.created_at, motion: BG_TYPES[b.mime]?.motion ?? null });
    const bgOf = (ctx: Ctx, id: string) => {
      const b = db.get<Bg>('SELECT * FROM teamchat_meet_backgrounds WHERE id = ? AND location_id IS ?', String(id), ctx.locationId ?? null);
      if (!b) throw notFound('Hintergrund nicht gefunden');
      return b;
    };
    app.services.bodyLimits = [...(app.services.bodyLimits ?? []), { match: (method: string, path: string) => method === 'POST' && path === '/api/team-chat/backgrounds', bytes: 21 * 1024 * 1024 }];
    router.get('/api/team-chat/backgrounds', 'location', (ctx) => ({
      items: db.all<Bg>('SELECT * FROM teamchat_meet_backgrounds WHERE location_id IS ? ORDER BY created_at DESC', ctx.locationId ?? null).map((b) => bgOut(ctx, b)),
    }));
    router.post('/api/team-chat/backgrounds', 'location', (ctx) => {
      if (!ctx.user) throw bad('Nur mit Login.');
      const loc = ctx.locationId ?? null;
      if ((db.get<{ n: number }>('SELECT COUNT(*) AS n FROM teamchat_meet_backgrounds WHERE location_id IS ?', loc)?.n ?? 0) >= BG_MAX) throw bad('Höchstens 60 Hintergründe – lösche zuerst einen.');
      const name = String(ctx.body?.name ?? '').replace(/[\\/\u0000-\u001f]+/g, '_').replace(/\.(jpe?g|png|webp|gif|mp4|m4v|mov|webm)$/i, '').trim().slice(0, 80) || 'Hintergrund';
      const mm = String(ctx.body?.data ?? '').match(/^data:((?:image|video)\/[\w.+-]+);base64,(.+)$/);
      const type = mm ? BG_TYPES[mm[1]] : undefined;
      if (!mm || !type) throw bad('Erlaubt sind Bilder (JPG, PNG, WebP), animierte GIFs und kurze Videos (MP4, WebM).');
      const buf = Buffer.from(mm[2], 'base64');
      if (!buf.length || !type.ok(buf)) throw bad('Dateiinhalt passt nicht zum Dateityp');
      if (!type.motion && buf.length > BG_BYTES) throw bad('Bild größer als 3 MB');
      if (type.motion && buf.length > BG_MOTION_BYTES) throw bad('Video oder GIF größer als 15 MB – bitte kürzer oder kleiner speichern.');
      mkdirSync(bgDir, { recursive: true });
      const id = newId();
      const file = `${id}.${type.ext}`;
      writeFileSync(join(bgDir, file), buf);
      const b: Bg = { id, location_id: loc, name, file, mime: mm[1], size: buf.length, uploaded_by: ctx.user.id, uploaded_by_name: ctx.user.name ?? '', created_at: now() };
      db.insert('teamchat_meet_backgrounds', b);
      return bgOut(ctx, b);
    });
    router.delete('/api/team-chat/backgrounds/:id', 'location', (ctx) => {
      const b = bgOf(ctx, ctx.params.id);
      if (b.uploaded_by !== ctx.user?.id && ctx.user?.role !== 'admin') throw new HttpError(403, 'Nur wer das Bild hochgeladen hat (oder ein Admin) kann es löschen.');
      db.run('DELETE FROM teamchat_meet_backgrounds WHERE id = ?', b.id);
      const p = join(bgDir, b.file);
      if (existsSync(p)) unlinkSync(p);
      return { ok: true };
    });
    router.get('/api/team-chat/backgrounds/:id/file', 'location', (ctx): RawResult => {
      const b = bgOf(ctx, ctx.params.id);
      const p = join(bgDir, b.file);
      if (!existsSync(p)) throw notFound('Hintergrund nicht gefunden');
      const headers: Record<string, string> = { 'content-type': b.mime, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" };
      if (BG_TYPES[b.mime]?.motion !== 'video') return { __raw: true, status: 200, headers, body: readFileSync(p) };
      // videos in parts (Range), as Safari asks for them
      const size = statSync(p).size;
      headers['accept-ranges'] = 'bytes';
      const wanted = ctx.req.headers.range;
      const range = parseRange(wanted, size);
      if (wanted && !range) return { __raw: true, status: 416, headers: { ...headers, 'content-range': `bytes */${size}` }, body: '' };
      if (range) return { __raw: true, status: 206, headers: { ...headers, 'content-range': `bytes ${range.start}-${range.end}/${size}`, 'content-length': String(range.end - range.start + 1) }, body: createReadStream(p, range) };
      return { __raw: true, status: 200, headers: { ...headers, 'content-length': String(size) }, body: createReadStream(p) };
    });

    const api: MeetApi = {
      rooms,
      endMeeting: (id: string) => getMeeting(id) && endMeeting(getMeeting(id)!),
      getMeeting,
      access: (ctx, meetingId) => {
        const { m, ch, role } = access(ctx, meetingId);
        return { m, ch, role, canRun: canRun(ctx, m, role) };
      },
      setRec: (meetingId, rec) => {
        const room = rooms.get(meetingId);
        if (!room) return;
        room.rec = rec;
        for (const p of room.peers.values()) send(p, roomState(room));
      },
      onLeave,
      onEnd,
    };
    app.services.teamchatMeet = api;
  },
};
