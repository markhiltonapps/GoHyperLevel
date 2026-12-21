import type { Module } from '../core/app.js';
import type { Tool } from './mcp.js';
import { callRoute } from '../services/route-call.js';
import { pageUrl } from '../services/site-render.js';
import { HttpError, bad, html, notFound, str, text, clampLimit, type Ctx } from '../core/http.js';
import { jsonForScript, publicPage } from '../core/page.js';
import { escapeHtml } from '../core/template.js';
import { id, now, token } from '../core/util.js';
import { VOICE_CHAT_SOURCE } from '../services/ai-context.js';
import { logActivity, upsertContact } from '../services/contacts.js';
import { getOrCreateConversation, notifyTeam } from '../services/messaging.js';
import { MAX_TTS_CHARS, asHttp, loadVoiceSettings, peekConnection, synthesize, transcribe } from '../services/voice-engine.js';
import { contentLang } from '../i18n/content-lang.js';
import { installChatLive } from './livechat-live.js';
import { contrast, luminance } from '../services/form-themes.js';

/**
 * Live chat for any website: a bubble (widget.js) opens a small chat window (an iframe from this
 * server). Visitors' messages land in Konversationen; replies there (channel „Chat“) appear in the window.
 *
 * Voice mode (docs/livechat-voice.md): with `chat.voice` on, the window gets a microphone button. The visitor talks, the
 * words become an ordinary chat message (source „Live-Chat (Sprache)“), the KI-Assistent's chat bot answers it as usual –
 * knowledge, lead capture, booking, handoff – but briefly and speakable, and the window reads the answer aloud and listens
 * again. Recognition runs in the browser (Web Speech API) or, where the browser has none, on the sub-account's own
 * speech-to-text provider; the answer is spoken by the sub-account's own text-to-speech provider (Einstellungen → Stimme)
 * or by the browser's voice.
 */

/** A recording a visitor may send for transcription (browsers without speech recognition): about a minute of Opus. */
/** The AI assistant's tool: a talking bot on a website, without phone or Twilio. */
const TOOLS: Tool[] = [
  {
    name: 'ghl_website_voice_agent',
    title: 'Sprach-Bot für die Website einrichten',
    description:
      'Richtet einen KI-Sprach-Bot im Browser für eine Website/einen Funnel ein – ohne Telefon und ohne Twilio: Besucher tippen im Chat-Fenster auf das Mikrofon, sprechen und hören die Antwort. Schaltet den Chat-Bot des KI-Assistenten dauerhaft ein (Wissen: Texte der Website-Seiten, FAQ-Blöcke, Projektprofil, optional Fakten), den Live-Chat mit Sprachmodus an und zeigt den Chat auf der gewählten Website. Name, Anweisungen (Rolle, Ablauf, Grenzen), Begrüßung und Erkennungssprache optional. Ergebnis: Website-Link, Stimme (eigener Anbieter oder Browser) und die nächsten Schritte.',
    inputSchema: {
      type: 'object',
      properties: {
        location_id: { type: 'string', description: 'Sub-Account/Projekt-ID (aus ghl_list_projects)' },
        site: { type: 'string', description: 'Website/Funnel: ID, Pfad (slug) oder Link /p/<slug>; leer, wenn es nur eine gibt' },
        bot_name: { type: 'string', description: 'Name des Bots, z. B. „Sam“' },
        instructions: { type: 'string', description: 'Rolle, Ablauf und Grenzen des Bots in der Sprache der Besucher (z. B. keine Diagnosen, keine Preise erfinden, bei Notfällen …)' },
        facts: { type: 'string', description: 'Feste Fakten: Öffnungszeiten, Adresse, Leistungen …' },
        title: { type: 'string', description: 'Titel des Chat-Fensters' },
        greeting: { type: 'string', description: 'Begrüßung im Chat-Fenster' },
        voice_lang: { type: 'string', description: 'Erkennungssprache, z. B. en-US oder de-DE; leer = Sprache der Website' },
        color: { type: 'string', description: 'Farbe des Chat-Buttons als #rrggbb' },
      },
      required: ['location_id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    klassFor: () => 'write',
    run: async (call, a: any) => {
      const { location_id, ...body } = a;
      return call.api('POST', '/api/livechat/voice-agent', { body, location: location_id });
    },
  },
];

export const MAX_VOICE_BYTES = 2 * 1024 * 1024;
/** Spoken answers plus transcriptions per sub-account and day: the providers bill per use and the visitors are anonymous. */
export const VOICE_DAILY_CAP = 1500;
/** A spoken answer is fetched while the conversation is live – not for old messages. */
const SPEECH_MAX_AGE_MS = 15 * 60_000;
/** How long one "wait for the answer" request may be held open. */
const MAX_WAIT_S = 25;
const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/;
const langOf = (v: unknown): string => (typeof v === 'string' && LANG_RE.test(v.trim()) ? v.trim() : '');

const recent = new Map<string, number[]>();
function limited(key: string, max = 30) {
  const t = Date.now();
  const list = (recent.get(key) ?? []).filter((x) => t - x < 60_000);
  list.push(t);
  recent.set(key, list);
  return list.length > max;
}

const daily = new Map<string, number>();
/** Counts one paid voice call for the sub-account today; true when today's cap is used up. */
function overDailyCap(locId: string): boolean {
  const key = `${locId}:${new Date().toISOString().slice(0, 10)}`;
  const n = (daily.get(key) ?? 0) + 1;
  if (daily.size > 5000) daily.clear();
  daily.set(key, n);
  return n > VOICE_DAILY_CAP;
}

/** Chat text → what should be read aloud: no links, no markup, no emoji. */
export function speakable(s: string): string {
  return String(s ?? '')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[*_#`>|~]+/g, ' ')
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The chat window's default title and greeting in each content language (server/i18n/content-lang.ts). */
const CHAT_TITLE = { de: 'Fragen? Schreib uns!', en: 'Questions? Message us!' } as const;
const CHAT_GREETING = { de: 'Hallo 👋 Wie können wir helfen?', en: 'Hi 👋 How can we help?' } as const;

// Spoken answers by message id. A promise, so the bot can start the synthesis the moment it writes a spoken answer
// (app.services.chatSpeech.prewarm) and the widget's request just waits for it.
const speechCache = new Map<string, Promise<{ mime: string; data: Buffer }>>();

export const livechatModule: Module = {
  name: 'livechat',
  migrations: [
    [
      '001-init',
      `
      CREATE TABLE chat_visitors (
        token TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE, page TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
      );
      `,
    ],
  ],
  register(app) {
    const { db, router } = app;
    app.services.mcpTools = [...(app.services.mcpTools ?? []), ...TOOLS];
    // The NeatoOS Agent: a talking bot for a website is this tool, not the phone agent.
    app.services.agentPromptExtras = [
      ...(app.services.agentPromptExtras ?? []),
      (i: { automatic: boolean }) =>
        i.automatic
          ? ''
          : [
              '# Sprach-Bot für Websites (Voice-Agent im Browser)',
              'Will die Person einen KI-Sprach-Bot/Voice-Agent für ihre Website („Besucher sollen mit der Website sprechen“): das ist der Live-Chat mit Sprachmodus und dem Chat-Bot des KI-Assistenten – kein Telefon, kein Twilio, keine Telefon-KI (voice-ai), kein eigener KI-Agent. Richte ihn mit ghl_website_voice_agent ein (Website, Name, Anweisungen mit Rolle, Ablauf und Grenzen, Fakten, Begrüßung, Erkennungssprache), nachdem du die Website gefunden hast. Für Terminbuchung zusätzlich einen Kalender und den Kalender-Block/Buchungslink auf der Website. Twilio braucht es nur für Anrufe per Telefon.',
              'Mehrere Agenten: Ein Sub-Account kann beliebig viele Website-KI-Agenten haben, jeder mit eigenen Anweisungen, Fakten, Begrüßung und Stimme auf seinen eigenen Websites. Soll eine Website einen eigenen Agenten bekommen (z. B. einer je Immobilie oder je Kunden-Website), lege ihn mit ghl_save_chat_agent an und setze ihn per site auf die Website; ghl_list_chat_agents zeigt die vorhandenen. ghl_website_voice_agent richtet den Haupt-Agenten des Sub-Accounts ein.',
            ].join('\n'),
    ];
    type Agent = { id: string; enabled: boolean; title: string; greeting: string; color: string; voice: boolean; voice_lang: string; tts_voice?: string; live_voice?: string };
    const agentOf = (locId: string, agentId: unknown): Agent | undefined => (agentId ? (app.services.chatAgents as { get: (l: string, a: unknown) => Agent | undefined } | undefined)?.get(locId, agentId) : undefined);
    /** The chat window's settings – for one website AI agent (modules/chat-agents.ts) its own title, greeting, colour and voice. */
    const settingsOf = (locId: string, agentId?: unknown) => {
      const loc = app.location(locId);
      if (!loc) return undefined;
      const lang = contentLang(app, locId);
      const chat = { enabled: false, title: CHAT_TITLE.de, greeting: CHAT_GREETING.de, color: '#2563eb', ask_email: true, voice: false, voice_output: 'auto', voice_engine: 'realtime', voice_lang: '', ...(loc.settings.chat ?? {}) };
      // The defaults follow the content language – also when they were saved unchanged from the settings form.
      if (!chat.title || chat.title === CHAT_TITLE.de || chat.title === CHAT_TITLE.en) chat.title = CHAT_TITLE[lang];
      if (!chat.greeting || chat.greeting === CHAT_GREETING.de || chat.greeting === CHAT_GREETING.en) chat.greeting = CHAT_GREETING[lang];
      chat.voice = chat.voice === true;
      if (chat.voice_output !== 'browser') chat.voice_output = 'auto';
      // "realtime": Gemini Live when a Gemini connection exists (modules/livechat-live.ts), else the classic voice; "classic": always the classic one.
      if (chat.voice_engine !== 'classic') chat.voice_engine = 'realtime';
      chat.voice_lang = langOf(chat.voice_lang);
      const agent = agentOf(locId, agentId);
      if (agent) Object.assign(chat, { enabled: agent.enabled, voice: agent.voice, title: agent.title || chat.title, greeting: agent.greeting || chat.greeting, color: agent.color || chat.color, voice_lang: langOf(agent.voice_lang) || chat.voice_lang });
      // A colour too light to carry white text (an imported widget's white, say) would make the header, buttons and the bubble vanish.
      if (!/^#[0-9a-f]{6}$/i.test(String(chat.color)) || luminance(String(chat.color)) > 0.6) chat.color = '#2563eb';
      return { loc, chat, lang, agent };
    };
    /** Which of the sub-account's own speech providers are set up (Einstellungen → Stimme / KI-Anbieter). */
    const voiceProviders = (locId: string): { tts: boolean; stt: boolean } => {
      try {
        const v = loadVoiceSettings(app, locId);
        return { tts: !!peekConnection(app, locId, 'audio_tts', v.tts.connection_id || null), stt: !!peekConnection(app, locId, 'stt', v.stt.connection_id || null) };
      } catch {
        return { tts: false, stt: false };
      }
    };
    /** Voice mode of the widget: on, and whether the server speaks (else the browser) and transcribes (else only the browser). */
    const voiceOf = (locId: string, chat: { voice: boolean; voice_output: string }) => {
      if (!chat.voice) return { on: false, tts: false, stt: false };
      const p = voiceProviders(locId);
      return { on: true, tts: chat.voice_output !== 'browser' && p.tts, stt: p.stt };
    };
    const visitorOf = (locId: string, tok: unknown) => (tok ? db.get('SELECT * FROM chat_visitors WHERE token = ? AND location_id = ?', String(tok), locId) : undefined);

    // A visitor's recording for transcription arrives as raw bytes (no session: the window is public).
    const prevLimit = app.services.rawBodyLimit;
    app.services.rawBodyLimit = (method: string, path: string, req: any, cookies: Record<string, string>): number | undefined =>
      method === 'POST' && /^\/api\/public\/chat\/[^/]+\/transcribe$/.test(path) ? MAX_VOICE_BYTES + 1024 : prevLimit?.(method, path, req, cookies);

    router.get('/chat/:loc/widget.js', 'public', (ctx) => {
      const s = settingsOf(ctx.params.loc, ctx.query.get('agent'));
      if (!s || !s.chat.enabled) return text('/* chat off */', 'text/javascript; charset=utf-8');
      const [openL, closeL, pillL, closeShort] = s.lang === 'en' ? ['Open chat', 'Close chat', 'Chat with us', 'Close'] : ['Chat öffnen', 'Chat schließen', 'Chat mit uns', 'Schließen'];
      // The launcher: a pill with a glowing, slowly turning orb (like the assistant orb in the app) to draw the eye. It lives in a
      // shadow root, so the page's own styles can neither hide nor restyle it; the chat window stays a plain iframe.
      // The label carries the chat's colour when it reads well on the white pill.
      const ink = contrast(s.chat.color, '#ffffff') >= 3 ? s.chat.color : '#0f172a';
      const css =
        ':host{all:initial}' +
        'button{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:12px;height:62px;padding:6px 22px 6px 6px;border-radius:999px;background:#fff;color:' + ink + ';' +
        'font:600 16px/1.2 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;cursor:pointer;box-shadow:0 10px 30px rgba(2,6,23,.28),0 0 0 1px rgba(15,23,42,.06);animation:fl 5s ease-in-out infinite;transition:transform .15s}' +
        'button:hover{transform:scale(1.04)}button:focus-visible{outline:3px solid #22d3ee;outline-offset:3px}' +
        '.o{position:relative;width:50px;height:50px;border-radius:50%;flex:none;overflow:hidden;background:radial-gradient(circle at 32% 28%,#e0fbff 0%,#67e8f9 18%,#06b6d4 42%,#0e7490 68%,#0b1d3a 100%);' +
        'box-shadow:0 0 18px rgba(34,211,238,.6),inset -6px -8px 14px rgba(2,6,23,.45),inset 5px 6px 12px rgba(255,255,255,.45);animation:gl 2.6s ease-in-out infinite}' +
        '.s{position:absolute;inset:4px;border-radius:50%;background:conic-gradient(from 0deg,transparent 0 20%,rgba(255,255,255,.6) 28%,transparent 36% 60%,rgba(165,243,252,.55) 70%,transparent 80%);' +
        '-webkit-mask:radial-gradient(circle,transparent 30%,#000 34%,#000 70%,transparent 74%);mask:radial-gradient(circle,transparent 30%,#000 34%,#000 70%,transparent 74%);animation:sp 6s linear infinite}' +
        '.d{position:absolute;inset:0;background:radial-gradient(circle at 30% 40%,rgba(255,255,255,.9) 0 1.5px,transparent 2px),radial-gradient(circle at 65% 30%,rgba(255,255,255,.8) 0 1.2px,transparent 1.8px),' +
        'radial-gradient(circle at 55% 68%,rgba(255,255,255,.85) 0 1.4px,transparent 2px),radial-gradient(circle at 38% 72%,rgba(165,243,252,.9) 0 1.2px,transparent 1.8px),radial-gradient(circle at 72% 55%,rgba(165,243,252,.9) 0 1.3px,transparent 1.9px);animation:sp 9s linear infinite reverse}' +
        '.o::after{content:"";position:absolute;top:7px;left:11px;width:15px;height:8px;border-radius:50%;background:rgba(255,255,255,.6);filter:blur(2px);transform:rotate(-25deg)}' +
        '.x{position:absolute;inset:0;display:none;place-items:center;color:#fff;font-size:20px;font-weight:700;text-shadow:0 1px 2px rgba(2,6,23,.6)}' +
        'button[aria-expanded=true] .x{display:grid}button[aria-expanded=true] .d{display:none}' +
        '@keyframes fl{0%,100%{translate:0 0}50%{translate:0 -5px}}@keyframes sp{to{rotate:360deg}}' +
        '@keyframes gl{0%,100%{box-shadow:0 0 14px rgba(34,211,238,.5),inset -6px -8px 14px rgba(2,6,23,.45),inset 5px 6px 12px rgba(255,255,255,.45)}50%{box-shadow:0 0 26px rgba(34,211,238,.9),0 0 44px rgba(59,130,246,.35),inset -6px -8px 14px rgba(2,6,23,.45),inset 5px 6px 12px rgba(255,255,255,.45)}}' +
        '@media (max-width:480px){.l{display:none}button{padding:6px}}' +
        '@media (prefers-reduced-motion:reduce){button,.o,.s,.d{animation:none}}';
      const js = `(function(){if(window.__pghlChat)return;window.__pghlChat=1;
var cur=document.currentScript,base=cur?new URL(cur.src).origin:location.origin,loc=${jsonForScript(ctx.params.loc)},ag=${jsonForScript(s.agent?.id ?? '')};
var h=document.createElement('div');h.style.cssText='position:fixed;right:20px;bottom:20px;z-index:2147483646';
var root=h.attachShadow?h.attachShadow({mode:'open'}):h;
root.innerHTML='<style>'+${jsonForScript(css)}+'</style><button type="button" aria-expanded="false"><span class="o" aria-hidden="true"><span class="s"></span><span class="d"></span><span class="x">\\u2715</span></span><span class="l"></span></button>';
var b=root.querySelector('button'),l=root.querySelector('.l');l.textContent=${jsonForScript(pillL)};b.setAttribute('aria-label',${jsonForScript(openL)});
var f=document.createElement('iframe');f.title='Chat';f.setAttribute('allow','microphone; autoplay');
var src=function(){return base+'/chat/'+encodeURIComponent(loc)+'/frame?page='+encodeURIComponent(location.href)+'&a='+encodeURIComponent(window.pghlAttr||'')+'&r='+encodeURIComponent(document.referrer||'')+'&l='+encodeURIComponent(document.documentElement.lang||'')+(ag?'&ag='+encodeURIComponent(ag):'')};
f.style.cssText='position:fixed;right:20px;bottom:96px;width:360px;max-width:calc(100vw - 40px);height:520px;max-height:calc(100vh - 130px);border:0;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.25);z-index:2147483647;display:none;background:#fff';
b.onclick=function(){if(!f.src)f.src=src();var open=f.style.display==='none';f.style.display=open?'block':'none';l.textContent=open?${jsonForScript(closeShort)}:${jsonForScript(pillL)};b.setAttribute('aria-label',open?${jsonForScript(closeL)}:${jsonForScript(openL)});b.setAttribute('aria-expanded',String(open))};
document.body.appendChild(f);document.body.appendChild(h);})();`;
      const r = text(js, 'text/javascript; charset=utf-8');
      r.headers['cache-control'] = 'public, max-age=300';
      return r;
    });

    /** The website the chat is on (its name for the chat header), from the page address: `/p/<slug>` or a connected domain. */
    const siteName = (locId: string, page: string): string => {
      try {
        const u = new URL(page);
        const slug = /^\/p\/([^/]+)/.exec(u.pathname)?.[1];
        const row = slug
          ? app.db.get<{ name: string }>('SELECT name FROM funnels WHERE location_id = ? AND slug = ?', locId, decodeURIComponent(slug))
          : app.db.get<{ name: string }>('SELECT name FROM funnels WHERE location_id = ? AND domain = ?', locId, u.hostname.toLowerCase());
        return row?.name ?? '';
      } catch {
        return '';
      }
    };

    router.get('/chat/:loc/frame', 'public', (ctx) => {
      const s = settingsOf(ctx.params.loc, ctx.query.get('ag'));
      if (!s || !s.chat.enabled) return html(s?.lang === 'en' ? '<p>Chat is off.</p>' : '<p>Chat ist aus.</p>', 404);
      const cfg = {
        loc: ctx.params.loc,
        agent: s.agent?.id ?? '',
        greeting: s.chat.greeting,
        // While the AI bot answers, it asks for name and email itself in the conversation, so the form stays away.
        askEmail: !!s.chat.ask_email && !(app.services.aiChatBot as { answering?: (l: string, a?: string) => boolean } | undefined)?.answering?.(s.loc.id, s.agent?.id),
        page: ctx.query.get('page') ?? '',
        attr: ctx.query.get('a') ?? '',
        ref: ctx.query.get('r') ?? '',
        lang: s.chat.voice_lang || langOf(ctx.query.get('l')) || s.lang,
        voice: { ...voiceOf(s.loc.id, s.chat), live: s.chat.voice && live.available(s.loc.id, s.agent?.id) },
        // The talk window (see "voice mode" below): continues the visitor's chat from the embedded widget.
        talk: ctx.query.get('talk') === '1',
        visitor: (ctx.query.get('v') ?? '').slice(0, 64),
      };
      const body = `
<div id="app" style="display:flex;flex-direction:column;height:100vh">
  <div style="background:var(--brand);color:#fff;padding:14px 16px"><strong>${escapeHtml(s.chat.title)}</strong><div style="font-size:12px;opacity:.85">${escapeHtml(siteName(s.loc.id, ctx.query.get('page') ?? '') || s.loc.name)}</div></div>
  <div id="msgs" role="log" aria-live="polite" style="flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:#f9fafb"></div>
  <form id="who" style="padding:10px;border-top:1px solid var(--line)" hidden>
    <input name="name" placeholder="Dein Name" aria-label="Dein Name" autocomplete="name" style="margin-bottom:6px"><input name="email" type="email" placeholder="E-Mail (für die Antwort)" aria-label="E-Mail (für die Antwort)" autocomplete="email" style="margin-bottom:6px">
  </form>
  <div id="mode" role="group" hidden><button type="button" id="mTalk" aria-pressed="true"></button><button type="button" id="mType" aria-pressed="false"></button></div>
  <button type="button" id="go" hidden></button>
  <div id="vs" role="status" aria-live="polite" hidden><span class="dot" aria-hidden="true"></span><span id="vt"></span><button type="button" id="vx"></button></div>
  <form id="f" style="display:flex;gap:6px;padding:10px;border-top:1px solid var(--line)"><input id="t" placeholder="Nachricht…" aria-label="Nachricht" autocomplete="off" required><button type="button" id="mic" hidden aria-pressed="false">🎤</button><button aria-label="Senden">➤</button></form>
</div>
<style>.m{max-width:80%;padding:8px 11px;border-radius:12px;white-space:pre-wrap;word-break:break-word;font-size:14px}.in{align-self:flex-end;background:var(--brand);color:#fff}.out{align-self:flex-start;background:#fff;border:1px solid var(--line)}.ui{align-self:stretch;background:#fff;border:1px solid var(--line);border-radius:12px;padding:10px;font-size:14px}
#mic{background:#fff;color:var(--brand);border:1px solid var(--line)}#mic.on{background:#dc2626;border-color:#dc2626;color:#fff}
#vs{display:flex;align-items:center;gap:8px;padding:8px 12px;border-top:1px solid var(--line);font-size:13px;color:var(--muted);background:#fff}#vs[hidden]{display:none}#vt{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#go{margin:0 10px 10px;padding:14px;font-size:16px;font-weight:600;border-radius:12px}#go[hidden],#f[hidden],#mode[hidden],#mic[hidden]{display:none!important}
#mode{display:flex;gap:4px;margin:10px 10px 8px;padding:3px;border-radius:10px;background:#eef0f3}#mode button{flex:1;padding:7px;min-height:34px;font-size:13px;font-weight:600;border-radius:8px;background:transparent;color:var(--muted);border:0}#mode button[aria-pressed=true]{background:#fff;color:var(--text);box-shadow:0 1px 2px rgba(0,0,0,.12)}
#vx{padding:4px 10px;min-height:32px;font-size:13px;background:#fff;color:var(--text);border:1px solid var(--line)}
.dot{width:10px;height:10px;border-radius:50%;background:var(--muted);flex:none}#vs.listening .dot{background:#dc2626;animation:p 1.2s infinite}#vs.speaking .dot{background:var(--brand);animation:p 1.2s infinite}#vs.thinking .dot{background:#f59e0b}
.typing{display:flex;gap:4px;align-items:center;padding:12px 14px}.typing i{width:7px;height:7px;border-radius:50%;background:var(--muted);animation:b 1.2s infinite}.typing i:nth-child(2){animation-delay:.2s}.typing i:nth-child(3){animation-delay:.4s}
@keyframes b{0%,60%,100%{transform:none;opacity:.4}30%{transform:translateY(-4px);opacity:1}}
@keyframes p{50%{opacity:.3}}@media (prefers-reduced-motion:reduce){.dot,.typing i{animation:none!important}}</style>
<script src="/a2ui-renderer.js"></script>
<script>
var C=${jsonForScript(cfg)},vis=null,last='';
// One conversation per website and agent: copied sites share a sub-account and an address, so the sub-account alone would carry
// a visitor's chat from one business's site to the next.
var site='';try{var pu=new URL(C.page),pm=pu.pathname.match(/^\/p\/[^\/]+/);site=pu.host+(pm?pm[0]:'')}catch(e){}
var key='pghl_chat_'+C.loc+'|'+(C.agent||'')+'|'+site;
// The talk window continues exactly the chat it was opened from – never an older one this browser kept – or starts a new one.
if(C.talk)vis=C.visitor||null;else try{vis=localStorage.getItem(key)}catch(e){}
function adopt(v){vis=v;try{if(!C.talk)localStorage.setItem(key,v)}catch(e){}try{if(C.talk&&window.opener)window.opener.postMessage({pghl:'chat-visitor',loc:C.loc,v:v},'*')}catch(e){}}
var lang=C.lang||navigator.language||'de',ui2=lang.slice(0,2).toLowerCase();
var TX={connecting:'Verbinde …',liveSpeaking:'Spricht – einfach reinreden, um zu unterbrechen',de:{mTalk:'🎤 Sprechen',mType:'⌨️ Schreiben',start:'🎤 Tippen und losreden',popup:'Das Gespräch läuft im kleinen Fenster weiter.',blocked:'Bitte Pop-ups für diese Seite erlauben, um mit uns zu sprechen.',typing:'Schreibt …',msg:'Nachricht…',name:'Dein Name',email:'E-Mail (für die Antwort)',send:'Senden',talk:'Sprechen',listening:'Ich höre zu …',thinking:'Einen Moment …',speaking:'Antwort wird gesprochen – tippen zum Unterbrechen',stop:'Beenden',denied:'Kein Zugriff aufs Mikrofon. Bitte im Browser erlauben.',noSpeech:'Nichts gehört. Tippe aufs Mikrofon, um es noch mal zu versuchen.',noReply:'Das Team antwortet hier im Chat.',err:'Das ging gerade nicht. Bitte schreib uns.'},
en:{mTalk:'🎤 Talk',mType:'⌨️ Type',connecting:'Connecting …',liveSpeaking:'Speaking – just talk to interrupt',start:'🎤 Tap to start talking',popup:'The conversation continues in the small window.',blocked:'Please allow pop-ups for this page to talk with us.',typing:'Typing …',msg:'Message…',name:'Your name',email:'Email (for our reply)',send:'Send',talk:'Talk',listening:'Listening …',thinking:'One moment …',speaking:'Speaking – tap to interrupt',stop:'End',denied:'No access to the microphone. Please allow it in your browser.',noSpeech:'I didn\\'t hear anything. Tap the microphone to try again.',noReply:'The team will answer here in the chat.',err:'That didn\\'t work. Please type your message.'},
es:{mTalk:'🎤 Hablar',mType:'⌨️ Escribir',connecting:'Conectando …',liveSpeaking:'Hablando – habla para interrumpir',start:'🎤 Toca para empezar a hablar',popup:'La conversación sigue en la ventana pequeña.',blocked:'Permite las ventanas emergentes de esta página para hablar con nosotros.',typing:'Escribiendo …',msg:'Mensaje…',name:'Tu nombre',email:'Email (para responderte)',send:'Enviar',talk:'Hablar',listening:'Te escucho …',thinking:'Un momento …',speaking:'Respondiendo – toca para interrumpir',stop:'Terminar',denied:'Sin acceso al micrófono. Permítelo en tu navegador.',noSpeech:'No he oído nada. Toca el micrófono para intentarlo de nuevo.',noReply:'El equipo te responderá aquí en el chat.',err:'No ha funcionado. Escríbenos, por favor.'}};
var T=TX[ui2]||TX.en;
var box=document.getElementById('msgs'),who=document.getElementById('who'),inp=document.getElementById('t');
inp.placeholder=T.msg;inp.setAttribute('aria-label',T.msg);document.querySelector('#f button[aria-label="Senden"]').setAttribute('aria-label',T.send);
who.elements.name.placeholder=T.name;who.elements.name.setAttribute('aria-label',T.name);who.elements.email.placeholder=T.email;who.elements.email.setAttribute('aria-label',T.email);
var dots=null;
function typing(on){if(on&&!dots){dots=document.createElement('div');dots.className='m out typing';dots.setAttribute('role','status');dots.setAttribute('aria-label',T.typing);dots.innerHTML='<i></i><i></i><i></i>';box.appendChild(dots);box.scrollTop=box.scrollHeight}else if(!on&&dots){dots.remove();dots=null}}
function add(dir,txt){if(dir==='out')typing(false);var d=document.createElement('div');d.className='m '+dir;d.textContent=txt;if(dots)box.insertBefore(d,dots);else box.appendChild(d);box.scrollTop=box.scrollHeight}
async function a2(msg){var r=await fetch('/api/public/chat/'+C.loc+'/a2ui',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({visitor:vis,message:msg})});var j=await r.json().catch(function(){return{}});if(!r.ok)throw new Error(j.error||'Das ging gerade nicht.');return j}
function ui(msgs){if(!window.HLA2UI)return;var d=document.createElement('div');d.className='ui';box.appendChild(d);window.HLA2UI.mount(d,msgs,{send:function(m){return a2(m).then(function(j){setTimeout(poll,300);return j.messages||[]})},callAgent:function(m){return a2(m).then(function(j){return j.message})}});box.scrollTop=box.scrollHeight}
add('out',C.greeting);
if(C.askEmail&&!vis)who.hidden=false;
var inflight=null,armed=false;
function poll(wait){if(inflight)return inflight;if(!vis)return Promise.resolve();inflight=(async function(){try{var r=await fetch('/api/public/chat/'+C.loc+'/messages?visitor='+encodeURIComponent(vis)+'&after='+encodeURIComponent(last)+(wait?'&wait='+wait:''));var j=await r.json();(j.messages||[]).forEach(function(m){last=m.created_at;add(m.direction==='in'?'in':'out',m.body);if(m.ui)ui(m.ui);if(armed&&m.direction!=='in')say(m)})}catch(e){}finally{inflight=null}})();return inflight}
async function send(txt,voice){var data={body:txt,visitor:vis,page:C.page,attr:C.attr,ref:C.ref,voice:!!voice,agent:C.agent};if(!who.hidden){var fd=new FormData(who);data.name=fd.get('name');data.email=fd.get('email')}
var r=await fetch('/api/public/chat/'+C.loc+'/messages',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});var j=await r.json().catch(function(){return{}});
if(!r.ok){add('out',j.error||T.err);return false}
if(j.visitor&&!vis)adopt(j.visitor);who.hidden=true;return j.bot?'bot':true}
// While the bot writes its answer: three dots, and the reply is fetched the moment it is saved (long poll) instead of on
// the next 4-second tick.
document.getElementById('f').onsubmit=async function(e){e.preventDefault();var txt=inp.value.trim();if(!txt)return;inp.value='';var ok=await send(txt,false);if(!ok)return;
if(ok!=='bot')return poll();var n=box.querySelectorAll('.m.out').length,from=Date.now();typing(true);
try{while(dots&&Date.now()-from<45000){await poll(20);if(box.querySelectorAll('.m.out').length>n)break;await new Promise(function(r){setTimeout(r,200)})}}finally{typing(false)}};
poll();setInterval(function(){if(!vMode)poll()},4000);

// --- voice mode ---------------------------------------------------------------------------------------------------
var SR=window.SpeechRecognition||window.webkitSpeechRecognition,canRec=!!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia&&window.MediaRecorder);
var vMode=false,phase='',rec=null,stream=null,audio=null,queue=[],idle=0,waitFrom=0;
var mic=document.getElementById('mic'),vs=document.getElementById('vs'),vt=document.getElementById('vt'),vx=document.getElementById('vx');
var AC0=window.AudioContext||window.webkitAudioContext,liveOk=!!(C.voice.live&&AC0&&window.WebSocket&&navigator.mediaDevices&&navigator.mediaDevices.getUserMedia);if(!liveOk)C.voice.live=false;
if(C.voice.on&&(liveOk||SR||(C.voice.stt&&canRec))){mic.hidden=false;mic.setAttribute('aria-label',T.talk);mic.title=T.talk;vx.textContent=T.stop}
function show(p,msg){phase=p;vs.className=p;vs.hidden=!msg;vt.textContent=msg||'';mic.classList.toggle('on',vMode);mic.setAttribute('aria-pressed',String(vMode));if(go)syncGo()}
function once(fn){var done=false;return function(){if(!done){done=true;fn()}}}
function stopSpeaking(){try{if(audio){audio.onended=audio.onerror=null;audio.pause()}}catch(e){}audio=null;try{window.speechSynthesis&&speechSynthesis.cancel()}catch(e){}}
function stopListening(){var r=rec;rec=null;try{if(r&&r.abort)r.abort();else if(r&&r.state&&r.state!=='inactive')r.stop()}catch(e){}}
function endVoice(msg){liveStop();vMode=false;armed=false;queue=[];stopListening();stopSpeaking();if(stream){stream.getTracks().forEach(function(t){t.stop()});stream=null}show('',msg||'')}
// A website page is served sandboxed (modules/funnels.ts), and the widget's frame inherits that sandbox: its origin is opaque and
// browsers refuse the microphone there whatever Permissions-Policy says. So on such a page the conversation moves to a small
// top-level window (allow-popups-to-escape-sandbox lets it out), continuing the same chat via the visitor token.
var boxed=String(self.origin)==='null';
// A conversation the talk window started shows here too: it reports its visitor token back (only that window is listened to).
var tw=null;window.addEventListener('message',function(e){var d=e.data;if(!tw||e.source!==tw||!d||d.pghl!=='chat-visitor'||d.loc!==C.loc||typeof d.v!=='string'||vis)return;vis=d.v;poll()});
function talkWindow(){var u=location.pathname+location.search.replace(/[?&](talk|v)=[^&]*/g,'');u+=(u.indexOf('?')<0?'?':'&')+'talk=1&v='+encodeURIComponent(vis||'');
var w=null,W=420,H=640;try{w=tw=window.open(u,'pghl_talk','popup,width='+W+',height='+H+',left='+Math.round((window.screenX||0)+Math.max(0,(window.outerWidth||W)-W-30))+',top='+Math.round((window.screenY||0)+Math.max(0,((window.outerHeight||H)-H)/2)))}catch(e){}
show('',w?T.popup:T.blocked)}
// Talk or type: with voice on, the widget opens talking (one big button) and a toggle switches to the keyboard. The choice is kept.
var go=document.getElementById('go'),modeBox=document.getElementById('mode'),mTalk=document.getElementById('mTalk'),mType=document.getElementById('mType'),fm=document.getElementById('f'),mode='';
function setMode(m,keep){mode=m;if(keep)try{localStorage.setItem('pghl_chat_mode',m)}catch(e){}
mTalk.setAttribute('aria-pressed',String(mode==='talk'));mType.setAttribute('aria-pressed',String(mode==='type'));fm.hidden=mode==='talk';who.hidden=mode==='talk'||!(C.askEmail&&!vis);
if(mode==='type'&&vMode)endVoice();syncGo();if(mode==='type'&&keep)inp.focus()}
function syncGo(){go.hidden=!(mode==='talk'&&!vMode)}
go.textContent=T.start;go.onclick=function(){go.hidden=true;mic.onclick()};
if(!mic.hidden){mic.hidden=true;modeBox.hidden=false;mTalk.textContent=T.mTalk;mType.textContent=T.mType;mTalk.onclick=function(){setMode('talk',true)};mType.onclick=function(){setMode('type',true)};
var saved='';try{saved=localStorage.getItem('pghl_chat_mode')||''}catch(e){}setMode(C.talk?'talk':(saved==='type'?'type':'talk'))}
mic.onclick=function(){if(!vMode&&boxed)return talkWindow();if(lv)return endVoice();if(!vMode&&C.voice.live)return startLive();if(!vMode){if(!SR&&!(C.voice.stt&&canRec))return;vMode=true;idle=0;listen()}else if(phase==='speaking'){queue=[];stopSpeaking();listen()}else endVoice()};
vx.onclick=function(){endVoice()};
function noSpeech(){idle++;if(idle>=2)endVoice(T.noSpeech);else listen()}
function listen(){if(!vMode)return;show('listening',T.listening);if(SR)recognize();else record()}
function recognize(){var r=new SR(),heard='';rec=r;r.lang=lang;r.interimResults=true;r.maxAlternatives=1;r.continuous=false;
r.onresult=function(e){var live='';for(var i=e.resultIndex;i<e.results.length;i++){if(e.results[i].isFinal)heard+=e.results[i][0].transcript;else live+=e.results[i][0].transcript}vt.textContent=(heard+live)||T.listening};
r.onerror=function(e){if(e.error==='not-allowed'||e.error==='service-not-allowed'){rec=null;endVoice(T.denied)}};
r.onend=function(){if(rec!==r||!vMode)return;rec=null;var txt=heard.trim();if(txt)talk(txt);else noSpeech()};
try{r.start()}catch(e){endVoice(T.err)}}
async function record(){try{stream=stream||await navigator.mediaDevices.getUserMedia({audio:true})}catch(e){return endVoice(T.denied)}
if(!vMode)return;var AC=window.AudioContext||window.webkitAudioContext,ac=AC?new AC():null,an=null,buf=null;
if(ac){an=ac.createAnalyser();an.fftSize=1024;ac.createMediaStreamSource(stream).connect(an);buf=new Uint8Array(an.fftSize)}
var mr=new MediaRecorder(stream),chunks=[],heard=!ac,quiet=Date.now(),start=Date.now();rec=mr;
mr.ondataavailable=function(e){if(e.data&&e.data.size)chunks.push(e.data)};
var iv=setInterval(function(){var t=Date.now();if(an){an.getByteTimeDomainData(buf);var sum=0;for(var i=0;i<buf.length;i++){var x=(buf[i]-128)/128;sum+=x*x}if(Math.sqrt(sum/buf.length)>0.04){heard=true;quiet=t}}
if((heard&&an&&t-quiet>1300)||t-start>20000||(!heard&&t-start>8000)){clearInterval(iv);if(mr.state!=='inactive')mr.stop()}},100);
mr.onstop=async function(){clearInterval(iv);if(ac)ac.close();if(rec!==mr||!vMode)return;rec=null;if(!heard||!chunks.length)return noSpeech();
show('thinking',T.thinking);var blob=new Blob(chunks,{type:mr.mimeType||'audio/webm'});
try{var r=await fetch('/api/public/chat/'+C.loc+'/transcribe?language='+encodeURIComponent(lang)+'&ag='+encodeURIComponent(C.agent),{method:'POST',headers:{'content-type':blob.type||'audio/webm'},body:blob});var j=await r.json().catch(function(){return{}});
if(!r.ok)throw new Error(j.error||'');if(j.text&&j.text.trim())talk(j.text.trim());else noSpeech()}catch(e){endVoice(T.err)}};
mr.start(250)}
async function talk(txt){if(!vMode)return;idle=0;show('thinking',T.thinking);if(!(await send(txt,true)))return endVoice(T.err);armed=true;waitFrom=Date.now();
while(vMode&&phase==='thinking'&&Date.now()-waitFrom<30000){await poll(20);if(phase==='thinking')await new Promise(function(r){setTimeout(r,250)})}
if(vMode&&phase==='thinking')endVoice(T.noReply)}
function say(m){queue.push(m);if(phase!=='speaking')next()}
function next(){if(!vMode)return;var m=queue.shift();if(!m)return listen();show('speaking',T.speaking);var txt=String(m.body||'').replace(/https?:\\/\\/\\S+/g,' ').replace(/[*_#\`>|~]+/g,' ').trim();
if(!txt)return next();var go=once(next);
if(C.voice.tts&&vis&&m.created_at){var a=new Audio('/api/public/chat/'+C.loc+'/speech?visitor='+encodeURIComponent(vis)+'&at='+encodeURIComponent(m.created_at)+'&lang='+encodeURIComponent(lang)+'&ag='+encodeURIComponent(C.agent));audio=a;
var fallback=once(function(){if(audio===a){audio=null;browserSay(txt,go)}});a.onended=go;a.onerror=fallback;a.play().catch(fallback)}else browserSay(txt,go)}
function browserSay(txt,done){var s=window.speechSynthesis;if(!s||!window.SpeechSynthesisUtterance)return done();var u=new SpeechSynthesisUtterance(txt);u.lang=lang;
var vv=(s.getVoices()||[]).filter(function(v){return v.lang&&v.lang.toLowerCase().indexOf(ui2)===0});
var best=vv.filter(function(v){return /natural|neural|online|premium|enhanced/i.test(v.name)})[0]||vv[0];if(best)u.voice=best;
u.onend=done;u.onerror=done;s.cancel();s.speak(u)}

// --- realtime voice: audio both ways through the server to Gemini Live (modules/livechat-live.ts) ------------------------------------
// The microphone goes out as 16 kHz PCM16 frames, the answer comes back as 24 kHz PCM16 and plays as it arrives; when the visitor
// talks over it, the service says "interrupted" and what is still queued stops. Each finished turn is stored in the chat, so the
// window shows it after the turn. When anything fails, the classic voice mode takes over.
var lv=null;
function pcm16(f){var o=new Int16Array(f.length);for(var i=0;i<f.length;i++){var x=Math.max(-1,Math.min(1,f[i]));o[i]=x<0?x*32768:x*32767}return o.buffer}
function down(f,from,to){var r=from/to,n=Math.floor(f.length/r),o=new Float32Array(n);for(var i=0;i<n;i++){var a=Math.floor(i*r),b=Math.min(f.length,Math.floor((i+1)*r)),sum=0;for(var k=a;k<b;k++)sum+=f[k];o[i]=sum/Math.max(1,b-a)}return o}
function lplay(L,p){var c=L.outC;if(!c||!p.length)return;if(c.state==='suspended')c.resume();var b=c.createBuffer(1,p.length,24000),d=b.getChannelData(0);for(var i=0;i<p.length;i++)d[i]=p[i]/32768;
var n=c.createBufferSource();n.buffer=b;n.connect(c.destination);var at=Math.max(c.currentTime+0.03,L.at);n.start(at);L.at=at+b.duration;L.srcs.push(n);if(phase!=='speaking'){show('speaking',T.liveSpeaking);if(L.said)vt.textContent=L.said}
n.onended=function(){L.srcs=L.srcs.filter(function(x){return x!==n});if(!L.srcs.length&&lv===L&&!L.done)show('listening',T.listening)}}
function lflush(L){L.srcs.forEach(function(n){try{n.stop()}catch(e){}});L.srcs=[];L.at=0;if(lv===L)show('listening',T.listening)}
function liveStop(L){L=L||lv;if(!L)return;if(lv===L)lv=null;try{if(L.ws&&L.ws.readyState===1)L.ws.send(JSON.stringify({type:'bye'}))}catch(e){}try{if(L.ws)L.ws.close()}catch(e){}
L.srcs.forEach(function(n){try{n.stop()}catch(e){}});L.srcs=[];try{if(L.proc)L.proc.disconnect()}catch(e){}if(L.stream)L.stream.getTracks().forEach(function(t){t.stop()});
try{if(L.inC)L.inC.close()}catch(e){}try{if(L.outC)L.outC.close()}catch(e){}setTimeout(poll,600)}
function liveFallback(){liveStop();C.voice.live=false;if(!vMode)return;if(SR||(C.voice.stt&&canRec)){idle=0;listen()}else endVoice(T.err)}
async function startLive(){vMode=true;armed=false;queue=[];show('thinking',T.connecting);var L={ws:null,stream:null,inC:null,outC:null,proc:null,srcs:[],at:0,said:'',heard:'',done:false};lv=L;
// Both audio contexts are made inside the tap, so the browser lets them play.
try{L.outC=new AC0({sampleRate:24000})}catch(e){L.outC=new AC0()}try{L.inC=new AC0({sampleRate:16000})}catch(e){L.inC=new AC0()}
var j;try{var data={visitor:vis,page:C.page,attr:C.attr,ref:C.ref,agent:C.agent};if(!who.hidden){var fd=new FormData(who);data.name=fd.get('name');data.email=fd.get('email')}
var r=await fetch('/api/public/chat/'+C.loc+'/live',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});j=await r.json().catch(function(){return{}});if(!r.ok)throw new Error(j.error||'')}catch(e){if(lv===L)liveFallback();return}
if(lv!==L)return;if(j.visitor&&!vis)adopt(j.visitor);who.hidden=true;
try{L.stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1}})}catch(e){if(lv===L)endVoice(T.denied);return}
if(lv!==L)return liveStop(L);
var ws=new WebSocket((location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+j.path);ws.binaryType='arraybuffer';L.ws=ws;
ws.onmessage=function(ev){if(lv!==L)return;if(typeof ev.data!=='string')return lplay(L,new Int16Array(ev.data,0,ev.data.byteLength>>1));var m;try{m=JSON.parse(ev.data)}catch(e){return}
if(m.type==='ready')show('listening',T.listening);
else if(m.type==='transcript'){if(m.who==='user'){L.said='';L.heard+=m.text;if(phase!=='speaking')vt.textContent=L.heard}else{L.said+=m.text;if(phase==='speaking')vt.textContent=L.said}}
else if(m.type==='interrupted')lflush(L);
else if(m.type==='turn_complete'){L.heard='';setTimeout(poll,500);if(!L.srcs.length)show('listening',T.listening)}
else if(m.type==='end'){L.done=true;setTimeout(function(){if(lv===L)endVoice()},Math.max(300,(L.at-L.outC.currentTime)*1000+200))}
else if(m.type==='error'){if(m.fallback)liveFallback();else endVoice(m.message||T.err)}};
ws.onclose=function(){if(lv===L&&!L.done)liveFallback()};
var src=L.inC.createMediaStreamSource(L.stream),proc=L.inC.createScriptProcessor(4096,1,1),rate=L.inC.sampleRate;L.proc=proc;
proc.onaudioprocess=function(e){if(ws.readyState!==1)return;var f=e.inputBuffer.getChannelData(0);ws.send(pcm16(rate===16000?f:down(f,rate,16000)))};
src.connect(proc);var g=L.inC.createGain();g.gain.value=0;proc.connect(g);g.connect(L.inC.destination)}
</script>`;
      return html(publicPage({ title: s.chat.title, body, color: s.chat.color, embed: true, lang: String(cfg.lang).split('-')[0] === 'en' ? 'en' : 'de', head: '<style>.wrap{padding:0!important;max-width:none}#who input,#f input{padding:9px 11px}#f button{padding:9px 14px;min-width:44px;min-height:44px}</style>' }));
    });

    /** The visitor of this request (`body.visitor`), or a new one with a contact (name and e-mail from the body, when given). */
    const ensureVisitor = (ctx: Ctx, locId: string) => {
      let visitor = visitorOf(locId, ctx.body.visitor);
      if (!visitor) {
        const email = str(ctx.body.email, 'E-Mail', { max: 200 });
        if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Bitte eine gültige E-Mail angeben');
        const { contact } = upsertContact(app, locId, { name: str(ctx.body.name, 'Name', { max: 120 }) || (email ? '' : 'Website-Besucher'), email }, { source: 'Live-Chat', tags: ['live-chat'], publicInput: true });
        visitor = { token: token(18), location_id: locId, contact_id: contact.id, page: str(ctx.body.page, 'Seite', { max: 500 }), created_at: now() };
        db.insert('chat_visitors', visitor);
        app.services.attribution?.capture(ctx, locId, contact.id, 'chat', { attr: ctx.body.attr, page: ctx.body.page, referrer: ctx.body.ref });
      }
      return visitor;
    };

    const live = installChatLive(app, { settingsOf, ensureVisitor, visitorOf, limited, overDailyCap });

    router.post('/api/public/chat/:loc/messages', 'public', (ctx) => {
      if (limited(ctx.ip)) throw new HttpError(429, 'Zu viele Nachrichten – kurz warten');
      const s = settingsOf(ctx.params.loc, ctx.body.agent);
      if (!s || !s.chat.enabled) throw notFound();
      const body = str(ctx.body.body, 'Nachricht', { required: true, max: 4000 });
      const visitor = ensureVisitor(ctx, s.loc.id);
      const conversationId = getOrCreateConversation(app, s.loc.id, visitor.contact_id);
      // The agent of the website the visitor writes on answers this conversation (none: the main agent).
      (app.services.chatAgents as { attach?: (l: string, c: string, a: string | null) => void } | undefined)?.attach?.(s.loc.id, conversationId, s.agent?.id ?? null);
      const wasQuiet = !db.get(`SELECT id FROM messages WHERE conversation_id = ? AND channel = 'chat' AND created_at > ?`, conversationId, new Date(Date.now() - 3600_000).toISOString());
      // Spoken in the voice mode: the bot keeps its answer short and speakable (modules/ai-assistant.ts).
      const source = ctx.body.voice === true && s.chat.voice ? VOICE_CHAT_SOURCE : 'Live-Chat';
      const msg = { id: id(), location_id: s.loc.id, conversation_id: conversationId, contact_id: visitor.contact_id, channel: 'chat', direction: 'in', subject: '', body, status: 'received', error: '', source, created_at: now() };
      db.insert('messages', msg);
      db.run('UPDATE conversations SET last_message_at = ?, last_message = ?, unread = unread + 1 WHERE id = ?', msg.created_at, body.slice(0, 140), conversationId);
      logActivity(app, s.loc.id, visitor.contact_id, 'chat.received', 'Chat-Nachricht');
      if (wasQuiet) void notifyTeam(app, s.loc.id, 'Neue Chat-Nachricht', `${body}\n\nAntworten: ${app.baseUrl()}/app/conversations`);
      app.events.emit(s.loc.id, 'message.inbound', { contactId: visitor.contact_id, contact: db.get('SELECT * FROM contacts WHERE id = ?', visitor.contact_id), message: msg });
      const bot = app.services.aiChatBot as { answering?: (l: string, a?: string) => boolean } | undefined;
      return { ok: true, visitor: visitor.token, bot: !!bot?.answering?.(s.loc.id, s.agent?.id) };
    });

    router.get('/api/public/chat/:loc/messages', 'public', async (ctx) => {
      const v = visitorOf(ctx.params.loc, ctx.query.get('visitor') ?? '');
      if (!v) return { messages: [] };
      const after = ctx.query.get('after') || '';
      const limit = clampLimit(ctx.query.get('limit'), 200, 500);
      const load = () =>
        db.all<{ id: string; direction: string; body: string; created_at: string }>(
          // Only from this visitor's own start: somebody who types a known address into the widget joins that contact, but never
          // reads the chats that happened before (docs/security-review-2026-10.md, O-2).
          `SELECT id, direction, body, created_at FROM messages WHERE contact_id = ? AND channel = 'chat' AND created_at > ? AND created_at >= ? ORDER BY created_at LIMIT ?`,
          v.contact_id,
          after,
          v.created_at,
          limit,
        );
      let rows = load();
      // `wait` (seconds): the voice mode holds the request open until the answer is there, instead of polling every few seconds.
      const wait = Math.min(MAX_WAIT_S, Math.max(0, Math.floor(Number(ctx.query.get('wait')) || 0)));
      const until = Date.now() + wait * 1000;
      while (!rows.length && Date.now() < until && !ctx.req.destroyed) {
        await new Promise((r) => setTimeout(r, 350));
        rows = load();
      }
      // Interfaces under the bot's answers (A2UI 1.0, modules/a2ui.ts), e.g. the appointment picker.
      const ui: Map<string, unknown[]> = app.services.a2ui?.forMessages(rows.map((r) => r.id)) ?? new Map();
      // Message ids stay on the server; the voice mode names an answer by its time (GET …/speech?at=).
      return { messages: rows.map(({ id: mid, ...m }) => (ui.has(mid) ? { ...m, ui: ui.get(mid) } : m)) };
    });

    /** An answer in this visitor's chat (named by its time), read aloud by the sub-account's own text-to-speech provider (voice mode). */
    /** The synthesis of one spoken answer, started once and shared; undefined over the daily cap. */
    const speakJob = (locId: string, msgId: string, body: string, language?: string, voice?: string) => {
      let job = speechCache.get(msgId);
      if (job) return job;
      const words = speakable(body).slice(0, MAX_TTS_CHARS);
      if (!words || overDailyCap(locId)) return undefined;
      // An AI agent's own voice (modules/chat-agents.ts) – else the sub-account's voice.
      job = synthesize(app, { locationId: locId, text: words, language, ...(voice ? { voice } : {}) }).then((r) => ({ mime: r.mime, data: r.data }));
      job.catch(() => speechCache.delete(msgId));
      if (speechCache.size >= 40) speechCache.delete(speechCache.keys().next().value as string);
      speechCache.set(msgId, job);
      return job;
    };
    app.services.chatSpeech = {
      /** Starts speaking a bot answer of the voice mode right away (modules/ai-assistant.ts). */
      prewarm: (locId: string, msgId: string, body: string, agentId?: string) => {
        const s = settingsOf(locId, agentId);
        if (!s || !s.chat.enabled || !s.chat.voice || !voiceOf(s.loc.id, s.chat).tts) return;
        speakJob(s.loc.id, msgId, body, langOf(s.chat.voice_lang) || undefined, s.agent?.tts_voice || undefined)?.catch(() => {});
      },
    };

    router.get('/api/public/chat/:loc/speech', 'public', async (ctx) => {
      if (limited(`speech:${ctx.ip}`, 30)) throw new HttpError(429, 'Zu viele Anfragen – kurz warten');
      const s = settingsOf(ctx.params.loc, ctx.query.get('ag'));
      if (!s || !s.chat.enabled || !voiceOf(s.loc.id, s.chat).tts) throw notFound();
      const v = visitorOf(s.loc.id, ctx.query.get('visitor'));
      if (!v) throw notFound();
      const m = db.get<{ id: string; body: string; created_at: string }>(
        `SELECT id, body, created_at FROM messages WHERE created_at = ? AND location_id = ? AND contact_id = ? AND channel = 'chat' AND direction = 'out' AND created_at >= ? ORDER BY id LIMIT 1`,
        String(ctx.query.get('at') ?? ''),
        s.loc.id,
        v.contact_id,
        v.created_at,
      );
      if (!m || Date.parse(m.created_at) < Date.now() - SPEECH_MAX_AGE_MS) throw notFound();
      if (!speechCache.has(m.id) && !speakable(m.body).slice(0, MAX_TTS_CHARS)) throw notFound();
      const job = speakJob(s.loc.id, m.id, m.body, langOf(ctx.query.get('lang')) || undefined, s.agent?.tts_voice || undefined);
      if (!job) throw new HttpError(429, 'Tageslimit für Sprachausgabe erreicht');
      let out: { mime: string; data: Buffer };
      try {
        out = await job;
      } catch (e) {
        throw asHttp(e);
      }
      return { __raw: true, status: 200, headers: { 'content-type': out.mime, 'content-length': String(out.data.length), 'cache-control': 'private, max-age=600', 'x-content-type-options': 'nosniff' }, body: out.data };
    });

    /** A visitor's recording → text, for browsers without their own speech recognition (voice mode, own STT provider). */
    router.post('/api/public/chat/:loc/transcribe', 'public', async (ctx) => {
      if (limited(`stt:${ctx.ip}`, 20)) throw new HttpError(429, 'Zu viele Anfragen – kurz warten');
      const s = settingsOf(ctx.params.loc, ctx.query.get('ag'));
      if (!s || !s.chat.enabled || !voiceOf(s.loc.id, s.chat).stt) throw notFound();
      const audio = ctx.rawBuffer;
      if (!audio?.length) throw bad('Aufnahme fehlt');
      if (audio.length > MAX_VOICE_BYTES) throw new HttpError(413, 'Aufnahme ist zu lang');
      if (overDailyCap(s.loc.id)) throw new HttpError(429, 'Tageslimit für Spracherkennung erreicht');
      try {
        const r = await transcribe(app, { locationId: s.loc.id, audio, hint: String(ctx.req.headers['content-type'] ?? ''), language: langOf(ctx.query.get('language')) || undefined });
        return { text: r.text.slice(0, 4000) };
      } catch (e) {
        throw asHttp(e);
      }
    });

    // --- the website voice agent in one step (the AI assistant's tool ghl_website_voice_agent) ------------------------------------
    // Chat bot on with the website pages as knowledge, the live chat with voice mode on, the chat on one website.
    router.post('/api/livechat/voice-agent', 'location', async (ctx) => {
      const b = ctx.body ?? {};
      const loc = ctx.locationId;
      const bot = app.services.aiChatBot as { ready: (l: string) => boolean; set: (l: string, p: Record<string, unknown>) => unknown } | undefined;
      if (!bot) throw new HttpError(501, 'Der KI-Assistent fehlt in dieser Installation');
      if (!bot.ready(loc)) throw new HttpError(409, 'Für den Sprach-Bot fehlt ein KI-Schlüssel: bitte unter Einstellungen → KI-Assistent einen Claude- oder OpenAI-Schlüssel eintragen.');
      const sites = db.all<any>("SELECT id, name, slug, settings, domain FROM funnels WHERE location_id = ? ORDER BY updated_at DESC", loc).map((f) => ({ ...f, settings: JSON.parse(f.settings || '{}') }));
      const wanted = str(b.site, 'Website', { max: 200 }).replace(/^.*\/p\//, '').replace(/[/?#].*$/, '');
      const site = wanted ? sites.find((f) => f.id === wanted || f.slug === wanted || f.name.toLowerCase() === wanted.toLowerCase()) : sites.length === 1 ? sites[0] : undefined;
      if (wanted && !site) throw notFound(`Website „${wanted}“ nicht gefunden`);
      if (!site && sites.length) throw bad(`Bitte die Website wählen: ${sites.map((f) => f.slug).join(', ')}`);
      const patch: Record<string, unknown> = { bot_mode: 'always', use_site_pages: true, use_faq_blocks: true, use_project_profile: true };
      if (b.bot_name) patch.assistant_name = str(b.bot_name, 'Name', { max: 60 });
      if (b.instructions) patch.persona = str(b.instructions, 'Anweisungen', { max: 4000 });
      if (b.facts) patch.facts = str(b.facts, 'Fakten', { max: 20_000 });
      bot.set(loc, patch);
      const chat: Record<string, unknown> = { enabled: true, voice: true };
      if (b.title) chat.title = str(b.title, 'Titel', { max: 60 });
      if (b.greeting) chat.greeting = str(b.greeting, 'Begrüßung', { max: 500 });
      if (b.voice_lang !== undefined) chat.voice_lang = langOf(b.voice_lang);
      if (b.color && /^#[0-9a-f]{6}$/i.test(String(b.color))) chat.color = String(b.color);
      await callRoute(app, ctx, 'PATCH', '/api/location', { settings: { chat } });
      if (site) db.update('funnels', site.id, { settings: { ...site.settings, chat_widget: true }, updated_at: now() });
      const draft = site ? !!app.services.siteAiDrafts?.isDraft(site.id) : false;
      const s2 = settingsOf(loc)!;
      return {
        ok: true,
        bot: { mode: 'always', knowledge: ['website pages', 'FAQ blocks', 'project profile', ...(b.facts ? ['facts'] : [])] },
        chat: { title: s2.chat.title, greeting: s2.chat.greeting, voice: true, voice_lang: s2.chat.voice_lang || null },
        voice: voiceOf(loc, s2.chat),
        site: site ? { id: site.id, name: site.name, url: pageUrl(app, site), draft } : null,
        embed: `<script src="${app.baseUrl()}/chat/${loc}/widget.js" async></script>`,
        next: [
          ...(draft ? ['Die Website ist noch ein Entwurf: im Editor „Veröffentlichen“ klicken, damit Besucher den Sprach-Bot sehen (angemeldet geht die Vorschau schon).'] : []),
          'Website öffnen, unten rechts den Chat öffnen, auf das Mikrofon tippen und eine Frage stellen.',
          ...(voiceOf(loc, s2.chat).tts ? [] : ['Für eine natürliche Stimme unter Einstellungen → Stimme einen Anbieter für Sprachausgabe einrichten (sonst liest der Browser vor).']),
        ],
      };
    });

    router.get('/api/livechat', 'location', (ctx) => {
      const s = settingsOf(ctx.locationId)!;
      return { ...s.chat, embed: `<script src="${app.baseUrl()}/chat/${ctx.locationId}/widget.js" async></script>`, voice_providers: voiceProviders(ctx.locationId), realtime_ready: live.hasGemini(ctx.locationId) };
    });
  },
};
