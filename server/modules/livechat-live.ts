import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { App } from '../core/app.js';
import { HttpError, notFound, type Ctx } from '../core/http.js';
import { id, now } from '../core/util.js';
import { VOICE_CHAT_SOURCE } from '../services/ai-context.js';
import { DEFAULT_LIVE_VOICE, GeminiLiveSession, LIVE_HOST, liveModel, liveUrl, setupMessage, type FunctionDecl } from '../services/gemini-live.js';
import { getOrCreateConversation, notifyTeam } from '../services/messaging.js';
import { loadVoiceSettings, voiceWs } from '../services/voice-engine.js';
import { acceptWebSocket, refuse, type ServerWs, type WsClientFactory } from '../services/voice-ws.js';
import { aiConnections } from './ai-connections.js';

/**
 * Realtime voice of the website chat (docs/livechat-voice.md#realtime-conversation): the visitor and the bot talk at the same time
 * – audio streams both ways, the model hears the visitor while it speaks and stops when interrupted. Gemini Live does the
 * listening and speaking; the sub-account's (or agency's) Google Gemini connection pays for it. The key stays on the server:
 *
 *   POST /api/public/chat/:loc/live      {visitor?, name?, email?, page?}  → {ticket, path, visitor}  (a one-time ticket, 30 s)
 *   WS   /ws/chat-live?t=<ticket>        browser ↔ server ↔ Gemini Live:
 *        browser → server  binary PCM16 16 kHz microphone frames · {type:"bye"}
 *        server → browser  binary PCM16 24 kHz audio · {type:"ready"} · {type:"transcript", who, text} · {type:"interrupted"}
 *                          {type:"turn_complete"} · {type:"end"} · {type:"error", message, fallback?}
 *
 * Every turn is stored in the visitor's chat like a typed one (the visitor's words with the source „Live-Chat (Sprache)“, the
 * answer as the KI-Assistent's message), so the team reads it in Konversationen and the chat window shows it. When there is
 * no Gemini connection, the bot is off or handed over, or the service fails, the window falls back to the classic voice mode.
 */

const TICKET_MS = 30_000;
/** One spoken conversation at most; the visitor can start another. */
export const LIVE_MAX_MS = 10 * 60_000;
export const LIVE_MAX_PER_LOCATION = 5;
const LIVE_MAX_TOTAL = 40;

const TOOLS: FunctionDecl[] = [{ name: 'end_conversation', description: 'Ends the voice conversation after the visitor said goodbye or is done.', parameters: { type: 'object', properties: {} } }];

type Settings = { loc: { id: string; name: string }; chat: { enabled: boolean; voice: boolean; voice_engine?: string; voice_lang: string }; lang: 'de' | 'en'; agent?: { id: string; live_voice?: string } };
interface Deps {
  settingsOf: (locId: string, agentId?: unknown) => Settings | undefined;
  /** chat_visitors rows ({token, contact_id, …}) */
  ensureVisitor: (ctx: Ctx, locId: string) => any;
  visitorOf: (locId: string, tok: unknown) => any;
  limited: (key: string, max?: number) => boolean;
  overDailyCap: (locId: string) => boolean;
}

interface Bot {
  liveAllowed: (locId: string, convId?: string, agentId?: string) => boolean;
  liveSystem: (locId: string, lang: 'de' | 'en', agentId?: string) => string;
  liveSaid: (locId: string, contactId: string, convId: string, answeredUntil: string, reply: string) => Promise<void>;
}

/** A Gemini connection with a key (the sub-account's own first) and that key. */
function geminiOf(app: App, locId: string): { id: string; apiKey: string; options: Record<string, unknown> } | null {
  const reg = aiConnections(app);
  if (!reg) return null;
  const list = reg.list(locId).filter((c) => c.provider === 'gemini' && c.enabled && c.key_set);
  list.sort((a, b) => Number(!!b.location_id) - Number(!!a.location_id));
  for (const c of list) {
    for (const cap of c.capabilities ?? []) {
      const r = reg.resolve(locId, cap, c.id) as { apiKey?: string; options?: Record<string, unknown> } | null;
      if (r?.apiKey) return { id: c.id, apiKey: r.apiKey, options: r.options ?? {} };
    }
  }
  return null;
}

export function installChatLive(app: App, d: Deps) {
  const { db, router } = app;
  const bot = () => app.services.aiChatBot as Bot | undefined;
  const tickets = new Map<string, { loc: string; visitor: string; agent: string; exp: number; test?: boolean }>();
  const running = new Map<string, number>();
  const total = () => [...running.values()].reduce((a, b) => a + b, 0);

  /** Is the realtime voice on for this sub-account's chat (for the window's config)? */
  const available = (locId: string, agentId?: string) => {
    const s = d.settingsOf(locId, agentId);
    return !!s && s.chat.enabled && s.chat.voice && s.chat.voice_engine !== 'classic' && !!bot()?.liveAllowed(locId, undefined, s.agent?.id) && !!geminiOf(app, locId);
  };

  router.post('/api/public/chat/:loc/live', 'public', (ctx) => {
    if (d.limited(`live:${ctx.ip}`, 6)) throw new HttpError(429, 'Zu viele Anfragen – kurz warten');
    const s = d.settingsOf(ctx.params.loc, ctx.body?.agent);
    if (!s || !s.chat.enabled || !s.chat.voice) throw notFound();
    const agentId = s.agent?.id;
    if (s.chat.voice_engine === 'classic') throw new HttpError(409, 'Echtzeit-Stimme ist aus');
    if (!geminiOf(app, s.loc.id)) throw new HttpError(409, 'Für die Echtzeit-Stimme eine Verbindung „Google Gemini“ mit API-Schlüssel anlegen (Einstellungen → KI-Anbieter).');
    if (!bot()?.liveAllowed(s.loc.id, undefined, agentId)) throw new HttpError(409, 'Der Chat-Bot antwortet gerade nicht');
    if ((running.get(s.loc.id) ?? 0) >= LIVE_MAX_PER_LOCATION || total() >= LIVE_MAX_TOTAL) throw new HttpError(503, 'Gerade zu viele Gespräche – bitte gleich noch einmal.');
    const visitor = d.ensureVisitor(ctx, s.loc.id);
    const convId = getOrCreateConversation(app, s.loc.id, visitor.contact_id);
    (app.services.chatAgents as { attach?: (l: string, c: string, a: string | null) => void } | undefined)?.attach?.(s.loc.id, convId, agentId ?? null);
    if (!bot()?.liveAllowed(s.loc.id, convId, agentId)) throw new HttpError(409, 'Der Chat-Bot antwortet gerade nicht');
    if (d.overDailyCap(s.loc.id)) throw new HttpError(429, 'Tageslimit für Sprachausgabe erreicht');
    for (const [k, v] of tickets) if (v.exp < Date.now()) tickets.delete(k);
    const t = randomBytes(24).toString('base64url');
    tickets.set(t, { loc: s.loc.id, visitor: visitor.token, agent: agentId ?? '', exp: Date.now() + TICKET_MS });
    return { ticket: t, path: `/ws/chat-live?t=${t}`, visitor: visitor.token };
  });

  /**
   * A test conversation from the agent builder (modules/chat-agents.ts, the team member's session): the same realtime voice with
   * the agent's prompt, knowledge and voice – also while the agent is still off – but nothing is stored and no visitor is made.
   */
  app.services.chatLiveHasGemini = (locId: string) => !!geminiOf(app, locId);
  /** The realtime phone agent (modules/voice-phone.ts) uses the same Gemini connection – server side only. */
  app.services.geminiLiveConn = (locId: string) => geminiOf(app, locId);
  app.services.chatLiveTest = (locId: string, agentId: string): { ticket: string; path: string } => {
    const s = d.settingsOf(locId, agentId);
    if (!s || !s.agent) throw notFound();
    if (!geminiOf(app, locId)) throw new HttpError(409, 'Für die Echtzeit-Stimme eine Verbindung „Google Gemini“ mit API-Schlüssel anlegen (Einstellungen → KI-Anbieter).');
    if ((running.get(locId) ?? 0) >= LIVE_MAX_PER_LOCATION || total() >= LIVE_MAX_TOTAL) throw new HttpError(503, 'Gerade zu viele Gespräche – bitte gleich noch einmal.');
    if (d.overDailyCap(locId)) throw new HttpError(429, 'Tageslimit für Sprachausgabe erreicht');
    for (const [k, v] of tickets) if (v.exp < Date.now()) tickets.delete(k);
    const t = randomBytes(24).toString('base64url');
    tickets.set(t, { loc: locId, visitor: '', agent: s.agent.id, exp: Date.now() + TICKET_MS, test: true });
    return { ticket: t, path: `/ws/chat-live?t=${t}` };
  };

  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): boolean => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://x');
    } catch {
      return false;
    }
    if (url.pathname !== '/ws/chat-live') return false;
    const key = url.searchParams.get('t') ?? '';
    const t = tickets.get(key);
    if (t) tickets.delete(key);
    if (!t || t.exp < Date.now()) return refuse(socket, 403, 'Forbidden'), true;
    const s = d.settingsOf(t.loc, t.agent || undefined);
    const v = t.test ? null : d.visitorOf(t.loc, t.visitor);
    const conn = geminiOf(app, t.loc);
    if (!s || (!v && !t.test) || !conn) return refuse(socket, 403, 'Forbidden'), true;
    const ws = acceptWebSocket(req, socket, head, { maxPayload: 256 * 1024, idleMs: 90_000 });
    if (!ws) return true;
    void run(ws, s, v, conn);
    return true;
  };
  app.services.upgradeHandlers = [...(app.services.upgradeHandlers ?? []), upgrade];

  /** v null: a test from the agent builder – nothing is stored. */
  const run = async (ws: ServerWs, s: Settings, v: { token: string; contact_id: string } | null, conn: { apiKey: string; options: Record<string, unknown> }) => {
    const locId = s.loc.id;
    running.set(locId, (running.get(locId) ?? 0) + 1);
    const en = s.lang === 'en';
    const send = (o: Record<string, unknown>) => ws.send(JSON.stringify(o));
    const convId = v ? getOrCreateConversation(app, locId, v.contact_id) : '';
    let ended = false;
    // What was said in the current turn; stored in the chat when the turn ends (also when it was interrupted).
    let heard = '';
    let said = '';
    let saving = Promise.resolve();
    const store = () => {
      const visitorWords = heard.replace(/\s+/g, ' ').trim();
      const botWords = said.replace(/\s+/g, ' ').trim();
      heard = '';
      said = '';
      if (!v || (!visitorWords && !botWords)) return;
      saving = saving
        .then(async () => {
          const at = now();
          if (visitorWords) {
            const wasQuiet = !db.get(`SELECT id FROM messages WHERE conversation_id = ? AND channel = 'chat' AND created_at > ?`, convId, new Date(Date.now() - 3600_000).toISOString());
            db.insert('messages', { id: id(), location_id: locId, conversation_id: convId, contact_id: v.contact_id, channel: 'chat', direction: 'in', subject: '', body: visitorWords.slice(0, 4000), status: 'received', error: '', source: VOICE_CHAT_SOURCE, created_at: at });
            db.run('UPDATE conversations SET last_message_at = ?, last_message = ?, unread = unread + 1 WHERE id = ?', at, visitorWords.slice(0, 140), convId);
            if (wasQuiet) void notifyTeam(app, locId, 'Neues Sprach-Gespräch im Website-Chat', `${visitorWords}\n\n${app.baseUrl()}/app/conversations`);
          }
          await bot()?.liveSaid(locId, v.contact_id, convId, at, botWords);
        })
        .catch((e) => console.error('[chat-live] store', (e as Error).message));
    };
    const end = () => {
      if (ended) return;
      ended = true;
      clearTimeout(cap);
      store();
      running.set(locId, Math.max(0, (running.get(locId) ?? 1) - 1));
      session.close();
      ws.close(1000, 'bye');
    };
    const cap = setTimeout(
      () => {
        send({ type: 'error', message: en ? 'Time is up for this conversation – tap the microphone to talk again.' : 'Die Gesprächszeit ist um – zum Weiterreden aufs Mikrofon tippen.' });
        end();
      },
      Number(app.services.chatLiveMaxMs ?? LIVE_MAX_MS),
    );
    cap.unref?.();
    const tts = (() => {
      try {
        return loadVoiceSettings(app, locId).tts;
      } catch {
        return null;
      }
    })();
    // The agent's own realtime voice; else the voice chosen for the sub-account's speech (Einstellungen → Stimme) when it is a
    // Gemini voice name like "Puck".
    const voice = s.agent?.live_voice || (tts?.voice && /^[A-Z][a-z]{2,20}$/.test(tts.voice) ? tts.voice : DEFAULT_LIVE_VOICE);
    const make: WsClientFactory = (app.services.chatLiveWs as WsClientFactory | undefined) ?? voiceWs(app, { options: conn.options } as any);
    const session = new GeminiLiveSession({
      url: liveUrl(conn.apiKey, String(app.services.chatLiveBase ?? LIVE_HOST)),
      ws: make,
      setup: setupMessage({ model: liveModel(String(app.services.chatLiveModel ?? '')), voice, system: bot()?.liveSystem(locId, s.lang, s.agent?.id) ?? '', tools: TOOLS }),
      timeoutMs: Number(app.services.chatLiveTimeoutMs ?? 8000),
      onEvent: (e) => {
        if (e.type === 'audio') ws.send(new Uint8Array(e.pcm));
        else if (e.type === 'input_transcript') {
          // The visitor speaks again after an answer: the previous turn is complete.
          if (said.trim()) store();
          heard += e.text;
          send({ type: 'transcript', who: 'user', text: e.text });
        } else if (e.type === 'output_transcript' || e.type === 'text') {
          said += e.text;
          send({ type: 'transcript', who: 'model', text: e.text });
        } else if (e.type === 'interrupted') send({ type: 'interrupted' });
        else if (e.type === 'turn_complete') {
          store();
          send({ type: 'turn_complete' });
        } else if (e.type === 'tool_call') {
          for (const c of e.calls) {
            session.sendToolResponse([{ id: c.id, name: c.name, response: c.name === 'end_conversation' ? { result: 'ok' } : { error: 'unknown tool' } }]);
            if (c.name === 'end_conversation') send({ type: 'end' });
          }
        } else if (e.type === 'go_away') send({ type: 'go_away', time_left: e.timeLeft });
        else if (e.type === 'error') send({ type: 'error', message: e.message });
      },
      onClose: () => {
        if (!ended) send({ type: 'error', message: en ? 'The voice service ended the conversation.' : 'Der Sprachdienst hat das Gespräch beendet.', fallback: true });
        end();
      },
    });
    ws.on('message', (data, bin) => {
      if (bin) return void session.sendAudio(data as Buffer);
      let m: any;
      try {
        m = JSON.parse(String(data));
      } catch {
        return;
      }
      if (m?.type === 'bye') end();
    });
    ws.on('close', () => end());
    ws.on('error', () => undefined);
    try {
      await session.open();
      if (!ended) send({ type: 'ready' });
    } catch (e) {
      send({ type: 'error', message: (e as Error).message, fallback: true });
      end();
    }
  };

  /**
   * A short sample of a realtime voice for the agent builder's voice picker: Gemini Live says `text` once in that voice – the very
   * voice a conversation uses – and the PCM comes back as a WAV file. Kept a while per voice and text.
   */
  const previews = new Map<string, Promise<Buffer>>();
  app.services.chatLivePreview = (locId: string, voice: string, text: string): Promise<Buffer> => {
    const conn = geminiOf(app, locId);
    if (!conn) return Promise.reject(new HttpError(409, 'Für die Echtzeit-Stimme eine Verbindung „Google Gemini“ mit API-Schlüssel anlegen (Einstellungen → KI-Anbieter).'));
    if (!/^[A-Z][a-z]{2,20}$/.test(voice)) return Promise.reject(new HttpError(400, 'Unbekannte Echtzeit-Stimme'));
    const key = `${conn.id}|${voice}|${text}`;
    const hit = previews.get(key);
    if (hit) return hit;
    const job = new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let done = false;
      const finish = (err?: Error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        session.close();
        const pcm = Buffer.concat(chunks);
        if (err && !pcm.length) return reject(err);
        if (!pcm.length) return reject(new HttpError(502, 'Der Sprachdienst hat keine Sprachprobe geliefert'));
        resolve(wavOf(pcm, 24000));
      };
      const timer = setTimeout(() => finish(new HttpError(504, 'Der Sprachdienst hat nicht rechtzeitig geantwortet')), 15_000);
      timer.unref?.();
      const make: WsClientFactory = (app.services.chatLiveWs as WsClientFactory | undefined) ?? voiceWs(app, { options: conn.options } as any);
      const session = new GeminiLiveSession({
        url: liveUrl(conn.apiKey, String(app.services.chatLiveBase ?? LIVE_HOST)),
        ws: make,
        setup: setupMessage({ model: liveModel(String(app.services.chatLiveModel ?? '')), voice, system: 'Read the user\'s message aloud exactly as written, warmly and naturally. Say nothing else.' }),
        timeoutMs: Number(app.services.chatLiveTimeoutMs ?? 8000),
        onEvent: (e) => {
          if (e.type === 'audio') chunks.push(Buffer.from(e.pcm));
          else if (e.type === 'turn_complete') finish();
          else if (e.type === 'error') finish(new HttpError(502, e.message));
        },
        onClose: () => finish(new HttpError(502, 'Der Sprachdienst hat die Verbindung beendet')),
      });
      session.open().then(
        () => session.sendText(text),
        (e) => finish(new HttpError(502, (e as Error).message)),
      );
    });
    job.catch(() => previews.delete(key));
    if (previews.size >= 60) previews.delete(previews.keys().next().value as string);
    previews.set(key, job);
    return job;
  };

  return { available, hasGemini: (locId: string) => !!geminiOf(app, locId) };
}

/** 16-bit mono PCM → a WAV file. */
function wavOf(pcm: Buffer, rate: number): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
