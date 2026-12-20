import type { App, Module } from '../core/app.js';
import { HttpError, bad, notFound, str } from '../core/http.js';
import { id, now } from '../core/util.js';
import type { SnapshotPart } from '../services/snapshots.js';

/**
 * Website AI agents: as many chat and voice bots per sub-account as wanted (docs/livechat-voice.md#several-ai-agents).
 *
 * The sub-account's KI-Assistent settings stay the "main agent" (model, key, hand-off, lead capture, business hours and limits are
 * shared by every agent). An agent row brings its own name, instructions, facts, greeting, window title, colour and voice, and
 * knows the pages of the websites it is placed on (funnels.settings.chat_agent_id). The widget names the agent
 * (/chat/<loc>/widget.js?agent=<id>); the conversation remembers which agent it talks to (chat_agent_conversations), so typed
 * turns, spoken turns and the bot's answers all use the same agent.
 */

export interface ChatAgent {
  id: string;
  location_id: string;
  name: string;
  enabled: boolean;
  assistant_name: string;
  persona: string;
  facts: string;
  title: string;
  greeting: string;
  color: string;
  voice: boolean;
  voice_lang: string;
  use_site_pages: boolean;
  use_faq_blocks: boolean;
  use_project_profile: boolean;
  source: string;
  created_at: string;
  updated_at: string;
}

export interface ChatAgentsService {
  get: (locId: string, agentId: unknown) => ChatAgent | undefined;
  list: (locId: string) => ChatAgent[];
  /** The websites (funnel ids) this agent is placed on. */
  sitesOf: (locId: string, agentId: string) => string[];
  ofConversation: (locId: string, convId: string) => ChatAgent | undefined;
  /** The conversation talks to this agent from now on (null: the main agent). */
  attach: (locId: string, convId: string, agentId: string | null) => void;
  save: (locId: string, input: Record<string, unknown>, agentId?: string) => ChatAgent;
  remove: (locId: string, agentId: string) => boolean;
}

const MAX = { name: 120, assistant_name: 60, persona: 4000, facts: 20_000, title: 60, greeting: 500 };
const BOOLS = ['enabled', 'voice', 'use_site_pages', 'use_faq_blocks', 'use_project_profile'] as const;
const AGENT_ID = /^[\w-]{1,40}$/;

const rowOut = (r: any): ChatAgent => ({ ...r, ...Object.fromEntries(BOOLS.map((k) => [k, !!r[k]])) });
const cleanLang = (v: unknown) => {
  const s = String(v ?? '').trim();
  return /^[a-z]{2}(-[A-Za-z]{2})?$/.test(s) ? s : '';
};

/** The agent settings from a request body: only known fields, each checked. */
function clean(b: Record<string, unknown>, cur?: ChatAgent): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ['name', 'assistant_name', 'persona', 'facts', 'title', 'greeting'] as const) if (b[k] !== undefined) out[k] = str(b[k], k, { max: MAX[k] });
  if (b.color !== undefined) {
    const c = String(b.color ?? '').trim();
    if (c && !/^#[0-9a-f]{6}$/i.test(c)) throw bad('Farbe bitte als #rrggbb');
    out.color = c;
  }
  if (b.voice_lang !== undefined) out.voice_lang = cleanLang(b.voice_lang);
  for (const k of BOOLS) if (b[k] !== undefined) out[k] = b[k] ? 1 : 0;
  const name = String(out.name ?? cur?.name ?? '').trim();
  if (!name) throw bad('Name fehlt');
  out.name = name;
  return out;
}

/** The embed code of one agent (any website, also outside NeatoOS). */
export const agentEmbed = (app: App, locId: string, agentId: string) => `<script src="${app.baseUrl()}/chat/${locId}/widget.js?agent=${encodeURIComponent(agentId)}" async></script>`;

export function chatAgentsService(app: App): ChatAgentsService {
  const { db } = app;
  const get = (locId: string, agentId: unknown): ChatAgent | undefined => {
    const aid = String(agentId ?? '');
    if (!AGENT_ID.test(aid)) return undefined;
    const r = db.get('SELECT * FROM chat_agents WHERE id = ? AND location_id = ?', aid, locId);
    return r ? rowOut(r) : undefined;
  };
  return {
    get,
    list: (locId) => db.all('SELECT * FROM chat_agents WHERE location_id = ? ORDER BY name COLLATE NOCASE', locId).map(rowOut),
    sitesOf: (locId, agentId) => db.all<{ id: string }>(`SELECT id FROM funnels WHERE location_id = ? AND json_extract(settings, '$.chat_agent_id') = ?`, locId, agentId).map((r) => r.id),
    ofConversation: (locId, convId) => {
      const r = db.get<{ agent_id: string }>('SELECT agent_id FROM chat_agent_conversations WHERE conversation_id = ? AND location_id = ?', convId, locId);
      return r ? get(locId, r.agent_id) : undefined;
    },
    attach: (locId, convId, agentId) => {
      if (!agentId) {
        db.run('DELETE FROM chat_agent_conversations WHERE conversation_id = ? AND location_id = ?', convId, locId);
        return;
      }
      db.run(
        `INSERT INTO chat_agent_conversations (conversation_id, location_id, agent_id, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(conversation_id) DO UPDATE SET agent_id = excluded.agent_id, updated_at = excluded.updated_at`,
        convId, locId, agentId, now(),
      );
    },
    save: (locId, input, agentId) => {
      const cur = agentId ? get(locId, agentId) : undefined;
      if (agentId && !cur) throw notFound('KI-Agent nicht gefunden');
      const fields = clean(input, cur);
      if (cur) {
        db.run(`UPDATE chat_agents SET ${Object.keys(fields).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND location_id = ?`, ...(Object.values(fields) as (string | number)[]), now(), cur.id, locId);
        return get(locId, cur.id)!;
      }
      // Plan limit of the sub-account (SaaS mode, modules/saas-gate.ts).
      const limit: string | undefined = app.services.stockGate?.(locId, 'agents');
      if (limit) throw new HttpError(403, limit);
      const row: Record<string, unknown> = { id: id(), location_id: locId, enabled: 1, voice: 1, use_site_pages: 1, use_faq_blocks: 1, use_project_profile: 1, source: '', created_at: now(), updated_at: now(), ...fields };
      if (input.source !== undefined) row.source = str(input.source, 'Quelle', { max: 40 });
      db.insert('chat_agents', row);
      return get(locId, row.id)!;
    },
    remove: (locId, agentId) => {
      const cur = get(locId, agentId);
      if (!cur) return false;
      // Websites that showed this agent fall back to the main agent.
      for (const f of db.all<{ id: string; settings: string }>(`SELECT id, settings FROM funnels WHERE location_id = ? AND json_extract(settings, '$.chat_agent_id') = ?`, locId, cur.id)) {
        const s = JSON.parse(f.settings || '{}');
        delete s.chat_agent_id;
        db.run('UPDATE funnels SET settings = ?, updated_at = ? WHERE id = ?', JSON.stringify(s), now(), f.id);
      }
      db.run('DELETE FROM chat_agents WHERE id = ? AND location_id = ?', cur.id, locId);
      return true;
    },
  };
}

const LOC = { location_id: { type: 'string' } };
const RO = { readOnlyHint: true, openWorldHint: false };
const W = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

const TOOLS = [
  {
    name: 'ghl_list_chat_agents',
    title: 'Website-KI-Agenten',
    description: 'Alle KI-Agenten (Chat- und Sprach-Bots) dieses Sub-Accounts: der Haupt-Agent (Einstellungen → KI-Assistent) und beliebig viele weitere, je mit Name, ob an, Stimme, auf welchen Websites er läuft und Einbettungscode.',
    inputSchema: { type: 'object', properties: { ...LOC }, additionalProperties: false },
    annotations: RO,
    run: async (call: any, a: any) => call.api('GET', '/api/chat-agents', { location: a.location_id }),
  },
  {
    name: 'ghl_save_chat_agent',
    title: 'Website-KI-Agent anlegen/ändern',
    description:
      'Legt einen weiteren KI-Agenten (Chat- und Sprach-Bot für Websites) an oder ändert ihn (mit agent_id). Ein Sub-Account kann beliebig viele haben – z. B. einen je Website oder je Immobilie. persona = Anweisungen (Rolle, Ablauf, Grenzen; bis 4000 Zeichen), facts = Wissen (bis 20 000 Zeichen). site = Website (ID, Slug oder Name), auf der er ab jetzt antwortet. Modell, KI-Schlüssel, Übergabe ans Team und Lead-Erfassung kommen vom KI-Assistenten des Sub-Accounts.',
    inputSchema: {
      type: 'object',
      properties: {
        ...LOC,
        agent_id: { type: 'string' },
        name: { type: 'string' },
        assistant_name: { type: 'string', description: 'Name, mit dem sich der Bot vorstellt' },
        persona: { type: 'string' },
        facts: { type: 'string' },
        greeting: { type: 'string' },
        title: { type: 'string' },
        color: { type: 'string' },
        voice: { type: 'boolean' },
        voice_lang: { type: 'string', description: 'z. B. en-US, de-DE' },
        enabled: { type: 'boolean' },
        site: { type: 'string' },
      },
      additionalProperties: false,
    },
    annotations: W,
    run: async (call: any, a: any) => {
      const { location_id, agent_id, site, ...body } = a;
      const loc = { location: location_id };
      const agent = agent_id ? await call.api('PATCH', `/api/chat-agents/${encodeURIComponent(agent_id)}`, { ...loc, body }) : await call.api('POST', '/api/chat-agents', { ...loc, body: { name: body.name || body.assistant_name, ...body } });
      if (site) await call.api('POST', `/api/chat-agents/${encodeURIComponent(agent.id)}/site`, { ...loc, body: { site } });
      return call.api('GET', `/api/chat-agents/${encodeURIComponent(agent.id)}`, loc);
    },
  },
];

export const chatAgentsModule: Module = {
  name: 'chat-agents',
  migrations: [
    [
      '001-init',
      `
      CREATE TABLE chat_agents (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
        assistant_name TEXT NOT NULL DEFAULT '', persona TEXT NOT NULL DEFAULT '', facts TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '', greeting TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '',
        voice INTEGER NOT NULL DEFAULT 1, voice_lang TEXT NOT NULL DEFAULT '',
        use_site_pages INTEGER NOT NULL DEFAULT 1, use_faq_blocks INTEGER NOT NULL DEFAULT 1, use_project_profile INTEGER NOT NULL DEFAULT 1,
        source TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX chat_agents_loc ON chat_agents(location_id);
      CREATE TABLE chat_agent_conversations (
        conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
        location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES chat_agents(id) ON DELETE CASCADE,
        updated_at TEXT NOT NULL
      );
      `,
    ],
  ],
  register(app) {
    const { db, router } = app;
    const svc = chatAgentsService(app);
    app.services.chatAgents = svc;
    app.services.mcpTools = [...(app.services.mcpTools ?? []), ...TOOLS];

    // --- snapshots: the agents travel with the websites they are on ------------------------------------------------
    // A full snapshot takes every agent; copying one website takes the agents its pages show. On applying, the copied
    // websites are pointed at the new agents (funnels are created before snapshot parts run). The plan limit of the
    // target sub-account counts: agents beyond it are left out and their websites use the main agent.
    const FIELDS = ['name', 'enabled', 'assistant_name', 'persona', 'facts', 'title', 'greeting', 'color', 'voice', 'voice_lang', 'use_site_pages', 'use_faq_blocks', 'use_project_profile'] as const;
    const snapshotPart: SnapshotPart = {
      key: 'chat_agents',
      export(_app, locationId, only) {
        let rows = svc.list(locationId);
        if (only) {
          const used = new Set<string>();
          for (const fid of only.funnelIds ?? []) {
            const f = db.get<{ settings: string }>('SELECT settings FROM funnels WHERE id = ? AND location_id = ?', fid, locationId);
            const agentId = f ? (JSON.parse(f.settings || '{}').chat_agent_id as string | undefined) : undefined;
            if (agentId) used.add(agentId);
          }
          rows = rows.filter((a) => used.has(a.id));
        }
        return rows.map((a) => ({ id: a.id, ...Object.fromEntries(FIELDS.map((k) => [k, a[k]])) }));
      },
      apply(_app, locationId, items, ctx) {
        const map = new Map<string, string>();
        let n = 0;
        for (const it of items.slice(0, 1000)) {
          try {
            const input = Object.fromEntries(FIELDS.filter((k) => it[k] !== undefined).map((k) => [k, it[k]]));
            const fields = clean({ ...input, name: String(input.name ?? '').slice(0, MAX.name) });
            if (app.services.stockGate?.(locationId, 'agents')) break;
            const row = { id: id(), location_id: locationId, enabled: 1, voice: 1, use_site_pages: 1, use_faq_blocks: 1, use_project_profile: 1, source: 'snapshot', created_at: now(), updated_at: now(), ...fields };
            db.insert('chat_agents', row);
            if (typeof it.id === 'string') map.set(it.id, row.id);
            n++;
          } catch {
            /* an item this version can't read is skipped */
          }
        }
        const copied: { id: string }[] = ctx.created.funnels ?? [];
        for (const f of copied) {
          const raw = db.get<{ settings: string }>('SELECT settings FROM funnels WHERE id = ? AND location_id = ?', f.id, locationId);
          if (!raw) continue;
          const st = JSON.parse(raw.settings || '{}');
          if (!st.chat_agent_id) continue;
          const next = map.get(String(st.chat_agent_id));
          if (next) st.chat_agent_id = next;
          else delete st.chat_agent_id;
          db.run('UPDATE funnels SET settings = ? WHERE id = ?', JSON.stringify(st), f.id);
        }
        ctx.created.chat_agents = n;
      },
    };
    app.services.snapshotParts = [...(app.services.snapshotParts ?? []), snapshotPart];

    const sitesOut = (locId: string, agentId: string | null) =>
      db
        .all<{ id: string; name: string; settings: string }>('SELECT id, name, settings FROM funnels WHERE location_id = ? ORDER BY name COLLATE NOCASE', locId)
        .map((f) => ({ id: f.id, name: f.name, s: JSON.parse(f.settings || '{}') }))
        .filter((f) => (agentId ? f.s.chat_agent_id === agentId : !f.s.chat_agent_id && f.s.chat_widget))
        .map((f) => ({ id: f.id, name: f.name, chat_on: !!f.s.chat_widget }));
    const out = (a: ChatAgent) => ({ ...a, main: false, sites: sitesOut(a.location_id, a.id), embed: agentEmbed(app, a.location_id, a.id) });
    /** The sub-account's existing bot, listed first as the main agent (edited under Einstellungen → KI-Assistent / Live-Chat). */
    const main = (locId: string) => {
      const s = (app.services.aiChatBot?.get?.(locId) ?? {}) as Record<string, any>;
      const chat = (app.location(locId)?.settings.chat ?? {}) as Record<string, any>;
      return { id: 'main', main: true, name: s.assistant_name || 'KI-Assistent', assistant_name: s.assistant_name || '', enabled: !!s.enabled && !!chat.enabled, voice: !!chat.voice, sites: sitesOut(locId, null), embed: `<script src="${app.baseUrl()}/chat/${locId}/widget.js" async></script>` };
    };

    router.get('/api/chat-agents', 'location', (ctx) => ({ agents: [main(ctx.locationId), ...svc.list(ctx.locationId).map(out)] }));
    router.post('/api/chat-agents', 'location', (ctx) => out(svc.save(ctx.locationId, ctx.body ?? {})));
    router.get('/api/chat-agents/:id', 'location', (ctx) => {
      if (ctx.params.id === 'main') return main(ctx.locationId);
      const a = svc.get(ctx.locationId, ctx.params.id);
      if (!a) throw notFound('KI-Agent nicht gefunden');
      return out(a);
    });
    router.patch('/api/chat-agents/:id', 'location', (ctx) => out(svc.save(ctx.locationId, ctx.body ?? {}, ctx.params.id)));
    router.delete('/api/chat-agents/:id', 'location', (ctx) => {
      if (!svc.remove(ctx.locationId, ctx.params.id)) throw notFound('KI-Agent nicht gefunden');
      return { ok: true };
    });
    /** Puts an agent on a website (chat on, this agent answers there); agent "main" puts the main agent back. */
    router.post('/api/chat-agents/:id/site', 'location', (ctx) => {
      const agentId = ctx.params.id === 'main' ? null : ctx.params.id;
      if (agentId && !svc.get(ctx.locationId, agentId)) throw notFound('KI-Agent nicht gefunden');
      const wanted = str(ctx.body?.site, 'Website', { required: true, max: 200 }).replace(/^.*\/p\//, '').replace(/[/?#].*$/, '');
      const site = db.get<{ id: string; settings: string }>('SELECT id, settings FROM funnels WHERE location_id = ? AND (id = ? OR slug = ? OR lower(name) = lower(?))', ctx.locationId, wanted, wanted, wanted);
      if (!site) throw notFound(`Website „${wanted}“ nicht gefunden`);
      const s = JSON.parse(site.settings || '{}');
      s.chat_widget = true;
      if (agentId) s.chat_agent_id = agentId;
      else delete s.chat_agent_id;
      db.run('UPDATE funnels SET settings = ?, updated_at = ? WHERE id = ?', JSON.stringify(s), now(), site.id);
      return { ok: true, site: site.id, agent: agentId ?? 'main' };
    });
  },
};
