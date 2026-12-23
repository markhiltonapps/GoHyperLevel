import { randomInt } from 'node:crypto';
import QRCode from 'qrcode';
import type { Module } from '../core/app.js';
import { HttpError, bad, notFound, str, type Ctx } from '../core/http.js';
import type { Param } from '../core/db.js';
import { grants } from '../core/permissions.js';
import { openSecret, sealSecret } from '../core/secrets.js';
import { textToHtml } from '../core/template.js';
import { hmInTz, ymdInTz } from '../core/time.js';
import { id as newId, now, sha256, token } from '../core/util.js';
import { contentLang } from '../i18n/content-lang.js';
import { dataLang } from '../i18n/data.js';
import { errorText } from '../i18n/errors-en.js';
import { errorTextEs } from '../i18n/errors-es.js';
import { accountsOf, channelFetch, header, safeEqual } from '../services/channel-kit.js';
import { deliverEmail } from '../services/messaging.js';
import { BOT_TOKEN, TEXT_LIMIT, deepLink, parseUpdate, tgCall } from '../services/telegram.js';
import { userFromRow } from './agent.js';

/**
 * Bots: the NeatoOS assistant in a messaging app (KI-Assistenten → Bots).
 *
 * A bot is a Telegram bot (token from @BotFather) or an e-mail address of the sub-account. Creating one connects nobody:
 * every person pairs their own chat with a one-time code from the app (10 minutes, once, hashed). The bot then speaks as
 * that person's assistant – with their login, their rights and the same confirmations as the in-app chat, which here are
 * a "YES"/"NO" reply. It is separate from the customer inbox: messages to a bot never become contacts or conversations.
 *
 * Security: the Telegram token is sealed and never shown again; Telegram's updates carry a secret header. E-mail cannot
 * prove a sender, so a paired person writes to a personal reply address (bot+<secret>@domain) that only they received,
 * and the sender must match too. Channel, token and address are fixed – changing them means delete and create again.
 *
 *   GET    /api/assistant-bots                  location – bots, pairings, setup hints
 *   POST   /api/assistant-bots                  settings – { channel: telegram|email, bot_token | address, name, emoji, template, instructions, agent_id, schedule }
 *   PATCH  /api/assistant-bots/:id              settings – name, emoji, instructions, agent_id, schedule, enabled
 *   DELETE /api/assistant-bots/:id              settings
 *   POST   /api/assistant-bots/:id/webhook      settings – points Telegram at this server again (after an address change)
 *   POST   /api/assistant-bots/:id/pair         location – a pairing code for the signed-in person
 *   DELETE /api/assistant-bots/:id/peers/:peer  own pairing, or settings
 *   POST   /hooks/assistant-bot/:id             public   – Telegram updates (secret token header)
 * Hooks: app.services.assistantBotMail (services/messaging.ts receiveMessage), app.services.assistantBots { idle, runDue }.
 */

const CODE_TTL_MS = 10 * 60_000;
const MAX_PEERS = 50;
/** The hidden test connection of the Test button (address `test:<user id>`) is no paired person: not counted, listed or briefed. */
const REAL = "address NOT LIKE 'test:%'";
const IDLE_NEW_MS = 12 * 3600_000;
const RATE_MAX = 30;
const RATE_WINDOW_MS = 10 * 60_000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const EMAIL = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;
const LOCAL = /^[a-z0-9][a-z0-9._-]{0,40}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const YES = /^\s*(yes|y|ok|okay|ja|j|si|sí|confirm|go|👍)\s*[.!]*\s*$/i;
const NO = /^\s*(no|n|nein|cancel|stop|abbrechen|cancelar|👎)\s*[.!]*\s*$/i;

type Lang = 'en' | 'de' | 'es';
const TEXT: Record<Lang, Record<string, string>> = {
  en: {
    connected: 'Connected! I am your NeatoOS assistant and work as {name}. Ask me anything about your CRM. Send /new for a fresh conversation, /disconnect to unpair this chat.',
    private: 'This assistant is private. To connect, open NeatoOS → AI Assistants → Bots and click "Connect".',
    badCode: 'That pairing code is wrong or has expired. Create a new one in NeatoOS.',
    busy: 'Still working on your last message – one moment.',
    confirm: 'I need your OK for: {what}\nReply YES to go ahead or NO to cancel.',
    approval: 'This needs approval in NeatoOS (AI Assistants → Approvals): {what}',
    cancelled: 'Cancelled – nothing was changed.',
    expired: 'That confirmation has expired. Please ask again.',
    fresh: 'Fresh start – what can I do for you?',
    help: 'Write to me as you would in the NeatoOS chat. /new starts a fresh conversation, /disconnect unpairs this chat.',
    disconnected: 'Disconnected. This chat no longer reaches your assistant.',
    textOnly: 'I can only read text messages for now.',
    error: 'Sorry, that did not work: {msg}',
    noAccess: 'Your NeatoOS login no longer has access to this sub-account, so this chat was disconnected.',
    done: 'Done.',
    off: 'This bot is switched off right now.',
    slow: 'Too many messages – please wait a few minutes.',
    mailSubject: 'Your NeatoOS assistant is connected',
    mailConnected: 'Connected! I am your NeatoOS assistant and work as {name}.\n\nJust reply to this e-mail to talk to me. Important: always write to {address} – save it as a contact. That address is your personal key; mail to the plain bot address is ignored.\n\nStart a new e-mail (instead of a reply) for a fresh conversation.',
    briefing: 'Scheduled: {name}',
    mailSelf: 'Connected! From now on {bot} sends its messages to this e-mail address – for example your morning brief.',
  },
  de: {
    connected: 'Verbunden! Ich bin dein NeatoOS-Assistent und arbeite als {name}. Frag mich alles zu deinem CRM. /new startet eine neue Unterhaltung, /disconnect trennt diesen Chat.',
    private: 'Dieser Assistent ist privat. Zum Verbinden in NeatoOS → KI-Assistenten → Bots auf „Verbinden“ klicken.',
    badCode: 'Der Kopplungscode stimmt nicht oder ist abgelaufen. Erstelle in NeatoOS einen neuen.',
    busy: 'Ich arbeite noch an deiner letzten Nachricht – einen Moment.',
    confirm: 'Ich brauche dein OK für: {what}\nAntworte JA zum Ausführen oder NEIN zum Abbrechen.',
    approval: 'Das braucht eine Freigabe in NeatoOS (KI-Assistenten → Freigaben): {what}',
    cancelled: 'Abgebrochen – nichts wurde geändert.',
    expired: 'Die Bestätigung ist abgelaufen. Bitte frag noch einmal.',
    fresh: 'Neuer Anfang – was kann ich für dich tun?',
    help: 'Schreib mir wie im NeatoOS-Chat. /new startet eine neue Unterhaltung, /disconnect trennt diesen Chat.',
    disconnected: 'Getrennt. Dieser Chat erreicht deinen Assistenten nicht mehr.',
    textOnly: 'Ich kann bisher nur Textnachrichten lesen.',
    error: 'Das hat leider nicht geklappt: {msg}',
    noAccess: 'Dein NeatoOS-Login hat keinen Zugriff mehr auf diesen Sub-Account, deshalb wurde dieser Chat getrennt.',
    done: 'Erledigt.',
    off: 'Dieser Bot ist gerade ausgeschaltet.',
    slow: 'Zu viele Nachrichten – bitte warte ein paar Minuten.',
    mailSubject: 'Dein NeatoOS-Assistent ist verbunden',
    mailConnected: 'Verbunden! Ich bin dein NeatoOS-Assistent und arbeite als {name}.\n\nAntworte einfach auf diese E-Mail, um mit mir zu sprechen. Wichtig: schreib immer an {address} – speichere die Adresse als Kontakt. Sie ist dein persönlicher Schlüssel; Mails an die einfache Bot-Adresse werden ignoriert.\n\nFür eine neue Unterhaltung schreib eine neue E-Mail statt einer Antwort.',
    briefing: 'Geplant: {name}',
    mailSelf: 'Verbunden! Ab jetzt schickt {bot} seine Nachrichten an diese E-Mail-Adresse – zum Beispiel dein Morgen-Briefing.',
  },
  es: {
    connected: '¡Conectado! Soy tu asistente de NeatoOS y trabajo como {name}. Pregúntame lo que quieras sobre tu CRM. /new inicia una conversación nueva, /disconnect desconecta este chat.',
    private: 'Este asistente es privado. Para conectarte, abre NeatoOS → Asistentes de IA → Bots y haz clic en «Conectar».',
    badCode: 'El código de vinculación es incorrecto o ha caducado. Crea uno nuevo en NeatoOS.',
    busy: 'Sigo trabajando en tu último mensaje – un momento.',
    confirm: 'Necesito tu OK para: {what}\nResponde SÍ para continuar o NO para cancelar.',
    approval: 'Esto necesita aprobación en NeatoOS (Asistentes de IA → Aprobaciones): {what}',
    cancelled: 'Cancelado – no se cambió nada.',
    expired: 'La confirmación ha caducado. Vuelve a pedirlo.',
    fresh: 'Empezamos de nuevo – ¿qué puedo hacer por ti?',
    help: 'Escríbeme como en el chat de NeatoOS. /new inicia una conversación nueva, /disconnect desconecta este chat.',
    disconnected: 'Desconectado. Este chat ya no llega a tu asistente.',
    textOnly: 'Por ahora solo puedo leer mensajes de texto.',
    error: 'Lo siento, no funcionó: {msg}',
    noAccess: 'Tu usuario de NeatoOS ya no tiene acceso a esta subcuenta, así que este chat se desconectó.',
    done: 'Hecho.',
    off: 'Este bot está desactivado ahora mismo.',
    slow: 'Demasiados mensajes – espera unos minutos.',
    mailSubject: 'Tu asistente de NeatoOS está conectado',
    mailConnected: '¡Conectado! Soy tu asistente de NeatoOS y trabajo como {name}.\n\nResponde a este correo para hablar conmigo. Importante: escribe siempre a {address} y guárdala como contacto. Esa dirección es tu clave personal; los correos a la dirección simple del bot se ignoran.\n\nEscribe un correo nuevo (en lugar de responder) para una conversación nueva.',
    briefing: 'Programado: {name}',
    mailSelf: '¡Conectado! A partir de ahora {bot} envía sus mensajes a esta dirección de correo, por ejemplo tu resumen matutino.',
  },
};

interface Bot {
  id: string;
  location_id: string;
  channel: 'telegram' | 'email';
  name: string;
  emoji: string;
  template: string;
  instructions: string;
  agent_id: string | null;
  schedule: { time?: string; days?: string[]; prompt?: string };
  secrets: { bot_token?: string; webhook_secret?: string };
  info: { tg_id?: string; username?: string; tg_name?: string; address?: string; webhook_set_at?: string; mail_seen_at?: string };
  enabled: boolean;
  last_error: string | null;
  last_message_at: string | null;
  created_by: string | null;
  created_at: string;
}

/** Telegram has no Markdown we can trust the model with: plain text, links as "text (url)". */
export function plainText(md: string): string {
  return String(md ?? '')
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

/** Long answers as several Telegram messages, cut at a line break where possible. */
export function chunks(text: string, size = TEXT_LIMIT - 96): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > size) {
    let cut = rest.lastIndexOf('\n', size);
    if (cut < size / 2) cut = size;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest) out.push(rest);
  return out.slice(0, 8);
}

/** The new text of a reply mail: quoted lines and the "On … wrote:" tail are dropped. */
export function stripQuoted(body: string): string {
  const lines = String(body ?? '').replace(/\r/g, '').split('\n');
  const out: string[] = [];
  for (const l of lines) {
    if (/^\s*>/.test(l)) break;
    if (/^\s*(On .+wrote:|Am .+schrieb.+:|El .+escribió:|-{2,}\s*Original Message|-{2,}\s*Ursprüngliche Nachricht|From:\s.+@)/i.test(l)) break;
    out.push(l);
  }
  return out.join('\n').trim().slice(0, 20_000);
}

/** All addresses in a To header ("A <a@x>, b@y"), lowercased. */
const addressesOf = (to: string) => [...String(to ?? '').matchAll(/[^\s<>,;"']+@[^\s<>,;"']+/g)].map((m) => m[0].toLowerCase());
const splitAddress = (a: string) => {
  const [local, domain] = a.toLowerCase().split('@');
  const [base, tag] = (local ?? '').split('+');
  return { base, tag: tag ?? '', domain: domain ?? '' };
};
const codeRaw = (s: string) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export const assistantBotsModule: Module = {
  name: 'assistant-bots',
  migrations: [
    [
      '001-init',
      `
      CREATE TABLE assistant_bots (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        channel TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', emoji TEXT NOT NULL DEFAULT '', template TEXT NOT NULL DEFAULT 'blank',
        instructions TEXT NOT NULL DEFAULT '', agent_id TEXT, schedule TEXT NOT NULL DEFAULT '{}',
        secrets TEXT NOT NULL DEFAULT '', info TEXT NOT NULL DEFAULT '{}', external_key TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1, last_error TEXT, last_message_at TEXT,
        created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX assistant_bots_external ON assistant_bots(channel, external_key);
      CREATE TABLE assistant_bot_peers (
        id TEXT PRIMARY KEY, bot_id TEXT NOT NULL REFERENCES assistant_bots(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, address TEXT NOT NULL, label TEXT NOT NULL DEFAULT '',
        tag_hash TEXT NOT NULL DEFAULT '', conversation_id TEXT, pending TEXT, created_at TEXT NOT NULL,
        last_seen_at TEXT, last_briefing_on TEXT
      );
      CREATE UNIQUE INDEX assistant_bot_peers_addr ON assistant_bot_peers(bot_id, address);
      CREATE TABLE assistant_bot_codes (
        code_hash TEXT PRIMARY KEY, bot_id TEXT NOT NULL, user_id TEXT NOT NULL, expires_at TEXT NOT NULL
      );
      CREATE TABLE assistant_bot_seen (bot_id TEXT NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (bot_id, key));
      `,
    ],
  ],
  register(app) {
    const { db, router } = app;
    const svc = () => app.services.agent;
    const fetcher = () => channelFetch(app);
    const work = new Set<Promise<unknown>>();
    const busy = new Set<string>(); // peer ids with a run in progress
    const inflight = new Map<string, string>(); // user id → bot id, while a bot run is being prepared
    const rate = new Map<string, number[]>();

    const toBot = (r: any): Bot => ({
      id: r.id,
      location_id: r.location_id,
      channel: r.channel,
      name: r.name,
      emoji: r.emoji,
      template: r.template,
      instructions: r.instructions,
      agent_id: r.agent_id || null,
      schedule: JSON.parse(r.schedule || '{}'),
      secrets: r.secrets ? JSON.parse(openSecret(app, r.secrets)) : {},
      info: JSON.parse(r.info || '{}'),
      enabled: !!r.enabled,
      last_error: r.last_error,
      last_message_at: r.last_message_at,
      created_by: r.created_by,
      created_at: r.created_at,
    });
    const getBot = (botId: string, locId?: string): Bot | undefined => {
      const r = locId ? db.get('SELECT * FROM assistant_bots WHERE id = ? AND location_id = ?', botId, locId) : db.get('SELECT * FROM assistant_bots WHERE id = ?', botId);
      return r ? toBot(r) : undefined;
    };
    const setInfo = (b: Bot, patch: Partial<Bot['info']>) => db.run('UPDATE assistant_bots SET info = ?, updated_at = ? WHERE id = ?', JSON.stringify({ ...b.info, ...patch }), now(), b.id);
    const noteError = (botId: string, msg: string | null) => db.run('UPDATE assistant_bots SET last_error = ? WHERE id = ?', msg ? msg.slice(0, 300) : null, botId);
    const seen = (botId: string, key: string) => db.run('INSERT OR IGNORE INTO assistant_bot_seen (bot_id, key, at) VALUES (?, ?, ?)', botId, key.slice(0, 200), now()).changes > 0;
    const track = (p: Promise<unknown>) => {
      const q: Promise<unknown> = p.catch((e) => console.error('[assistant-bots]', e)).finally(() => work.delete(q));
      work.add(q);
    };
    const mayManage = (ctx: Ctx) => !!ctx.user && (ctx.user.role === 'admin' || ctx.user.permissions === null || grants(ctx.user.permissions, 'settings'));
    const manage = (ctx: Ctx) => {
      if (!mayManage(ctx)) throw new HttpError(403, 'Bots anlegen und ändern dürfen nur Personen mit Zugriff auf die Einstellungen.');
    };
    const langOf = (userId: string, locId: string): Lang => {
      const l = db.get<{ lang: string | null }>('SELECT lang FROM users WHERE id = ?', userId)?.lang;
      return l === 'de' || l === 'en' || l === 'es' ? l : contentLang(app, locId);
    };
    const say = (lang: Lang, key: string, vars: Record<string, string> = {}) => (TEXT[lang][key] ?? TEXT.en[key]).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
    // Error messages of the assistant are German ids: in the person's language, as in the app.
    const errIn = (lang: Lang, msg: string) => (lang === 'en' ? errorText(msg) : lang === 'es' ? errorTextEs(msg) : msg);
    const tooFast = (peerId: string) => {
      const t = Date.now();
      const xs = (rate.get(peerId) ?? []).filter((x) => t - x < RATE_WINDOW_MS);
      xs.push(t);
      rate.set(peerId, xs);
      return xs.length > RATE_MAX;
    };
    const tz = (locId: string) => app.location(locId)?.timezone || 'Europe/Berlin';

    // --- sending ---------------------------------------------------------------------------------------------------
    const tg = <T = any>(b: Bot, method: string, body?: Record<string, unknown>) => tgCall<T>(fetcher(), b.secrets.bot_token ?? '', method, body, 15_000);
    const tgSend = async (b: Bot, chatId: string, text: string) => {
      for (const part of chunks(plainText(text) || '…')) await tg(b, 'sendMessage', { chat_id: chatId, text: part, disable_web_page_preview: true });
    };
    const mailAddress = (b: Bot, tag?: string) => {
      const { base, domain } = splitAddress(b.info.address ?? '');
      return tag ? `${base}+${tag}@${domain}` : `${base}@${domain}`;
    };
    /** Whether the sub-account really sends e-mail ('log' – the default – only records it). */
    const mailLive = (locId: string) => {
      const p = (app.location(locId)?.settings as any)?.email?.provider;
      return !!p && p !== 'log';
    };
    const MAIL_OFF = 'E-Mail-Versand ist für dieses Sub-Konto noch nicht eingerichtet – E-Mails werden nur gespeichert, nicht verschickt. Richte ihn unter Einstellungen → E-Mail & SMS ein.';
    const mailSend = async (b: Bot, peer: { address: string }, subject: string, text: string, replyTag: string) => {
      const loc = app.location(b.location_id);
      if (!loc) return;
      const body = plainText(text);
      await deliverEmail(loc as any, { to: peer.address, subject: subject.slice(0, 200), text: body, html: textToHtml(body), replyTo: mailAddress(b, replyTag), fromName: b.name });
    };

    // --- pairing ---------------------------------------------------------------------------------------------------
    /** A code typed or sent via /start → the user it was made for (consumed). */
    const takeCode = (b: Bot, raw: string): string | null => {
      const code = codeRaw(raw);
      if (code.length !== 8) return null;
      const row = db.get<{ user_id: string; expires_at: string }>('SELECT user_id, expires_at FROM assistant_bot_codes WHERE code_hash = ? AND bot_id = ?', sha256(code), b.id);
      if (!row) return null;
      db.run('DELETE FROM assistant_bot_codes WHERE code_hash = ?', sha256(code));
      return row.expires_at > now() ? row.user_id : null;
    };
    const userOk = (userId: string, locId: string) => {
      const u = db.get('SELECT * FROM users WHERE id = ?', userId);
      if (!u) return null;
      const user = userFromRow(u);
      return user.role === 'admin' || user.locations.includes(locId) ? user : null;
    };
    const pairPeer = (b: Bot, userId: string, address: string, label: string, tagHash = '') => {
      const cur = db.get<any>('SELECT * FROM assistant_bot_peers WHERE bot_id = ? AND address = ?', b.id, address);
      if (cur) {
        db.run('UPDATE assistant_bot_peers SET user_id = ?, label = ?, tag_hash = ?, conversation_id = NULL, pending = NULL, last_seen_at = ? WHERE id = ?', userId, label.slice(0, 120), tagHash, now(), cur.id);
        return cur.id as string;
      }
      const n = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM assistant_bot_peers WHERE bot_id = ? AND ${REAL}`, b.id)?.n ?? 0;
      if (n >= MAX_PEERS) throw bad('Dieser Bot hat schon die höchste Zahl an verbundenen Personen.');
      const pid = newId();
      db.insert('assistant_bot_peers', { id: pid, bot_id: b.id, user_id: userId, address, label: label.slice(0, 120), tag_hash: tagHash, created_at: now(), last_seen_at: now() });
      return pid;
    };

    // --- talking to the assistant -----------------------------------------------------------------------------------
    type Reply = (text: string) => Promise<void>;
    const describe = (p: any) => [p.title, p.summary].filter(Boolean).join(' – ');
    /** One message from a paired person: run (or confirm) and send the answer back on the same channel. */
    const converse = async (b: Bot, peer: any, text: string, reply: Reply, opts: { automatic?: boolean; fresh?: boolean } = {}) => {
      const lang = langOf(peer.user_id, b.location_id);
      const user = userOk(peer.user_id, b.location_id);
      if (!user) {
        db.run('DELETE FROM assistant_bot_peers WHERE id = ?', peer.id);
        await reply(say(lang, 'noAccess'));
        return;
      }
      if (busy.has(peer.id)) {
        await reply(say(lang, 'busy'));
        return;
      }
      busy.add(peer.id);
      inflight.set(user.id, b.id);
      db.run('UPDATE assistant_bot_peers SET last_seen_at = ? WHERE id = ?', now(), peer.id);
      db.run('UPDATE assistant_bots SET last_message_at = ? WHERE id = ?', now(), b.id);
      try {
        const pending = peer.pending ? JSON.parse(peer.pending) : null;
        let r: any;
        if (pending && !opts.automatic && (YES.test(text) || NO.test(text))) {
          db.run('UPDATE assistant_bot_peers SET pending = NULL WHERE id = ?', peer.id);
          const approve = YES.test(text);
          try {
            r = await svc().confirm({ user, locationId: b.location_id, pendingId: pending.id, token: pending.token, approve });
          } catch (e) {
            await reply(say(lang, (e as HttpError).status === 410 || /abgelaufen|expired/i.test((e as Error).message) ? 'expired' : 'error', { msg: errIn(lang, (e as Error).message) }));
            return;
          }
          if (!approve && !r.text) {
            await reply(say(lang, 'cancelled'));
            return;
          }
        } else {
          if (pending) db.run('UPDATE assistant_bot_peers SET pending = NULL WHERE id = ?', peer.id);
          const stale = !peer.last_seen_at || Date.now() - Date.parse(peer.last_seen_at) > IDLE_NEW_MS;
          let conversationId = opts.fresh || opts.automatic || stale ? null : peer.conversation_id || null;
          const go = () => svc().run({ user, locationId: b.location_id, agentId: b.agent_id, conversationId, text, source: 'bot', automatic: !!opts.automatic, title: opts.automatic ? say(lang, 'briefing', { name: b.name }) : undefined });
          try {
            r = await go();
          } catch (e) {
            if ((e as HttpError).status !== 404 || !conversationId) throw e;
            conversationId = null;
            r = await go();
          }
          if (!opts.automatic) db.run('UPDATE assistant_bot_peers SET conversation_id = ? WHERE id = ?', r.conversation_id, peer.id);
        }
        const parts = [r.text || (r.status === 'error' ? say(lang, 'error', { msg: errIn(lang, r.error || '?') }) : '')];
        const ask = (r.pending ?? []).find((p: any) => !p.deferred);
        const later = (r.pending ?? []).filter((p: any) => p.deferred);
        if (ask && !opts.automatic) {
          db.run('UPDATE assistant_bot_peers SET pending = ? WHERE id = ?', JSON.stringify({ id: ask.id, token: ask.token }), peer.id);
          parts.push(say(lang, 'confirm', { what: describe(ask) }));
        }
        for (const p of later) parts.push(say(lang, 'approval', { what: describe(p) }));
        await reply(parts.filter(Boolean).join('\n\n') || say(lang, 'done'));
      } catch (e) {
        const msg = (e as Error).message;
        await reply(say(lang, /arbeitet in dieser Unterhaltung noch/.test(msg) ? 'busy' : 'error', { msg: errIn(lang, msg) })).catch(() => undefined);
      } finally {
        busy.delete(peer.id);
        if (inflight.get(user.id) === b.id) inflight.delete(user.id);
      }
    };

    // The bot's instructions and how to write on this channel – only for runs that come from a bot.
    app.services.agentPromptExtras = [
      ...(app.services.agentPromptExtras ?? []),
      (i: { user: { id: string }; source: string; conversationId?: string }) => {
        if (i.source !== 'bot') return '';
        const viaConv = i.conversationId ? db.get<{ bot_id: string }>('SELECT bot_id FROM assistant_bot_peers WHERE conversation_id = ? AND user_id = ?', i.conversationId, i.user.id)?.bot_id : undefined;
        const b = getBot(viaConv ?? inflight.get(i.user.id) ?? '');
        if (!b) return '';
        const where = b.channel === 'telegram' ? 'Telegram' : 'E-Mail';
        return [
          `# Bot „${b.name}“ (${where})`,
          `Du antwortest gerade über ${where}, nicht im NeatoOS-Chat: kurze Antworten in einfachem Text, keine Tabellen und kein Markdown, Links als volle Adresse. Es gibt keine Knöpfe und keine Seitenansicht – braucht eine Änderung eine Bestätigung, fragt NeatoOS die Person selbst (sie antwortet JA oder NEIN).`,
          b.instructions ? `Anweisungen für diesen Bot:\n${b.instructions}` : '',
        ]
          .filter(Boolean)
          .join('\n');
      },
    ];

    // --- Telegram ----------------------------------------------------------------------------------------------------
    const handleTelegram = async (b: Bot, m: NonNullable<ReturnType<typeof parseUpdate>>) => {
      const chat = m.chatId;
      const peer = db.get<any>('SELECT * FROM assistant_bot_peers WHERE bot_id = ? AND address = ?', b.id, chat);
      const lang = peer ? langOf(peer.user_id, b.location_id) : contentLang(app, b.location_id);
      const reply: Reply = (text) => tgSend(b, chat, text);
      const body = (m.body ?? '').trim();
      // Pairing: /start p_<code> from the deep link, or the code typed into the chat.
      const startCode = m.start && m.start.startsWith('p_') ? m.start.slice(2) : null;
      const typed = !peer && /^[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}$/.test(body) ? body : null;
      if (startCode || typed) {
        const userId = takeCode(b, startCode ?? typed!);
        const user = userId ? userOk(userId, b.location_id) : null;
        if (!user) return reply(say(lang, 'badCode'));
        pairPeer(b, user.id, chat, m.username ? `@${m.username}` : m.name || chat);
        return reply(say(langOf(user.id, b.location_id), 'connected', { name: user.name }));
      }
      if (!peer) {
        // One hint per chat and hour – a stranger who finds the bot learns nothing else.
        if (seen(b.id, `nudge:${chat}:${new Date().toISOString().slice(0, 13)}`)) await reply(say(lang, 'private'));
        return;
      }
      if (!b.enabled) return reply(say(lang, 'off'));
      if (/^\/(start|help)\b/i.test(body)) return reply(say(lang, 'help'));
      if (/^\/disconnect\b/i.test(body)) {
        db.run('DELETE FROM assistant_bot_peers WHERE id = ?', peer.id);
        return reply(say(lang, 'disconnected'));
      }
      if (/^\/new\b/i.test(body)) {
        db.run('UPDATE assistant_bot_peers SET conversation_id = NULL, pending = NULL WHERE id = ?', peer.id);
        const rest = body.replace(/^\/new\S*\s*/i, '');
        if (!rest) return reply(say(lang, 'fresh'));
        return converse(b, { ...peer, conversation_id: null, pending: null }, rest, reply, { fresh: true });
      }
      if (m.media || !body) return reply(say(lang, 'textOnly'));
      if (tooFast(peer.id)) return reply(say(lang, 'slow'));
      // "typing…" while the assistant works (Telegram shows it for about 5 seconds).
      const typing = () => tg(b, 'sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => undefined);
      void typing();
      const timer = setInterval(typing, 4500);
      try {
        await converse(b, peer, body, reply);
      } finally {
        clearInterval(timer);
      }
    };

    router.post('/hooks/assistant-bot/:id', 'public', async (ctx) => {
      const b = getBot(ctx.params.id);
      if (!b || b.channel !== 'telegram' || !b.secrets.webhook_secret) throw notFound();
      if (!safeEqual(header(ctx.req.headers, 'x-telegram-bot-api-secret-token'), b.secrets.webhook_secret)) throw new HttpError(401, 'Secret-Token stimmt nicht');
      const m = parseUpdate(ctx.body);
      // Groups, channels and other bots are ignored: a bot talks to one person at a time.
      if (!m || m.chatType !== 'private' || m.isBot) return { ok: true, skipped: true };
      if (!seen(b.id, `u:${m.updateId}`)) return { ok: true, duplicate: true };
      // Answer Telegram at once (it would retry a slow webhook); the assistant replies with its own message.
      track(
        handleTelegram(b, m).catch((e) => {
          noteError(b.id, (e as Error).message);
          throw e;
        }),
      );
      return { ok: true };
    });

    const setWebhook = async (b: Bot) => {
      const url = `${app.baseUrl()}/hooks/assistant-bot/${b.id}`;
      if (!url.startsWith('https://')) {
        noteError(b.id, 'Telegram braucht eine öffentliche https-Adresse (PGHL_BASE_URL)');
        return false;
      }
      try {
        await tg(b, 'setWebhook', { url, secret_token: b.secrets.webhook_secret, allowed_updates: ['message'], max_connections: 10 });
        await tg(b, 'setMyCommands', { commands: [{ command: 'new', description: 'Fresh conversation' }, { command: 'help', description: 'How this works' }, { command: 'disconnect', description: 'Unpair this chat' }] }).catch(() => undefined);
      } catch (e) {
        noteError(b.id, (e as Error).message);
        return false;
      }
      setInfo(b, { webhook_set_at: now() });
      noteError(b.id, null);
      return true;
    };

    // --- e-mail ------------------------------------------------------------------------------------------------------
    const handleMail = async (b: Bot, from: string, subject: string, body: string, tag: string) => {
      const text = stripQuoted(body);
      if (!tag) {
        // Mail to the plain address only pairs: the code (subject or body) from the app, once.
        const userId = takeCode(b, (subject.match(/[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}/) ?? text.match(/[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}/) ?? [''])[0]);
        const user = userId ? userOk(userId, b.location_id) : null;
        if (!user) return;
        const secret = token(9).toLowerCase().replace(/[^a-z0-9]/g, 'x');
        pairPeer(b, user.id, from, from, sha256(secret));
        const lang = langOf(user.id, b.location_id);
        await mailSend(b, { address: from }, say(lang, 'mailSubject'), say(lang, 'mailConnected', { name: user.name, address: mailAddress(b, secret) }), secret);
        return;
      }
      const peer = db.get<any>('SELECT * FROM assistant_bot_peers WHERE bot_id = ? AND tag_hash = ?', b.id, sha256(tag));
      // The personal address and the sender must both match – anyone else is ignored without an answer.
      if (!peer || peer.address !== from) return;
      const lang = langOf(peer.user_id, b.location_id);
      const isReply = /^(re|aw|sv):/i.test(subject.trim());
      const reply: Reply = (t) => mailSend(b, peer, isReply ? subject : `Re: ${subject || b.name}`, t, tag);
      if (!b.enabled) return reply(say(lang, 'off'));
      if (!text) return;
      if (tooFast(peer.id)) return reply(say(lang, 'slow'));
      await converse(b, peer, text, reply, { fresh: !isReply && !peer.pending });
    };

    /** receiveMessage asks first: mail to a bot's address is the assistant's, not the inbox's. */
    app.services.assistantBotMail = (locationId: string, input: { from: string; subject?: string; body: string; to?: string }): boolean => {
      const to = addressesOf(input.to ?? '');
      if (!to.length) return false;
      const bots = db.all<any>(`SELECT * FROM assistant_bots WHERE location_id = ? AND channel = 'email'`, locationId).map(toBot);
      for (const b of bots) {
        const own = splitAddress(b.info.address ?? '');
        const hit = to.map(splitAddress).find((a) => a.base === own.base && a.domain === own.domain);
        if (!hit) continue;
        if (!b.info.mail_seen_at) setInfo(b, { mail_seen_at: now() });
        const from = String(input.from ?? '').trim().toLowerCase();
        // Loops and robots: our own mail, bounces and auto-replies never reach the assistant.
        if (from === mailAddress(b) || /mailer-daemon|postmaster|no-?reply/i.test(from) || /^(auto(matic)? ?(reply|antwort)|out of office|abwesen)/i.test(String(input.subject ?? ''))) return true;
        track(handleMail(b, from, String(input.subject ?? ''), input.body, hit.tag));
        return true;
      }
      return false;
    };

    // --- scheduled messages (Morning briefing …) ---------------------------------------------------------------------
    const weekday = (at: Date, zone: string) => new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: zone }).format(at).toLowerCase().slice(0, 3);
    /** The scheduled message to one paired person, on the bot's channel. Automatic: it reads and reports; changes wait for the person. */
    const brief = (b: Bot, peer: any, today: string) => {
      const prompt = b.schedule.prompt || b.instructions || b.name;
      const reply: Reply = b.channel === 'telegram' ? (t) => tgSend(b, peer.address, t) : (t) => mailSend(b, peer, `${b.emoji ? `${b.emoji} ` : ''}${b.name} – ${today}`, t, '');
      return converse(b, peer, prompt, reply, { automatic: true });
    };
    const runDue = async (at: Date = new Date()) => {
      let sent = 0;
      const rows = db.all<any>(`SELECT * FROM assistant_bots WHERE enabled = 1 AND json_extract(schedule, '$.time') IS NOT NULL`).map(toBot);
      for (const b of rows) {
        const zone = tz(b.location_id);
        const time = b.schedule.time ?? '';
        if (!TIME.test(time)) continue;
        const [h, mi] = time.split(':').map(Number);
        const [ch, cm] = hmInTz(at, zone).split(':').map(Number);
        const late = ch * 60 + cm - (h * 60 + mi);
        if (late < 0 || late > 60) continue;
        const days = b.schedule.days?.length ? b.schedule.days : [...DAYS];
        if (!days.includes(weekday(at, zone))) continue;
        const today = ymdInTz(at, zone);
        for (const peer of db.all<any>(`SELECT * FROM assistant_bot_peers WHERE bot_id = ? AND ${REAL} AND COALESCE(last_briefing_on, '') <> ?`, b.id, today)) {
          db.run('UPDATE assistant_bot_peers SET last_briefing_on = ? WHERE id = ?', today, peer.id);
          await brief(b, peer, today).catch((e) => noteError(b.id, (e as Error).message));
          sent++;
        }
      }
      return sent;
    };
    let lastTick = 0;
    app.onTick(async () => {
      if (Date.now() - lastTick < 55_000) return;
      lastTick = Date.now();
      await runDue();
      db.run('DELETE FROM assistant_bot_codes WHERE expires_at < ?', now());
      db.run('DELETE FROM assistant_bot_seen WHERE at < ?', new Date(Date.now() - 3 * 864e5).toISOString());
    });

    // --- web API -----------------------------------------------------------------------------------------------------
    const cleanSchedule = (v: unknown): Bot['schedule'] => {
      if (!v || typeof v !== 'object') return {};
      const s = v as Record<string, unknown>;
      const time = String(s.time ?? '').trim();
      if (!time) return {};
      if (!TIME.test(time)) throw bad('Uhrzeit bitte als HH:MM (z. B. 07:30)');
      const days = Array.isArray(s.days) ? s.days.map(String).filter((d) => (DAYS as readonly string[]).includes(d)) : [];
      return { time, days: days.length ? days : [...DAYS], prompt: str(s.prompt, 'Auftrag', { max: 2000 }) || undefined };
    };
    const cleanAgent = (ctx: Ctx, v: unknown): string | null => {
      if (!v) return null;
      const list = (app.services.agentDefs?.listFor(ctx.user, ctx.locationId) ?? []) as { id: string }[];
      if (!list.some((a) => a.id === String(v))) throw bad('Diesen Agenten gibt es hier nicht');
      return String(v);
    };
    const peersOut = (b: Bot, ctx: Ctx) => {
      const all = db.all<any>(`SELECT p.id, p.user_id, p.label, p.created_at, p.last_seen_at, u.name AS user_name FROM assistant_bot_peers p LEFT JOIN users u ON u.id = p.user_id WHERE p.bot_id = ? AND p.${REAL} ORDER BY p.created_at`, b.id);
      const mine = (p: any) => p.user_id === ctx.user?.id;
      return (mayManage(ctx) ? all : all.filter(mine)).map((p) => ({ id: p.id, user_name: p.user_name ?? '', label: p.label, mine: mine(p), created_at: p.created_at, last_seen_at: p.last_seen_at }));
    };
    const out = (b: Bot, ctx: Ctx) => {
      const peers = peersOut(b, ctx);
      const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM assistant_bot_peers WHERE bot_id = ? AND ${REAL}`, b.id)?.n ?? 0;
      return {
        id: b.id,
        channel: b.channel,
        name: b.name,
        emoji: b.emoji,
        template: b.template,
        instructions: b.instructions,
        agent_id: b.agent_id,
        schedule: b.schedule,
        enabled: b.enabled,
        username: b.info.username ?? null,
        link: b.info.username ? deepLink(b.info.username) : null,
        address: b.channel === 'email' ? mailAddress(b) : null,
        webhook_set: !!b.info.webhook_set_at,
        // E-mail: when mail to the address first reached NeatoOS – null means the routing is not set up (yet).
        mail_seen_at: b.channel === 'email' ? (b.info.mail_seen_at ?? null) : null,
        status: total > 0 ? 'connected' : 'waiting',
        connected_count: total,
        peers,
        paired: peers.some((p) => p.mine),
        token_set: !!b.secrets.bot_token,
        last_error: b.last_error ? ((l) => (l === 'en' ? errorText(b.last_error!) : l === 'es' ? errorTextEs(b.last_error!) : b.last_error))(dataLang(ctx.req)) : null,
        last_message_at: b.last_message_at,
        created_at: b.created_at,
      };
    };

    router.get('/api/assistant-bots', 'location', (ctx) => {
      const loc = app.location(ctx.locationId);
      const bots = db.all<any>('SELECT * FROM assistant_bots WHERE location_id = ? ORDER BY created_at', ctx.locationId).map(toBot);
      return {
        bots: bots.map((b) => out(b, ctx)),
        can_manage: mayManage(ctx),
        public_https: app.baseUrl().startsWith('https://'),
        sender: (loc?.settings as any)?.email?.fromEmail ?? '',
        // the person's own login address: "Send it to my e-mail" delivers there
        my_email: ctx.user?.email ?? '',
        mail_live: mailLive(ctx.locationId),
      };
    });

    router.post('/api/assistant-bots', 'location', async (ctx) => {
      manage(ctx);
      const b = ctx.body ?? {};
      const channel = b.channel === 'email' ? 'email' : b.channel === 'telegram' ? 'telegram' : null;
      if (!channel) throw bad('Kanal: telegram oder email');
      const botId = newId();
      let name = str(b.name, 'Name', { max: 80 });
      const secrets: Bot['secrets'] = {};
      const info: Bot['info'] = {};
      let external = '';
      if (channel === 'telegram') {
        const t = str(b.bot_token, 'Bot-Token', { required: true, max: 100 }).replace(/\s+/g, '');
        if (!BOT_TOKEN.test(t)) throw bad('Bot-Token sieht ungültig aus (Format 123456789:ABC… von @BotFather)');
        let me: any;
        try {
          me = await tgCall(fetcher(), t, 'getMe', undefined, 10_000);
        } catch (e) {
          throw bad(`Telegram lehnt den Token ab: ${(e as Error).message}`);
        }
        if (!me?.is_bot) throw bad('Der Token gehört zu keinem Bot');
        const tgId = String(me.id);
        // One bot, one job: a bot that already serves a customer inbox would lose its webhook.
        if (accountsOf(app, 'telegram').some((a) => String(a.info?.id ?? '') === tgId)) throw bad('Dieser Telegram-Bot ist schon als Kanal im Posteingang verbunden. Lege bei @BotFather einen eigenen Bot für den Assistenten an.');
        external = `tg:${tgId}`;
        secrets.bot_token = t;
        secrets.webhook_secret = token(24);
        info.tg_id = tgId;
        info.username = String(me.username ?? '').replace(/[^\w]/g, '');
        info.tg_name = String(me.first_name ?? '').slice(0, 80);
        if (!name) name = info.tg_name || info.username || 'Assistant';
      } else {
        const address = str(b.address, 'E-Mail-Adresse', { required: true, max: 120 }).trim().toLowerCase();
        if (!EMAIL.test(address)) throw bad('Bitte eine gültige E-Mail-Adresse angeben');
        const { base, tag } = splitAddress(address);
        if (tag || !LOCAL.test(base)) throw bad('Die Bot-Adresse darf nur Buchstaben, Ziffern, Punkt, Binde- und Unterstrich enthalten (kein +).');
        external = address;
        info.address = address;
        if (!name) name = base.charAt(0).toUpperCase() + base.slice(1);
      }
      if (db.get('SELECT 1 FROM assistant_bots WHERE channel = ? AND external_key = ?', channel, external)) throw bad('Dieser Bot ist schon angelegt');
      db.insert('assistant_bots', {
        id: botId,
        location_id: ctx.locationId,
        channel,
        name,
        emoji: str(b.emoji, 'Emoji', { max: 8 }),
        template: str(b.template, 'Vorlage', { max: 40 }) || 'blank',
        instructions: str(b.instructions, 'Anweisungen', { max: 4000 }),
        agent_id: cleanAgent(ctx, b.agent_id),
        schedule: JSON.stringify(cleanSchedule(b.schedule)),
        secrets: Object.keys(secrets).length ? sealSecret(app, JSON.stringify(secrets)) : '',
        info: JSON.stringify(info),
        external_key: external,
        enabled: 1,
        created_by: ctx.user?.id ?? null,
        created_at: now(),
        updated_at: now(),
      });
      if (channel === 'telegram') await setWebhook(getBot(botId)!);
      return out(getBot(botId)!, ctx);
    });

    router.patch('/api/assistant-bots/:id', 'location', (ctx) => {
      manage(ctx);
      const b = getBot(ctx.params.id, ctx.locationId);
      if (!b) throw notFound('Bot nicht gefunden');
      const body = ctx.body ?? {};
      if (['channel', 'bot_token', 'address'].some((k) => body[k] !== undefined)) throw bad('Kanal, Token und Adresse lassen sich nicht ändern – Bot löschen und neu anlegen.');
      const set: Record<string, string | number | null> = { updated_at: now() };
      if (body.name !== undefined) set.name = str(body.name, 'Name', { max: 80 }) || b.name;
      if (body.emoji !== undefined) set.emoji = str(body.emoji, 'Emoji', { max: 8 });
      if (body.instructions !== undefined) set.instructions = str(body.instructions, 'Anweisungen', { max: 4000 });
      if (body.agent_id !== undefined) set.agent_id = cleanAgent(ctx, body.agent_id);
      if (body.schedule !== undefined) set.schedule = JSON.stringify(cleanSchedule(body.schedule));
      if (body.enabled !== undefined) set.enabled = body.enabled ? 1 : 0;
      const keys = Object.keys(set);
      db.run(`UPDATE assistant_bots SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => set[k] as Param), b.id);
      return out(getBot(b.id)!, ctx);
    });

    router.delete('/api/assistant-bots/:id', 'location', async (ctx) => {
      manage(ctx);
      const b = getBot(ctx.params.id, ctx.locationId);
      if (!b) throw notFound('Bot nicht gefunden');
      if (b.channel === 'telegram') await tg(b, 'deleteWebhook', {}).catch(() => undefined);
      db.run('DELETE FROM assistant_bot_codes WHERE bot_id = ?', b.id);
      db.run('DELETE FROM assistant_bot_seen WHERE bot_id = ?', b.id);
      db.run('DELETE FROM assistant_bot_peers WHERE bot_id = ?', b.id);
      db.run('DELETE FROM assistant_bots WHERE id = ?', b.id);
      return { ok: true, id: b.id, name: b.name };
    });

    router.post('/api/assistant-bots/:id/webhook', 'location', async (ctx) => {
      manage(ctx);
      const b = getBot(ctx.params.id, ctx.locationId);
      if (!b || b.channel !== 'telegram') throw notFound('Bot nicht gefunden');
      if (!(await setWebhook(b))) throw new HttpError(502, getBot(b.id)?.last_error || 'Webhook nicht gesetzt');
      return out(getBot(b.id)!, ctx);
    });

    router.post('/api/assistant-bots/:id/pair', 'location', async (ctx) => {
      const u = ctx.user;
      if (!u || ctx.via !== 'session') throw new HttpError(403, 'Koppeln geht nur angemeldet im Browser.');
      const b = getBot(ctx.params.id, ctx.locationId);
      if (!b) throw notFound('Bot nicht gefunden');
      // Pairing hands over the person's assistant: the code comes from the system's random source, never Math.random.
      const raw = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
      db.run('DELETE FROM assistant_bot_codes WHERE (bot_id = ? AND user_id = ?) OR expires_at < ?', b.id, u.id, now());
      const expires = new Date(Date.now() + CODE_TTL_MS).toISOString();
      db.insert('assistant_bot_codes', { code_hash: sha256(raw), bot_id: b.id, user_id: u.id, expires_at: expires });
      ctx.skipAfterWrite = true;
      const code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
      const link = b.info.username ? deepLink(b.info.username, `p_${raw}`) : null;
      return {
        code,
        expires_at: expires,
        link,
        // Scan with the phone's camera: opens the bot in Telegram with the code filled in.
        qr_svg: link ? await QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#111827', light: '#ffffff' } }) : null,
        address: b.channel === 'email' ? mailAddress(b) : null,
        mailto: b.channel === 'email' ? `mailto:${mailAddress(b)}?subject=${encodeURIComponent(code)}&body=${encodeURIComponent(code)}` : null,
      };
    });

    // Test: talk to the bot right here. It is the bot's real path (its instructions, the agent it speaks as, YES/NO before
    // changes, the scheduled message) through a hidden test connection of the person – only the channel is the browser.
    router.post('/api/assistant-bots/:id/test', 'location', async (ctx) => {
      const u = ctx.user;
      if (!u || ctx.via !== 'session') throw new HttpError(403, 'Testen geht nur angemeldet im Browser.');
      const b = getBot(ctx.params.id, ctx.locationId);
      if (!b) throw notFound('Bot nicht gefunden');
      const scheduled = ctx.body.scheduled === true;
      const text = scheduled ? b.schedule.prompt || b.instructions || b.name : str(ctx.body.text, 'Nachricht', { required: true, max: 4000 });
      const address = `test:${u.id}`;
      let peer = db.get<any>('SELECT * FROM assistant_bot_peers WHERE bot_id = ? AND address = ?', b.id, address);
      if (!peer) {
        db.insert('assistant_bot_peers', { id: newId(), bot_id: b.id, user_id: u.id, address, label: 'Test', tag_hash: '', created_at: now(), last_seen_at: now() });
        peer = db.get<any>('SELECT * FROM assistant_bot_peers WHERE bot_id = ? AND address = ?', b.id, address);
      }
      if (tooFast(peer.id)) return { replies: [say(langOf(u.id, b.location_id), 'slow')], waiting: false };
      const replies: string[] = [];
      ctx.skipAfterWrite = true;
      await converse(b, peer, text, async (t) => void replies.push(plainText(t)), { automatic: scheduled, fresh: ctx.body.fresh === true });
      const waiting = !!db.get<{ pending: string | null }>('SELECT pending FROM assistant_bot_peers WHERE id = ?', peer.id)?.pending;
      return { replies, waiting, conversation_id: db.get<{ conversation_id: string | null }>('SELECT conversation_id FROM assistant_bot_peers WHERE id = ?', peer.id)?.conversation_id ?? null };
    });

    // E-mail without incoming mail: deliver the bot's messages (the morning brief …) to the person's own login address. Sending
    // needs nothing but the sub-account's sender, and the login address is already the person's – no code to mail in.
    router.post('/api/assistant-bots/:id/pair-self', 'location', async (ctx) => {
      const u = ctx.user;
      if (!u || ctx.via !== 'session') throw new HttpError(403, 'Koppeln geht nur angemeldet im Browser.');
      const b = getBot(ctx.params.id, ctx.locationId);
      if (!b || b.channel !== 'email') throw notFound('Bot nicht gefunden');
      const address = String(u.email ?? '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw bad('Dein Konto hat keine gültige E-Mail-Adresse.');
      if (!mailLive(b.location_id)) throw bad(MAIL_OFF);
      const secret = token(9).toLowerCase().replace(/[^a-z0-9]/g, 'x');
      pairPeer(b, u.id, address, address, sha256(secret));
      const lang = langOf(u.id, b.location_id);
      // With incoming mail working, replies reach the bot too – then the mail says how; otherwise it only announces the messages.
      const text = b.info.mail_seen_at ? say(lang, 'mailConnected', { name: u.name, address: mailAddress(b, secret) }) : say(lang, 'mailSelf', { bot: b.name });
      ctx.skipAfterWrite = true;
      await mailSend(b, { address }, say(lang, 'mailSubject'), text, secret);
      return out(getBot(b.id)!, ctx);
    });

    // "Send my brief now": the scheduled message right away to the person's own connected chat or mailbox – to see it arrive.
    router.post('/api/assistant-bots/:id/send-now', 'location', async (ctx) => {
      const u = ctx.user;
      if (!u || ctx.via !== 'session') throw new HttpError(403, 'Testen geht nur angemeldet im Browser.');
      const b = getBot(ctx.params.id, ctx.locationId);
      if (!b) throw notFound('Bot nicht gefunden');
      const peers = db.all<any>(`SELECT * FROM assistant_bot_peers WHERE bot_id = ? AND user_id = ? AND ${REAL}`, b.id, u.id);
      if (!peers.length) throw bad('Verbinde zuerst dein Telegram bzw. deine E-Mail mit diesem Bot – dorthin schickt er die Nachricht.');
      if (b.channel === 'email' && !mailLive(b.location_id)) throw bad(MAIL_OFF);
      ctx.skipAfterWrite = true;
      const today = ymdInTz(new Date(), tz(b.location_id));
      for (const peer of peers) await brief(b, peer, today);
      return { sent: peers.length };
    });

    router.delete('/api/assistant-bots/:id/peers/:peer', 'location', (ctx) => {
      const b = getBot(ctx.params.id, ctx.locationId);
      if (!b) throw notFound('Bot nicht gefunden');
      const p = db.get<any>('SELECT * FROM assistant_bot_peers WHERE id = ? AND bot_id = ?', ctx.params.peer, b.id);
      if (!p) throw notFound('Verbindung nicht gefunden');
      if (p.user_id !== ctx.user?.id) manage(ctx);
      db.run('DELETE FROM assistant_bot_peers WHERE id = ?', p.id);
      return { ok: true };
    });

    /** Scheduled jobs (assistant-jobs.ts): a finished result to one person through a bot they paired. False = not paired there. */
    const sendTo = async (botId: string, userId: string, title: string, text: string): Promise<boolean> => {
      const row = db.get<any>('SELECT * FROM assistant_bots WHERE id = ? AND enabled = 1', botId);
      if (!row) return false;
      const b = toBot(row);
      const peer = db.get<any>(`SELECT * FROM assistant_bot_peers WHERE bot_id = ? AND user_id = ? AND ${REAL} ORDER BY created_at LIMIT 1`, b.id, userId);
      if (!peer) return false;
      if (b.channel === 'telegram') await tgSend(b, peer.address, `${title}\n\n${text}`);
      else await mailSend(b, peer, title, text, '');
      return true;
    };
    app.services.assistantBots = { idle: async () => void (await Promise.all([...work])), runDue, sendTo };
  },
};
