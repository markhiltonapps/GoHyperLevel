import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Module } from '../core/app.js';
import type { Param } from '../core/db.js';
import { HttpError, bad, notFound, type Ctx, type RawResult } from '../core/http.js';
import { id as newId, now } from '../core/util.js';
import { contentLang } from '../i18n/content-lang.js';
import { errorText } from '../i18n/errors-en.js';
import { isMeetingKind, kindInstructions, type MeetingKind } from '../services/meeting-kinds.js';
import { channelLabel, indexMessage, messageOut, postMessage, publish, visibleChannels, type ChannelRow, type MessageRow } from '../services/teamchat-store.js';
import { MAX_STT_BYTES, transcribe } from '../services/voice-engine.js';
import type { MeetApi } from './teamchat-meet.js';

/**
 * Meeting recordings (docs/team-chat.md#recording): a host records a meeting in the Team-Chat; afterwards the team gets the
 * video, a transcript and an AI summary with decisions and action items, posted in the conversation.
 *
 * The recording happens in the host's browser (web/src/meet/recorder.ts): it draws everyone's picture into one video and
 * mixes everyone's sound, and sends the result here in pieces while the meeting runs – so little is lost when the tab
 * closes. Besides the video it sends the sound alone in parts of up to 10 minutes; those parts are what the sub-account's
 * speech provider transcribes (KI-Anbieter → Transkription, e.g. Gemini). The summary comes from the AI assistant.
 * Everyone in the room sees that it is recorded (a red sign, a note when it starts), guests already on the join page.
 *
 *   POST   /api/team-chat/meetings/:id/recording      location – start (hosts in the room); {id}
 *   POST   /api/team-chat/recordings/:id/video?seq=N  location – the next piece of the video (raw bytes, in order)
 *   POST   /api/team-chat/recordings/:id/audio?part=N&start=S  location – a sound part (raw bytes; S = second it starts at)
 *   POST   /api/team-chat/recordings/:id/stop         location – the recording stops (the sign goes away for everyone)
 *   POST   /api/team-chat/recordings/:id/finish       location – all pieces are here: transcribe and summarise
 *   GET    /api/team-chat/recordings/:id              location – details, transcript, summary (who can read the conversation)
 *   GET    /api/team-chat/meetings/:id/recordings     location – the meeting's recordings {id, status, mine} (the screen after it)
 *   GET    /api/team-chat/recording-search?q=&kind=&from=&to=&limit=&offset=  location – search recordings: notes and the passages where the words were said (the assistant: ghl_meeting_search)
 *   GET    /api/team-chat/recordings/:id/video        location – the video (ranges for seeking)
 *   GET    /api/team-chat/recordings/:id/transcript.txt location – notes and transcript as a text file
 *   POST   /api/team-chat/recordings/:id/retry        location – transcribe and summarise again (after an error)
 *   POST   /api/team-chat/recordings/:id/summary      location – write the summary again for another meeting type {kind}
 *                                                      (the transcript stays; same people as retry)
 *   DELETE /api/team-chat/recordings/:id              location – whoever recorded it, the conversation's owner or an admin
 *   GET    /api/team-chat/meetings?q=&kind=&recorded=1&before=  location – past meetings in the conversations the caller
 *                                                      can read, newest first, with their recordings (the Meetings tab)
 *
 * The meeting type (docs/team-chat.md#meeting-types, server/services/meeting-kinds.ts) is picked when the recording starts
 * ({kind} on the start request, default "general") and decides what the summary looks at: a job interview gets strengths,
 * concerns and a recommendation, a sales call needs, objections and next steps …
 *
 * Storage: data/meet-recordings/<id>/. A recording stops at 3 hours or 3 GB, and is refused when the disk has less than
 * 1 GB free (PGHL_MEET_REC_MIN_FREE_MB) – the database lives on the same disk. Videos older than PGHL_MEET_REC_DAYS
 * (default 90) are deleted; transcript and summary stay.
 */

export const REC_MAX_MS = 3 * 3600_000;
export const REC_MAX_BYTES = 3 * 1024 ** 3;
const PIECE_BYTES = 16 * 1024 * 1024;
/** Pieces stop coming: the recording is finished by itself after this long. */
const QUIET_MS = 3 * 60_000;

type Status = 'recording' | 'uploading' | 'processing' | 'ready' | 'failed';
type RecRow = {
  id: string;
  location_id: string | null;
  meeting_id: string;
  channel_id: string;
  message_id: string | null;
  title: string;
  started_by: string;
  started_by_name: string;
  started_at: string;
  stopped_at: string | null;
  duration_sec: number;
  status: Status;
  video_mime: string;
  video_bytes: number;
  video_seq: number;
  video_deleted: number;
  audio_parts: string;
  last_piece_at: string;
  transcript: string;
  summary: string;
  error: string;
  created_at: string;
  kind: MeetingKind;
};
type Part = { n: number; start: number; file: string; bytes: number };
export type Summary = { summary: string; decisions: string[]; action_items: { owner: string; task: string }[]; topics: string[]; sections: { title: string; items: string[] }[] };

const SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    decisions: { type: 'array', items: { type: 'string' } },
    action_items: { type: 'array', items: { type: 'object', properties: { owner: { type: 'string' }, task: { type: 'string' } }, required: ['owner', 'task'], additionalProperties: false } },
    topics: { type: 'array', items: { type: 'string' } },
    sections: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, items: { type: 'array', items: { type: 'string' } } }, required: ['title', 'items'], additionalProperties: false } },
  },
  required: ['summary', 'decisions', 'action_items', 'topics', 'sections'],
  additionalProperties: false,
};

const LANG_NAME: Record<string, string> = { en: 'English', de: 'German', es: 'Spanish' };
/** The words of the message posted in the conversation, in the sub-account's language. */
const WORDS: Record<string, { rec: string; working: string; notes: string; decisions: string; actions: string; failed: string; noAi: string; noSum: string }> = {
  en: { rec: 'Recording', working: 'Transcript and summary are being written …', notes: 'Meeting notes', decisions: 'Decisions', actions: 'Action items', failed: 'The transcript could not be written', noAi: 'Transcript ready – no AI summary (the AI assistant is not set up).', noSum: 'Transcript ready – the summary could not be written. Open the recording to try again.' },
  de: { rec: 'Aufnahme', working: 'Transkript und Zusammenfassung werden erstellt …', notes: 'Besprechungsnotizen', decisions: 'Entscheidungen', actions: 'Aufgaben', failed: 'Das Transkript konnte nicht erstellt werden', noAi: 'Transkript fertig – keine KI-Zusammenfassung (der KI-Assistent ist nicht eingerichtet).', noSum: 'Transkript fertig – die Zusammenfassung konnte nicht geschrieben werden. Öffne die Aufnahme, um es noch einmal zu versuchen.' },
  es: { rec: 'Grabación', working: 'Se están escribiendo la transcripción y el resumen …', notes: 'Notas de la reunión', decisions: 'Decisiones', actions: 'Tareas', failed: 'No se pudo escribir la transcripción', noAi: 'Transcripción lista; sin resumen de IA (el asistente de IA no está configurado).', noSum: 'Transcripción lista; no se pudo escribir el resumen. Abre la grabación para intentarlo de nuevo.' },
};

export const clock = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

/** "[0:00] …\n\n[10:00] …" from the transcribed parts. */
export const joinTranscript = (parts: { start: number; text: string }[]) =>
  parts
    .filter((p) => p.text.trim())
    .map((p) => `[${clock(p.start)}] ${p.text.trim()}`)
    .join('\n\n');

export function parseSummary(raw: string): Summary | null {
  try {
    const j = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
    const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, 30) : []);
    if (typeof j?.summary !== 'string' || !j.summary.trim()) return null;
    return {
      summary: j.summary.trim().slice(0, 4000),
      decisions: list(j.decisions),
      action_items: (Array.isArray(j.action_items) ? j.action_items : [])
        .map((a: any) => ({ owner: String(a?.owner ?? '').trim().slice(0, 80), task: String(a?.task ?? '').trim().slice(0, 400) }))
        .filter((a: { task: string }) => a.task)
        .slice(0, 30),
      topics: list(j.topics).slice(0, 12),
      // the meeting type's own sections (strengths, objections …); empty ones are left out
      sections: (Array.isArray(j.sections) ? j.sections : [])
        .map((x: any) => ({ title: String(x?.title ?? '').trim().slice(0, 80), items: list(x?.items).map((i) => i.slice(0, 600)) }))
        .filter((x: { title: string; items: string[] }) => x.title && x.items.length)
        .slice(0, 8),
    };
  } catch {
    return null;
  }
}

/** The message in the conversation: the summary, decisions and action items (or that they are on their way). */
export function notesText(lang: string, title: string, durationSec: number, status: Status, s: Summary | null, error = ''): string {
  const W = WORDS[lang] ?? WORDS.en;
  const head = `🔴 ${W.rec}: ${title}${durationSec ? ` (${clock(durationSec)})` : ''}`;
  if (status === 'recording') return head;
  if (status === 'uploading' || status === 'processing') return `${head}\n${W.working}`;
  if (status === 'failed') return `${head}\n${W.failed}${error ? `: ${error}` : '.'}`;
  if (!s) return `${head}\n${error ? W.noSum : W.noAi}`;
  const lines = [`📝 ${W.notes}: ${title} (${clock(durationSec)})`, '', s.summary];
  for (const sec of s.sections ?? []) lines.push('', `${sec.title}:`, ...sec.items.map((i) => `• ${i}`));
  if (s.decisions.length) lines.push('', `${W.decisions}:`, ...s.decisions.map((d) => `• ${d}`));
  if (s.action_items.length) lines.push('', `${W.actions}:`, ...s.action_items.map((a) => `• ${a.owner ? `${a.owner}: ` : ''}${a.task}`));
  return lines.join('\n').slice(0, 7900);
}

const isWebm = (b: Buffer) => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
const isMp4 = (b: Buffer) => b.subarray(4, 8).toString('latin1') === 'ftyp';
const isOgg = (b: Buffer) => b.subarray(0, 4).toString('latin1') === 'OggS';

export const teamchatMeetRecModule: Module = {
  name: 'teamchat-meet-rec',
  migrations: [
    [
      '001-init',
      `
      CREATE TABLE teamchat_meet_recordings (
        id TEXT PRIMARY KEY, location_id TEXT, meeting_id TEXT NOT NULL, channel_id TEXT NOT NULL REFERENCES teamchat_channels(id) ON DELETE CASCADE,
        message_id TEXT, title TEXT NOT NULL, started_by TEXT NOT NULL, started_by_name TEXT NOT NULL DEFAULT '',
        started_at TEXT NOT NULL, stopped_at TEXT, duration_sec INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL,
        video_mime TEXT NOT NULL DEFAULT '', video_bytes INTEGER NOT NULL DEFAULT 0, video_seq INTEGER NOT NULL DEFAULT 0,
        video_deleted INTEGER NOT NULL DEFAULT 0, audio_parts TEXT NOT NULL DEFAULT '[]', last_piece_at TEXT NOT NULL,
        transcript TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
      );
      CREATE INDEX teamchat_meet_recordings_meeting ON teamchat_meet_recordings(meeting_id);
      CREATE INDEX teamchat_meet_recordings_status ON teamchat_meet_recordings(status);
      `,
    ],
    [
      '002-kind',
      `
      ALTER TABLE teamchat_meet_recordings ADD COLUMN kind TEXT NOT NULL DEFAULT 'general';
      CREATE INDEX teamchat_meet_recordings_channel ON teamchat_meet_recordings(channel_id, started_at);
      `,
    ],
  ],
  register(app) {
    const { db, router } = app;
    const meet = () => app.services.teamchatMeet as MeetApi | undefined;
    const base = join(app.config.dataDir, 'meet-recordings');
    const dirOf = (id: string) => join(base, id.replace(/[^\w-]/g, ''));
    const get = (id: string) => db.get<RecRow>('SELECT * FROM teamchat_meet_recordings WHERE id = ?', String(id));
    const partsOf = (r: RecRow) => JSON.parse(r.audio_parts || '[]') as Part[];
    const minFree = () => Math.max(100, Number(process.env.PGHL_MEET_REC_MIN_FREE_MB) || 1024) * 1024 * 1024;
    const freeBytes = () => {
      try {
        mkdirSync(base, { recursive: true });
        const s = statfsSync(base);
        return Number(s.bavail) * Number(s.bsize);
      } catch {
        return Infinity;
      }
    };
    const sum = (r: RecRow): Summary | null => {
      if (!r.summary) return null;
      const s = JSON.parse(r.summary) as Summary;
      // summaries written before meeting types have no sections
      return { ...s, sections: s.sections ?? [] };
    };
    const elapsed = (r: RecRow) => Math.round(((r.stopped_at ? Date.parse(r.stopped_at) : Date.now()) - Date.parse(r.started_at)) / 1000);

    /** The message in the conversation follows the recording: on its way, then the notes. */
    const updateMessage = (r: RecRow) => {
      if (!r.message_id) return;
      const row = db.get<MessageRow>('SELECT * FROM teamchat_messages WHERE id = ?', r.message_id);
      const ch = db.get<ChannelRow>('SELECT * FROM teamchat_channels WHERE id = ?', r.channel_id);
      if (!row || !ch || row.deleted_at) return;
      const lang = contentLang(app, r.location_id);
      // the reason in the conversation's language (stored in German like every server message)
      const why = lang === 'en' ? errorText(r.error) : r.error;
      const body = notesText(lang, r.title, r.status === 'recording' ? 0 : r.duration_sec || elapsed(r), r.status, sum(r), why);
      const meta = { ...JSON.parse(row.meta || '{}'), recording: { id: r.id, status: r.status, duration_sec: r.duration_sec, video: !r.video_deleted && r.video_bytes > 0 } };
      db.run('UPDATE teamchat_messages SET body = ?, meta = ? WHERE id = ?', body, JSON.stringify(meta), row.id);
      // the notes can be found with the Team-Chat search
      indexMessage(app, { id: row.id, body, deleted_at: null });
      publish(app, ch, 'message-edit', messageOut(app, [db.get<MessageRow>('SELECT * FROM teamchat_messages WHERE id = ?', row.id)!])[0]);
    };

    /** The recording stops: the sign goes away for everyone; the pieces still on their way may come in. */
    const stop = (r: RecRow) => {
      if (r.status !== 'recording') return r;
      const at = now();
      db.run("UPDATE teamchat_meet_recordings SET status = 'uploading', stopped_at = ?, duration_sec = ?, last_piece_at = ? WHERE id = ? AND status = 'recording'", at, Math.round((Date.parse(at) - Date.parse(r.started_at)) / 1000), at, r.id);
      const room = meet()?.rooms.get(r.meeting_id);
      if (room?.rec?.id === r.id) meet()?.setRec(r.meeting_id, null);
      const fresh = get(r.id)!;
      updateMessage(fresh);
      return fresh;
    };

    /** Transcribe the sound parts, then the AI summary; the message in the conversation shows the result. */
    const running = new Set<string>();
    const aiProblem = (loc: string) => (app.services.aiReady ? (app.services.aiReady(loc) as string | null) : 'KI-Assistent fehlt');
    /**
     * The AI summary of a transcript, for the meeting type. `summary` null: no AI assistant (no `error`), or it failed
     * (`error` says why – shown on the recording page). Notes need no deep thinking: a low Denkstufe keeps a thinking
     * model (Gemini 2.5) from spending the answer's tokens on thinking, which cut the JSON off; one more try if the
     * answer is not readable.
     */
    const summarize = async (r: RecRow, transcript: string, kind: MeetingKind): Promise<{ summary: Summary | null; error?: string }> => {
      const loc = r.location_id;
      const aiRun = app.services.aiRun as ((i: Record<string, unknown>) => Promise<{ text: string }>) | undefined;
      if (!transcript || !loc || !aiRun || aiProblem(loc)) return { summary: null };
      const lang = contentLang(app, loc);
      let error = 'Die KI hat keine lesbare Zusammenfassung geliefert.';
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await aiRun({
            locationId: loc,
            purpose: 'summary',
            user: `<transcript title="${r.title.replace(/["<>]/g, "'")}">\n${transcript.slice(0, 120_000)}\n</transcript>\n\n${kindInstructions(kind, lang)} Write the notes in ${LANG_NAME[lang] ?? 'English'}: summary, decisions (what was agreed), action_items (owner = the person who will do it, by name when it is said, else empty; task = what, and by when if said), topics (a few words each), sections. Only what is in the transcript – nothing made up; a very short meeting gets a short summary and empty lists. Answer as JSON.`,
            schema: SUMMARY_SCHEMA,
            maxTokens: 8000,
            effort: 'low',
            timeoutMs: 180_000,
          });
          const summary = parseSummary(res.text);
          if (summary) return { summary };
        } catch (e) {
          /* logged by aiRun (Settings → AI usage); the transcript stays */
          error = String((e as Error).message || e).slice(0, 240);
          // the key, the budget or the plan: a second try would only fail the same way
          if ((e as { status?: number }).status === 409) break;
        }
      }
      return { summary: null, error: `Die Zusammenfassung konnte nicht geschrieben werden: ${error}` };
    };
    /** Only the summary again, for another meeting type – the transcript stays. The old summary stays when it fails. */
    const resummarize = async (id: string, kind: MeetingKind) => {
      if (running.has(id)) return;
      running.add(id);
      try {
        const r = get(id)!;
        const { summary, error } = await summarize(r, r.transcript, kind);
        if (summary) db.run("UPDATE teamchat_meet_recordings SET status = 'ready', summary = ?, kind = ?, error = '' WHERE id = ?", JSON.stringify(summary), kind, id);
        else db.run("UPDATE teamchat_meet_recordings SET status = 'ready', error = ? WHERE id = ?", error ?? 'Die Zusammenfassung konnte nicht neu geschrieben werden – versuche es noch einmal.', id);
        updateMessage(get(id)!);
      } finally {
        running.delete(id);
      }
    };
    const processRec = async (id: string) => {
      if (running.has(id)) return;
      running.add(id);
      try {
        db.run("UPDATE teamchat_meet_recordings SET status = 'processing', error = '' WHERE id = ?", id);
        let r = get(id)!;
        updateMessage(r);
        const loc = r.location_id;
        if (!loc) throw new Error('Kein Unterkonto');
        const parts = partsOf(r).sort((a, b) => a.n - b.n);
        if (r.transcript && !parts.some((p) => existsSync(join(dirOf(r.id), p.file)))) {
          // the sound is gone (old recording) or this was a summary rewrite cut off by a restart: the transcript stays
          const done = await summarize(r, r.transcript, r.kind);
          const summary = done.summary ?? sum(r);
          db.run("UPDATE teamchat_meet_recordings SET status = 'ready', summary = ?, error = ? WHERE id = ?", summary ? JSON.stringify(summary) : '', done.summary ? '' : (done.error ?? ''), id);
          updateMessage(get(id)!);
          return;
        }
        if (!parts.length) throw new Error('Kein Ton aufgenommen');
        const said: { start: number; text: string }[] = [];
        let firstError: unknown = null;
        for (const p of parts) {
          const file = join(dirOf(r.id), p.file);
          if (!existsSync(file)) continue;
          try {
            const heard = await transcribe(app, { locationId: loc, audio: readFileSync(file), hint: p.file });
            said.push({ start: p.start, text: heard.text });
          } catch (e) {
            // a missing or wrong connection fails the whole recording (with the reason); one part the provider
            // could not read (silence, a hiccup) is left out so the rest of the meeting still gets its transcript
            if (e instanceof HttpError) throw e;
            firstError ??= e;
          }
        }
        if (!said.length && firstError) throw firstError;
        const transcript = joinTranscript(said);
        db.run('UPDATE teamchat_meet_recordings SET transcript = ? WHERE id = ?', transcript, id);
        const { summary, error } = await summarize(r, transcript, r.kind);
        // the transcript is there either way; a summary that failed says why (and "Write summary" tries again)
        db.run("UPDATE teamchat_meet_recordings SET status = 'ready', summary = ?, error = ? WHERE id = ?", summary ? JSON.stringify(summary) : '', error ?? '', id);
        r = get(id)!;
        updateMessage(r);
        app.services.audit?.({ action: 'teamchat.recording.ready', actor: 'Besprechung', locationId: loc, entityId: id, route: 'recording', summary: r.title });
      } catch (e) {
        db.run("UPDATE teamchat_meet_recordings SET status = 'failed', error = ? WHERE id = ?", String((e as Error).message || e).slice(0, 300), id);
        const r = get(id);
        if (r) updateMessage(r);
      } finally {
        running.delete(id);
      }
    };

    // The person recording left without saying so (tab closed): the recording stops; it is finished once pieces stop coming.
    let hooked = false;
    const hook = () => {
      const m = meet();
      if (!m || hooked) return;
      hooked = true;
      m.onLeave.push((meetingId, userId) => {
        const rec = m.rooms.get(meetingId)?.rec;
        if (rec && rec.userId === userId) {
          const r = get(rec.id);
          if (r) stop(r);
        }
      });
      m.onEnd.push((meetingId) => {
        for (const r of db.all<RecRow>("SELECT * FROM teamchat_meet_recordings WHERE meeting_id = ? AND status = 'recording'", meetingId)) stop(r);
      });
    };
    hook();
    app.onTick(() => {
      hook();
      const t = Date.now();
      for (const r of db.all<RecRow>("SELECT * FROM teamchat_meet_recordings WHERE status IN ('recording', 'uploading')")) {
        if (r.status === 'recording' && (t - Date.parse(r.started_at) > REC_MAX_MS + 60_000 || t - Date.parse(r.last_piece_at) > QUIET_MS)) stop(r);
        else if (r.status === 'uploading' && t - Date.parse(r.last_piece_at) > QUIET_MS) void processRec(r.id);
      }
      // a restart in the middle of the work: start it again
      for (const r of db.all<RecRow>("SELECT * FROM teamchat_meet_recordings WHERE status = 'processing'")) if (!running.has(r.id)) void processRec(r.id);
      // old videos go; transcript and summary stay
      const days = Number(process.env.PGHL_MEET_REC_DAYS) || 90;
      const before = new Date(t - days * 86_400_000).toISOString();
      for (const r of db.all<RecRow>("SELECT * FROM teamchat_meet_recordings WHERE video_deleted = 0 AND status IN ('ready', 'failed') AND created_at < ? LIMIT 20", before)) {
        // the video and everyone's voices in the sound parts
        rmSync(dirOf(r.id), { recursive: true, force: true });
        db.run('UPDATE teamchat_meet_recordings SET video_deleted = 1 WHERE id = ?', r.id);
        updateMessage(get(r.id)!);
      }
    });

    // --- recording -----------------------------------------------------------------------------------------------------
    router.post('/api/team-chat/meetings/:id/recording', 'location', (ctx) => {
      const m = meet();
      if (!m || !ctx.user) throw bad('Nur mit Login.');
      const { m: meeting, ch, canRun } = m.access(ctx, ctx.params.id);
      if (!canRun) throw new HttpError(403, 'Aufnehmen darf nur, wer die Besprechung leitet.');
      if (meeting.ended_at) throw new HttpError(409, 'Diese Besprechung ist schon beendet.');
      const room = m.rooms.get(meeting.id);
      if (!room || ![...room.peers.values()].some((p) => p.userId === ctx.user!.id)) throw new HttpError(409, 'Tritt zuerst der Besprechung bei.');
      if (room.rec) throw new HttpError(409, 'Die Besprechung wird schon aufgenommen.');
      if (freeBytes() < minFree()) throw new HttpError(507, 'Zu wenig Speicherplatz für eine Aufnahme – lösche alte Aufnahmen oder vergrößere den Speicher.');
      const at = now();
      // direct messages and agency-wide channels belong to no sub-account: the recorder's pays for transcript and summary
      const r: RecRow = { id: newId(), location_id: meeting.location_id ?? ctx.locationId ?? null, meeting_id: meeting.id, channel_id: ch.id, message_id: null, title: meeting.title, started_by: ctx.user.id, started_by_name: ctx.user.name, started_at: at, stopped_at: null, duration_sec: 0, status: 'recording', video_mime: '', video_bytes: 0, video_seq: 0, video_deleted: 0, audio_parts: '[]', last_piece_at: at, transcript: '', summary: '', error: '', created_at: at, kind: isMeetingKind(ctx.body?.kind) ? ctx.body.kind : 'general' };
      db.insert('teamchat_meet_recordings', r);
      mkdirSync(dirOf(r.id), { recursive: true });
      const posted = postMessage(app, ctx, ch, { body: notesText(contentLang(app, r.location_id), r.title, 0, 'recording', null), meta: { recording: { id: r.id, status: 'recording', duration_sec: 0, video: false } }, raw: true, quiet: true });
      db.run('UPDATE teamchat_meet_recordings SET message_id = ? WHERE id = ?', posted.row.id, r.id);
      m.setRec(meeting.id, { id: r.id, userId: ctx.user.id, by: ctx.user.name, since: at });
      app.services.audit?.({ ctx, action: 'teamchat.recording.start', entityId: r.id, summary: meeting.title });
      return { id: r.id, max_sec: REC_MAX_MS / 1000 };
    });

    /** Only the person recording sends pieces, and only while it records (or right after it stopped). */
    const mine = (ctx: Ctx) => {
      const r = get(ctx.params.id);
      if (!r) throw notFound('Aufnahme nicht gefunden');
      if (r.started_by !== ctx.user?.id) throw new HttpError(403, 'Nur wer aufnimmt, schickt die Aufnahme.');
      if (r.status !== 'recording' && r.status !== 'uploading') throw new HttpError(409, 'Diese Aufnahme ist schon abgeschlossen.');
      // a piece every few seconds: no audit row for each (start, finish and delete are audited)
      ctx.skipAfterWrite = true;
      return r;
    };
    const piece = (ctx: Ctx) => {
      const buf = ctx.rawBuffer;
      if (!buf?.length) throw bad('Leeres Stück');
      return buf;
    };
    const tooBig = (r: RecRow, more: number) => {
      if (r.video_bytes + partsOf(r).reduce((n, p) => n + p.bytes, 0) + more > REC_MAX_BYTES) return 'Die Aufnahme ist zu groß geworden (3 GB) und wurde beendet.';
      if (freeBytes() - more < minFree() / 2) return 'Der Speicherplatz wird knapp – die Aufnahme wurde beendet.';
      return '';
    };

    const prevRaw = app.services.rawBodyLimit;
    app.services.rawBodyLimit = (method: string, path: string, req: any, cookies: Record<string, string>): number | undefined =>
      method === 'POST' && /^\/api\/team-chat\/recordings\/[\w-]+\/(video|audio)$/.test(path) && cookies.pghl_session ? Math.max(PIECE_BYTES, MAX_STT_BYTES) + 1024 : prevRaw?.(method, path, req, cookies);

    router.post('/api/team-chat/recordings/:id/video', 'location', (ctx) => {
      const r = mine(ctx);
      const buf = piece(ctx);
      if (buf.length > PIECE_BYTES) throw new HttpError(413, 'Stück zu groß');
      const seq = Number(ctx.query.get('seq'));
      // a piece sent twice (the network hiccuped) is ignored; a gap is an error the browser sees
      if (Number.isFinite(seq) && seq < r.video_seq) return { ok: true, seq: r.video_seq };
      if (seq !== r.video_seq) throw new HttpError(409, `Stück ${r.video_seq} fehlt`);
      if (seq === 0) {
        if (!isWebm(buf) && !isMp4(buf)) throw bad('Das ist kein Video (erlaubt: WebM, MP4)');
        db.run('UPDATE teamchat_meet_recordings SET video_mime = ? WHERE id = ?', isWebm(buf) ? 'video/webm' : 'video/mp4', r.id);
      }
      const full = tooBig(r, buf.length);
      if (full) {
        stop(r);
        throw new HttpError(507, full);
      }
      appendFileSync(join(dirOf(r.id), 'video'), buf);
      db.run('UPDATE teamchat_meet_recordings SET video_bytes = video_bytes + ?, video_seq = ?, last_piece_at = ? WHERE id = ?', buf.length, seq + 1, now(), r.id);
      return { ok: true, seq: seq + 1 };
    });

    router.post('/api/team-chat/recordings/:id/audio', 'location', (ctx) => {
      const r = mine(ctx);
      const buf = piece(ctx);
      if (buf.length > MAX_STT_BYTES) throw new HttpError(413, 'Tonstück zu groß');
      const n = Math.floor(Number(ctx.query.get('part')));
      const start = Math.max(0, Number(ctx.query.get('start')) || 0);
      if (!Number.isFinite(n) || n < 0 || n > 999) throw bad('part fehlt');
      if (!isWebm(buf) && !isMp4(buf) && !isOgg(buf)) throw bad('Das ist keine Tonaufnahme (erlaubt: WebM, Ogg, MP4)');
      const full = tooBig(r, buf.length);
      if (full) {
        stop(r);
        throw new HttpError(507, full);
      }
      const file = `audio-${String(n).padStart(3, '0')}.${isWebm(buf) ? 'webm' : isMp4(buf) ? 'm4a' : 'ogg'}`;
      writeFileSync(join(dirOf(r.id), file), buf);
      const parts = partsOf(r).filter((p) => p.n !== n);
      parts.push({ n, start, file, bytes: buf.length });
      db.run('UPDATE teamchat_meet_recordings SET audio_parts = ?, last_piece_at = ? WHERE id = ?', JSON.stringify(parts.sort((a, b) => a.n - b.n)), now(), r.id);
      return { ok: true };
    });

    router.post('/api/team-chat/recordings/:id/stop', 'location', (ctx) => {
      const r = get(ctx.params.id);
      if (!r) throw notFound('Aufnahme nicht gefunden');
      const m = meet();
      // the person recording, or a host of the meeting
      if (r.started_by !== ctx.user?.id && !(m && m.access(ctx, r.meeting_id).canRun)) throw new HttpError(403, 'Aufnehmen darf nur, wer die Besprechung leitet.');
      return out(ctx, stop(r));
    });

    router.post('/api/team-chat/recordings/:id/finish', 'location', (ctx) => {
      const r = mine(ctx);
      const done = stop(r);
      void processRec(done.id);
      return out(ctx, get(done.id)!);
    });

    // --- watching ------------------------------------------------------------------------------------------------------
    const readable = (ctx: Ctx) => {
      const r = get(ctx.params.id);
      if (!r) throw notFound('Aufnahme nicht gefunden');
      const m = meet();
      if (!m) throw notFound('Aufnahme nicht gefunden');
      // the same people who can read the conversation (and so the meeting) see the recording
      const { role } = m.access(ctx, r.meeting_id);
      return { r, role };
    };
    const out = (ctx: Ctx, r: RecRow, role = '') => ({
      id: r.id,
      meeting_id: r.meeting_id,
      channel_id: r.channel_id,
      title: r.title,
      started_by: r.started_by,
      started_by_name: r.started_by_name,
      started_at: r.started_at,
      duration_sec: r.duration_sec || elapsed(r),
      status: r.status,
      // translated on the way out like every "error" (core/app.ts send)
      error: r.error,
      video: !r.video_deleted && r.video_bytes > 0 ? { mime: r.video_mime, bytes: r.video_bytes, url: `/api/team-chat/recordings/${r.id}/video?locationId=${encodeURIComponent(ctx.locationId ?? '')}` } : null,
      video_deleted: !!r.video_deleted,
      transcript: r.transcript,
      summary: sum(r),
      kind: r.kind || 'general',
      can_delete: r.started_by === ctx.user?.id || role === 'owner' || ctx.user?.role === 'admin',
    });

    // After the meeting: the person who recorded it goes straight to the recording page; everyone else sees a thank-you
    // that the notes are on their way (web/src/meet/MeetingRoom.tsx). Same people as the meeting itself.
    router.get('/api/team-chat/meetings/:id/recordings', 'location', (ctx) => {
      const m = meet();
      if (!m) throw notFound('Besprechung nicht gefunden.');
      m.access(ctx, ctx.params.id);
      const rows = db.all<RecRow>('SELECT * FROM teamchat_meet_recordings WHERE meeting_id = ? ORDER BY started_at DESC', ctx.params.id);
      return { recordings: rows.map((r) => ({ id: r.id, status: r.status, mine: r.started_by === ctx.user?.id })) };
    });

    router.get('/api/team-chat/recordings/:id', 'location', (ctx) => {
      const { r, role } = readable(ctx);
      return out(ctx, r, role);
    });
    router.get('/api/team-chat/recordings/:id/video', 'location', (ctx): RawResult => {
      const { r } = readable(ctx);
      const path = join(dirOf(r.id), 'video');
      if (r.video_deleted || !existsSync(path)) throw notFound('Das Video gibt es nicht mehr – Transkript und Zusammenfassung sind noch da.');
      const size = statSync(path).size;
      const name = `${r.title.replace(/[^\w .-]+/g, '_').slice(0, 60) || 'meeting'}.${r.video_mime === 'video/mp4' ? 'mp4' : 'webm'}`;
      const headers: Record<string, string> = {
        'content-type': r.video_mime || 'video/webm',
        'content-disposition': `${ctx.query.get('download') === '1' ? 'attachment' : 'inline'}; filename="${name}"`,
        'x-content-type-options': 'nosniff',
        'content-security-policy': "sandbox; default-src 'none'",
        'cache-control': 'private, max-age=3600',
        'accept-ranges': 'bytes',
      };
      // the player asks for parts of the file (seeking)
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(ctx.req.headers.range ?? ''));
      if (m && size > 0 && (m[1] || m[2])) {
        let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
        let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        if (start >= size || start > end) return { __raw: true, status: 416, headers: { 'content-range': `bytes */${size}` }, body: '' };
        start = Math.max(0, start);
        end = Math.max(start, end);
        return { __raw: true, status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) }, body: createReadStream(path, { start, end }) };
      }
      return { __raw: true, status: 200, headers: { ...headers, 'content-length': String(size) }, body: createReadStream(path) };
    });
    router.get('/api/team-chat/recordings/:id/transcript.txt', 'location', (ctx): RawResult => {
      const { r } = readable(ctx);
      const s = sum(r);
      const body = [s ? notesText(contentLang(app, r.location_id), r.title, r.duration_sec, 'ready', s) : r.title, '', r.transcript].join('\n');
      return { __raw: true, status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': 'attachment; filename="transcript.txt"', 'x-content-type-options': 'nosniff' }, body };
    });
    router.post('/api/team-chat/recordings/:id/retry', 'location', (ctx) => {
      const { r, role } = readable(ctx);
      if (r.status !== 'failed' && r.status !== 'ready') throw new HttpError(409, 'Die Aufnahme wird gerade noch bearbeitet.');
      if (!(r.started_by === ctx.user?.id || role === 'owner' || ctx.user?.role === 'admin')) throw new HttpError(403, 'Das darf nur, wer aufgenommen hat.');
      void processRec(r.id);
      return out(ctx, { ...r, status: 'processing' }, role);
    });
    router.post('/api/team-chat/recordings/:id/summary', 'location', (ctx) => {
      const { r, role } = readable(ctx);
      const kind = ctx.body?.kind;
      if (!isMeetingKind(kind)) throw bad('Unbekannte Art von Besprechung.');
      if (!(r.started_by === ctx.user?.id || role === 'owner' || ctx.user?.role === 'admin')) throw new HttpError(403, 'Das darf nur, wer aufgenommen hat.');
      if (r.status !== 'ready' || running.has(r.id)) throw new HttpError(409, 'Die Aufnahme wird gerade noch bearbeitet.');
      if (!r.transcript) throw new HttpError(409, 'Es gibt kein Transkript, aus dem eine Zusammenfassung werden könnte.');
      const problem = r.location_id ? aiProblem(r.location_id) : 'KI-Assistent fehlt';
      if (problem) throw new HttpError(409, 'Für die Zusammenfassung braucht das Unterkonto den KI-Assistenten (Einstellungen → KI-Anbieter).');
      db.run("UPDATE teamchat_meet_recordings SET status = 'processing', error = '' WHERE id = ?", r.id);
      void resummarize(r.id, kind);
      app.services.audit?.({ ctx, action: 'teamchat.recording.summary', entityId: r.id, summary: `${r.title} (${kind})` });
      return out(ctx, get(r.id)!, role);
    });

    // --- the Meetings tab: past meetings with their recordings -----------------------------------------------------------
    /**
     * Search across recordings for the assistant (ghl_meeting_search, docs/team-chat.md#ask-the-assistant): words in
     * the title, transcript or summary – any word counts, recordings with more of them and more hits come first – with
     * the passages where they were said (time marks). Without words: the newest recordings with their notes. Only what
     * the caller may read (visibleChannels: an API key sees public channels only).
     */
    router.get('/api/team-chat/recording-search', 'location', (ctx) => {
      const chans = visibleChannels(app, ctx);
      const empty = { recordings: [], total: 0, more: false };
      if (!chans.length) return empty;
      const byId = new Map(chans.map((c) => [c.ch.id, c.ch]));
      const words = [...new Set(String(ctx.query.get('q') ?? '').toLowerCase().split(/[^\p{L}\p{N}'-]+/u).filter((w) => w.length >= 2))].slice(0, 12);
      const kind = ctx.query.get('kind');
      const from = String(ctx.query.get('from') ?? '').slice(0, 30);
      const to = String(ctx.query.get('to') ?? '').slice(0, 30);
      const limit = Math.min(50, Math.max(1, Number(ctx.query.get('limit')) || 10));
      const offset = Math.max(0, Number(ctx.query.get('offset')) || 0);
      const where = [`channel_id IN (${chans.map(() => '?').join(',')})`, "status = 'ready'"];
      const args: Param[] = chans.map((c) => c.ch.id);
      if (kind && isMeetingKind(kind)) (where.push('kind = ?'), args.push(kind));
      if (from) (where.push('started_at >= ?'), args.push(from));
      // a bare date ("2026-12-24") includes that whole day
      if (to) (where.push('started_at <= ?'), args.push(/^\d{4}-\d{2}-\d{2}$/.test(to) ? `${to}T23:59:59.999Z` : to));
      if (words.length) {
        where.push(`(${words.map(() => "(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(transcript) LIKE ? ESCAPE '\\' OR LOWER(summary) LIKE ? ESCAPE '\\')").join(' OR ')})`);
        for (const w of words) {
          const like = `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
          args.push(like, like, like);
        }
      }
      const rows = db.all<RecRow>(`SELECT * FROM teamchat_meet_recordings WHERE ${where.join(' AND ')} ORDER BY started_at DESC LIMIT 2000`, ...args);
      const count = (hay: string, w: string) => hay.split(w).length - 1;
      const scored = rows.map((r) => {
        const hay = `${r.title}\n${r.transcript}\n${r.summary}`.toLowerCase();
        const found = words.filter((w) => hay.includes(w));
        return { r, found, score: found.length * 1000 + Math.min(999, words.reduce((n, w) => n + count(hay, w), 0)) };
      });
      // with words: the best matches first (newest first among equals); without: newest first
      if (words.length) scored.sort((a, b) => b.score - a.score || (a.r.started_at < b.r.started_at ? 1 : -1));
      const page = scored.slice(offset, offset + limit);
      // the transcript in passages: "[12:30] …" paragraphs; a passage with a search word, cut around the first hit
      const passages = (transcript: string) => {
        if (!words.length) return [];
        const out: string[] = [];
        for (const para of transcript.split(/\n{2,}/)) {
          const low = para.toLowerCase();
          const at = Math.min(...words.map((w) => low.indexOf(w)).filter((i) => i >= 0));
          if (!Number.isFinite(at)) continue;
          const mark = /^\[[\d:]+\]/.exec(para)?.[0] ?? '';
          const text = para.slice(mark.length).trim();
          const hit = Math.max(0, at - mark.length - 1);
          const start = Math.max(0, hit - 160);
          out.push(`${mark} ${start > 0 ? '…' : ''}${text.slice(start, start + 400)}${start + 400 < text.length ? '…' : ''}`.trim());
          if (out.length >= 6) break;
        }
        return out;
      };
      return {
        total: scored.length,
        more: offset + limit < scored.length,
        recordings: page.map(({ r, found }) => {
          const ch = byId.get(r.channel_id);
          return {
            id: r.id,
            meeting_id: r.meeting_id,
            title: r.title,
            kind: r.kind || 'general',
            started_at: r.started_at,
            duration_sec: r.duration_sec,
            recorded_by: r.started_by_name,
            conversation: ch ? channelLabel(app, ch, ctx.user?.id ?? null) : '',
            matched: found,
            summary: sum(r),
            passages: passages(r.transcript),
            link: `/app/team-chat/recording/${r.id}`,
          };
        }),
      };
    });

    router.get('/api/team-chat/meetings', 'location', (ctx) => {
      const chans = visibleChannels(app, ctx);
      if (!chans.length) return { meetings: [], more: false };
      const byId = new Map(chans.map((c) => [c.ch.id, c.ch]));
      const q = String(ctx.query.get('q') ?? '').trim().slice(0, 100).toLowerCase();
      const kind = ctx.query.get('kind');
      const recorded = ctx.query.get('recorded') === '1' || (kind && isMeetingKind(kind));
      const before = String(ctx.query.get('before') ?? '');
      const limit = 40;
      const marks = chans.map(() => '?').join(',');
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const where = [
        `m.channel_id IN (${marks})`,
        // past: ended, or opened and long gone quiet; planned ones that never opened are not meetings yet
        `(m.ended_at IS NOT NULL OR EXISTS (SELECT 1 FROM teamchat_meet_recordings r WHERE r.meeting_id = m.id))`,
        `m.opened_at IS NOT NULL`,
      ];
      const args: Param[] = chans.map((c) => c.ch.id);
      if (before) (where.push('m.started_at < ?'), args.push(before));
      if (recorded) where.push(`EXISTS (SELECT 1 FROM teamchat_meet_recordings r WHERE r.meeting_id = m.id${kind && isMeetingKind(kind) ? ' AND r.kind = ?' : ''})`);
      if (kind && isMeetingKind(kind)) args.push(kind);
      if (q) {
        where.push(`(LOWER(m.title) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM teamchat_meet_recordings r WHERE r.meeting_id = m.id AND (LOWER(r.transcript) LIKE ? ESCAPE '\\' OR LOWER(r.summary) LIKE ? ESCAPE '\\')))`);
        args.push(like, like, like);
      }
      const rows = db.all<{ id: string; channel_id: string; title: string; started_by_name: string; started_at: string; opened_at: string | null; ended_at: string | null; agenda: string }>(
        `SELECT m.id, m.channel_id, m.title, m.started_by_name, m.started_at, m.opened_at, m.ended_at, m.agenda FROM teamchat_meetings m WHERE ${where.join(' AND ')} ORDER BY m.started_at DESC LIMIT ${limit + 1}`,
        ...args,
      );
      const page = rows.slice(0, limit);
      const recs = page.length
        ? db.all<RecRow>(`SELECT * FROM teamchat_meet_recordings WHERE meeting_id IN (${page.map(() => '?').join(',')}) ORDER BY started_at`, ...page.map((m) => m.id))
        : [];
      return {
        more: rows.length > limit,
        meetings: page.map((m) => {
          const ch = byId.get(m.channel_id)!;
          const start = m.opened_at && m.opened_at > m.started_at ? m.opened_at : m.started_at;
          return {
            id: m.id,
            title: m.title,
            started_by_name: m.started_by_name,
            started_at: m.started_at,
            ended_at: m.ended_at,
            duration_sec: m.ended_at ? Math.max(0, Math.round((Date.parse(m.ended_at) - Date.parse(start)) / 1000)) : null,
            channel: { id: ch.id, kind: ch.kind, label: channelLabel(app, ch, ctx.user?.id ?? null) },
            recordings: recs
              .filter((r) => r.meeting_id === m.id)
              .map((r) => {
                const s = sum(r);
                return { id: r.id, status: r.status, kind: r.kind || 'general', duration_sec: r.duration_sec || elapsed(r), video: !r.video_deleted && r.video_bytes > 0, transcript: !!r.transcript, summary: s ? s.summary.slice(0, 240) : '' };
              }),
          };
        }),
      };
    });

    router.delete('/api/team-chat/recordings/:id', 'location', (ctx) => {
      const { r, role } = readable(ctx);
      if (!(r.started_by === ctx.user?.id || role === 'owner' || ctx.user?.role === 'admin')) throw new HttpError(403, 'Löschen darf nur, wer aufgenommen hat, wem der Kanal gehört oder ein Admin.');
      if (r.status === 'recording') stop(r);
      rmSync(dirOf(r.id), { recursive: true, force: true });
      db.run('DELETE FROM teamchat_meet_recordings WHERE id = ?', r.id);
      // the notes message goes too
      if (r.message_id) {
        const row = db.get<MessageRow>('SELECT * FROM teamchat_messages WHERE id = ?', r.message_id);
        const ch = db.get<ChannelRow>('SELECT * FROM teamchat_channels WHERE id = ?', r.channel_id);
        if (row && ch && !row.deleted_at) {
          db.run(`UPDATE teamchat_messages SET deleted_at = ?, body = '', mentions = '[]', meta = '{}', pinned_at = NULL, pinned_by = NULL WHERE id = ?`, now(), row.id);
          indexMessage(app, { id: row.id, body: '', deleted_at: now() });
          const [gone] = messageOut(app, [db.get<MessageRow>('SELECT * FROM teamchat_messages WHERE id = ?', row.id)!]);
          publish(app, ch, 'message-delete', { id: row.id, channel_id: ch.id, thread_id: row.thread_id, message: gone });
        }
      }
      app.services.audit?.({ ctx, action: 'teamchat.recording.delete', entityId: r.id, summary: r.title });
      return { ok: true };
    });

    // folders of recordings that no longer exist (their rows went with a deleted channel): at start and every hour
    const sweep = () => {
      try {
        if (existsSync(base)) for (const d of readdirSync(base)) if (!get(d)) rmSync(join(base, d), { recursive: true, force: true });
      } catch {
        /* not important */
      }
    };
    sweep();
    let swept = Date.now();
    app.onTick(() => {
      if (Date.now() - swept < 3600_000) return;
      swept = Date.now();
      sweep();
    });
  },
};
