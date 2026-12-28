import type { App } from '../core/app.js';
import { id, now } from '../core/util.js';
import { upsertContact } from './contacts.js';
import { safeFetch } from './net.js';
import { luminance } from './form-themes.js';

/**
 * Pulls a Votel.ai account (or a white-label copy of it) into a sub-account: custom fields, contacts with their notes,
 * pipelines with their stages (a Votel contact sits in a pipeline column itself – here that becomes an opportunity), tasks,
 * and its AI agents as the sub-account's website AI agents (server/modules/chat-agents.ts), one each. Votel's public API takes a secret key (sk_…) in X-API-Key.
 * Idempotent: what was imported is remembered in votel_import_map, so a second run updates instead of duplicating.
 * The key is held in memory for the run, or saved sealed when the person saves the connection (modules/votel-import.ts).
 */

export const VOTEL_DEFAULT_HOST = 'https://app.votel.ai';
export const VOTEL_PARTS = ['custom_fields', 'contacts', 'pipelines', 'tasks', 'agent'] as const;
export type VotelPart = (typeof VOTEL_PARTS)[number];

export type VotelFetch = (url: string, init: { method: string; headers: Record<string, string> }) => Promise<{ status: number; text(): Promise<string> }>;

export class VotelError extends Error {
  constructor(
    public status: number,
    message: string,
    public path: string,
  ) {
    super(`${message} (${path})`);
  }
}

/** The account's address: https only, no path – Votel itself or the agency's white-label domain. */
export function votelHost(raw: unknown): string {
  const v = String(raw ?? '').trim() || VOTEL_DEFAULT_HOST;
  let u: URL;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    throw new Error('Votel-Adresse ist keine gültige Adresse');
  }
  if (u.protocol !== 'https:') throw new Error('Votel-Adresse muss mit https:// beginnen');
  return `https://${u.host}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class VotelClient {
  constructor(
    private host: string,
    private key: string,
    private fetchImpl: VotelFetch = (url, init) => safeFetch(url, { ...init, timeoutMs: 30_000, maxBytes: 20 * 1024 * 1024, secretHeaders: ['x-api-key'] }),
    private pauseMs = 100,
  ) {}

  async get(path: string, query: Record<string, string | number | boolean | undefined> = {}): Promise<any> {
    const url = new URL(this.host + path);
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    for (let attempt = 0; attempt < 5; attempt++) {
      const r = await this.fetchImpl(url.toString(), { method: 'GET', headers: { 'x-api-key': this.key, accept: 'application/json' } });
      if (r.status === 429) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      const text = await r.text();
      let j: any = null;
      try {
        j = text ? JSON.parse(text) : {};
      } catch {
        /* not JSON */
      }
      if (r.status === 401 || r.status === 403) throw new VotelError(r.status, 'Votel hat den API-Schlüssel abgelehnt', path);
      if (r.status >= 400) throw new VotelError(r.status, typeof j?.detail === 'string' ? j.detail : `HTTP ${r.status}`, path);
      if (j === null) throw new VotelError(r.status, 'Antwort ist kein JSON – stimmt die Votel-Adresse?', path);
      if (this.pauseMs) await sleep(this.pauseMs);
      return j;
    }
    throw new VotelError(429, 'Rate-Limit', path);
  }
}

const arr = (v: any): any[] => (Array.isArray(v) ? v : []);
const s = (v: any, max = 500): string => (v === undefined || v === null ? '' : String(v).trim().slice(0, max));

/** An agent as shown in the picker: preview copies (the builder's drafts) are marked so the UI can hide them. */
export interface VotelAgentInfo {
  id: string;
  name: string;
  enabled: boolean;
  preview: boolean;
  model: string;
  voice: string;
}
function agentInfo(a: any): VotelAgentInfo {
  const name = s(a?.metadata?.name ?? a?.name, 200) || s(a?.agent_id);
  return {
    id: s(a?.agent_id ?? a?.id, 100),
    name,
    enabled: a?.enabled !== false,
    preview: /\bpreview\b/i.test(name),
    model: [s(a?.model_settings?.provider, 40), s(a?.model_settings?.model, 80)].filter(Boolean).join(' / '),
    voice: [s(a?.voice_settings?.provider, 40), s(a?.voice_settings?.voice_name, 80)].filter(Boolean).join(' / '),
  };
}

/**
 * All agents of the account. GET /api/agents is not in Votel's public reference and answers with at most a page of
 * agents (200 seen), so when a full page comes back the next pages are asked for (page/limit, then offset) until a
 * page brings no new agent.
 */
export async function listVotelAgents(client: VotelClient): Promise<any[]> {
  const first = arr(await client.get('/api/agents'));
  const byId = new Map<string, any>();
  const addAll = (list: any[]) => {
    let fresh = 0;
    for (const a of list) {
      const k = s(a?.agent_id ?? a?.id, 100);
      if (k && !byId.has(k)) (byId.set(k, a), fresh++);
    }
    return fresh;
  };
  addAll(first);
  const size = first.length;
  if (size < 50) return [...byId.values()];
  for (const q of [(n: number) => ({ page: n + 1, limit: size }), (n: number) => ({ offset: n * size, limit: size })]) {
    let gained = 0;
    for (let n = 1; n < 50; n++) {
      let page: any[];
      try {
        page = arr(await client.get('/api/agents', q(n)));
      } catch {
        break;
      }
      const fresh = addAll(page);
      gained += fresh;
      if (!fresh || page.length < size) break;
    }
    if (gained) break;
  }
  return [...byId.values()];
}

/** What the key can see, without writing anything. A rejected key throws. */
export async function probeVotel(client: VotelClient) {
  const out: { contacts?: number; pipelines?: number; agents: VotelAgentInfo[]; checks: Record<string, true | string> } = { agents: [], checks: {} };
  try {
    const j = await client.get('/api/leads', { page: 1, limit: 1, contact_type: 'contact' });
    out.contacts = Number(j?.pagination?.total) || arr(j?.data).length;
    out.checks.contacts = true;
  } catch (e) {
    if (e instanceof VotelError && (e.status === 401 || e.status === 403)) throw e;
    out.checks.contacts = (e as Error).message;
  }
  try {
    out.pipelines = arr((await client.get('/api/pipeline/'))?.pipelines).length;
    out.checks.pipelines = true;
  } catch (e) {
    out.checks.pipelines = (e as Error).message;
  }
  try {
    out.agents = (await listVotelAgents(client)).map(agentInfo).filter((a) => a.id);
    out.checks.agents = true;
  } catch (e) {
    out.checks.agents = (e as Error).message;
  }
  return out;
}

export interface VotelProgress {
  part: string;
  done: number;
  total?: number;
  log: string[];
  counts: Record<string, number>;
  /** After the agent part: the imported agents and what is left to do. */
  agent?: { name: string; names: string[]; next: string[] };
}

function mapFieldType(t: string): string {
  switch (String(t || '').toLowerCase()) {
    case 'textarea':
    case 'long_text':
    case 'rich_text':
      return 'textarea';
    case 'number':
    case 'currency':
    case 'decimal':
    case 'integer':
    case 'percent':
      return 'number';
    case 'date':
    case 'datetime':
      return 'date';
    case 'dropdown':
    case 'select':
    case 'radio':
      return 'select';
    case 'checkbox':
    case 'boolean':
    case 'multiselect':
      return 'checkbox';
    case 'email':
      return 'email';
    case 'phone':
      return 'phone';
    case 'url':
      return 'url';
    default:
      return 'text';
  }
}

const fieldKey = (name: string) =>
  String(name)
    .replace(/[^a-z0-9_]/gi, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase()
    .slice(0, 60);

/** A task list answer: a plain list, {tasks|data|items}, or Votel's grouped form {groups: {key: [...] | {tasks|items|data}}}. */
export function tasksOf(j: any): any[] {
  if (Array.isArray(j)) return j;
  for (const k of ['tasks', 'data', 'items', 'results']) if (Array.isArray(j?.[k])) return j[k];
  const out: any[] = [];
  for (const g of Object.values(j?.groups ?? {})) {
    const g2: any = g;
    if (Array.isArray(g2)) out.push(...g2);
    else for (const k of ['tasks', 'items', 'data']) if (Array.isArray(g2?.[k])) out.push(...g2[k]);
  }
  return out;
}

/** The agent's instructions split for the chat bot: persona holds up to 4000 characters, the rest goes to the facts. */
export function splitPrompt(prompt: string): { persona: string; facts: string } {
  const p = String(prompt ?? '').trim();
  if (p.length <= 4000) return { persona: p, facts: '' };
  let cut = p.lastIndexOf('\n\n', 4000);
  if (cut < 2000) cut = p.lastIndexOf('\n', 4000);
  if (cut < 2000) cut = 4000;
  return { persona: p.slice(0, cut).trim(), facts: p.slice(cut).trim() };
}

export async function importFromVotel(
  app: App,
  locationId: string,
  client: VotelClient,
  /**
   * agentList: an already fetched agent list (one site after another asks for its own agent).
   * forSite: the agent answers for one copied website – the sub-account's company profile is left out, since a sub-account
   * may hold many businesses' sites (docs/sites.md#copied-websites).
   */
  opts: { parts: VotelPart[]; agentIds?: string[] | 'all'; agentId?: string; agentList?: any[]; forSite?: boolean },
  progress: VotelProgress = { part: '', done: 0, log: [], counts: {} },
) {
  const db = app.db;
  const say = (m: string) => progress.log.push(`${new Date().toLocaleTimeString('en-GB')} ${m}`);
  const count = (k: string, n = 1) => (progress.counts[k] = (progress.counts[k] ?? 0) + n);
  const want = (p: VotelPart) => opts.parts.includes(p);
  const mapped = (kind: string, ext: string): string | undefined =>
    db.get<{ local_id: string }>('SELECT local_id FROM votel_import_map WHERE location_id = ? AND kind = ? AND ext_id = ?', locationId, kind, String(ext))?.local_id;
  const remember = (kind: string, ext: string, local: string) =>
    db.run(
      'INSERT INTO votel_import_map (location_id, kind, ext_id, local_id, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(location_id, kind, ext_id) DO UPDATE SET local_id = excluded.local_id, updated_at = excluded.updated_at',
      locationId,
      kind,
      String(ext),
      local,
      now(),
    );
  const alive = (table: 'pipelines' | 'contacts' | 'opportunities' | 'tasks' | 'notes', localId?: string) => !!localId && !!db.get(`SELECT id FROM ${table} WHERE id = ? AND location_id = ?`, localId, locationId);

  // Custom fields first: contacts carry their values by field name.
  const customKeys = new Map<string, string>();
  if (want('custom_fields') || want('contacts')) {
    progress.part = 'custom_fields';
    try {
      const j = await client.get('/api/lead-fields/configurations', { scope: 'in_use' });
      const list: any[] = Array.isArray(j) ? j : Object.values(j ?? {});
      for (const f of list) {
        if (!f || typeof f !== 'object' || !f.is_custom_field || !f.field_name) continue;
        const key = fieldKey(f.field_name);
        if (!key) continue;
        customKeys.set(String(f.field_name), key);
        if (!want('custom_fields')) continue;
        const options = arr(f.dropdown_options)
          .map((o: any) => s(o?.label ?? o?.value, 200))
          .filter(Boolean);
        db.run(
          `INSERT INTO custom_fields (id, location_id, key, label, type, options, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(location_id, key) DO UPDATE SET label = excluded.label, type = excluded.type, options = excluded.options`,
          id(),
          locationId,
          key,
          s(f.label, 200) || key,
          mapFieldType(f.data_type),
          JSON.stringify(options),
          Number(f.display_order) || 0,
          now(),
        );
        count('custom_fields');
      }
      say(`Custom fields: ${progress.counts.custom_fields ?? 0}`);
    } catch (e) {
      say(`Custom fields skipped: ${(e as Error).message}`);
    }
  }

  // Pipelines before contacts: a contact's pipeline column becomes an opportunity.
  const pipelines = new Map<string, { id: string; stages: Map<string, { id: string; category: string }>; firstStage: string }>();
  if (want('pipelines')) {
    progress.part = 'pipelines';
    try {
      const templates = new Map<string, any[]>();
      try {
        for (const t of arr((await client.get('/api/pipeline/column-templates'))?.templates)) templates.set(String(t.id), arr(t.columns));
      } catch {
        /* the columns come per pipeline below */
      }
      const j = await client.get('/api/pipeline/');
      for (const p of arr(j?.pipelines)) {
        let cols = templates.get(String(p.column_template_id)) ?? [];
        if (!cols.length) {
          try {
            const c = await client.get(`/api/pipeline/${encodeURIComponent(p.id)}/columns`);
            cols = Array.isArray(c) ? c : arr(c?.columns);
          } catch {
            cols = arr(j?.columns);
          }
        }
        cols = [...cols].sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
        const stages: { id: string; name: string; color?: string }[] = cols.map((c: any) => ({
          id: `v${String(c.id).replace(/[^a-z0-9]/gi, '').slice(0, 20)}`,
          name: s(c.name, 100) || 'Stage',
          ...(c.color ? { color: s(c.color, 20) } : {}),
        }));
        if (!stages.length) stages.push({ id: 'vnew', name: 'New' });
        const prior = mapped('pipeline', p.id);
        const name = s(p.name, 200) || 'Pipeline';
        let pid: string;
        if (prior && alive('pipelines', prior)) {
          pid = prior;
          db.run('UPDATE pipelines SET name = ?, stages = ? WHERE id = ?', name, JSON.stringify(stages), pid);
        } else {
          pid = id();
          db.insert('pipelines', { id: pid, location_id: locationId, name, stages, created_at: now() });
          remember('pipeline', p.id, pid);
        }
        pipelines.set(String(p.id), {
          id: pid,
          stages: new Map(cols.map((c: any, i: number) => [String(c.id), { id: stages[i].id, category: String(c.category ?? 'open') }])),
          firstStage: stages[0].id,
        });
        count('pipelines');
      }
      say(`Pipelines: ${progress.counts.pipelines ?? 0}`);
    } catch (e) {
      say(`Pipelines skipped: ${(e as Error).message}`);
    }
  }

  const contactOf = new Map<string, string>();
  for (const r of db.all<{ ext_id: string; local_id: string }>("SELECT ext_id, local_id FROM votel_import_map WHERE location_id = ? AND kind = 'contact'", locationId)) contactOf.set(r.ext_id, r.local_id);

  let stateField = false;
  const importContact = (c: any) => {
    const custom: Record<string, any> = {};
    for (const [k, v] of Object.entries(c.custom_fields && typeof c.custom_fields === 'object' ? c.custom_fields : {})) {
      if (v === undefined || v === null || v === '') continue;
      custom[customKeys.get(k) ?? fieldKey(k)] = Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : v;
    }
    if (c.job_title && custom.job_title === undefined) custom.job_title = s(c.job_title, 200);
    // State/province has no column of its own: it goes into a "State / Province" field, which lists can filter by.
    const state = s(c.state || c.mailing_state || c.billing_state, 120);
    if (state && custom.state === undefined) {
      custom.state = state;
      if (!stateField) {
        db.run(
          "INSERT INTO custom_fields (id, location_id, key, label, type, options, position, created_at) VALUES (?, ?, 'state', 'State / Province', 'text', '[]', 0, ?) ON CONFLICT(location_id, key) DO NOTHING",
          id(),
          locationId,
          now(),
        );
        stateField = true;
      }
    }
    const prior = contactOf.get(String(c.id));
    const tags = arr(c.tags)
      .map((t: any) => s(typeof t === 'object' ? t?.name : t, 80))
      .filter(Boolean);
    const { contact, created } = upsertContact(
      app,
      locationId,
      {
        id: alive('contacts', prior) ? prior : undefined,
        first_name: s(c.first_name),
        last_name: s(c.last_name),
        name: !c.first_name && !c.last_name ? s(c.full_name) : undefined,
        email: s(c.email).toLowerCase(),
        phone: s(c.phone || c.mobile_phone || c.work_phone),
        company: s(c.company),
        address: s(c.address || c.street || c.mailing_street || c.address_line1, 300),
        city: s(c.city || c.mailing_city, 120),
        postal_code: s(c.postal_code || c.zip || c.zip_code || c.mailing_postal_code, 30),
        country: s(c.country || c.mailing_country, 80),
        website: s(c.website || c.linkedin_url),
        source: s(c.source, 100) || 'Votel',
        tags,
        custom,
        dnd: !!(c.do_not_call && c.do_not_text && c.do_not_email),
        created_at: c.created_at || undefined,
      },
      { source: 'Votel import', quiet: true },
    );
    contactOf.set(String(c.id), contact.id);
    remember('contact', c.id, contact.id);
    count('contacts');
    if (created) count('contacts_new');
    const note = s(c.notes, 20_000);
    if (note && !alive('notes', mapped('note', c.id))) {
      const nid = id();
      db.insert('notes', { id: nid, location_id: locationId, contact_id: contact.id, body: note, created_at: c.created_at || now(), updated_at: now() });
      remember('note', c.id, nid);
      count('notes');
    }
    const p = c.pipeline_id ? pipelines.get(String(c.pipeline_id)) : undefined;
    if (p) {
      const st = (c.column_id && p.stages.get(String(c.column_id))) || { id: p.firstStage, category: 'open' };
      const status = st.category === 'won' ? 'won' : st.category === 'lost' ? 'lost' : 'open';
      const person = [s(c.first_name), s(c.last_name)].filter(Boolean).join(' ') || s(c.full_name) || s(c.email) || 'Opportunity';
      const row = { pipeline_id: p.id, stage_id: st.id, contact_id: contact.id, name: s(c.company) ? `${person} – ${s(c.company)}` : person, value: Math.round(Number(c.value) || 0), status, source: 'Votel', updated_at: now() };
      const prev = mapped('opportunity', c.id);
      if (alive('opportunities', prev)) db.update('opportunities', prev!, row);
      else {
        const oid = id();
        db.insert('opportunities', { id: oid, location_id: locationId, created_at: c.created_at || now(), stage_changed_at: now(), ...row });
        remember('opportunity', c.id, oid);
      }
      count('opportunities');
    }
    return contact.id;
  };

  if (want('contacts')) {
    progress.part = 'contacts';
    progress.done = 0;
    try {
      for (let page = 1; page < 10_000; page++) {
        const j = await client.get('/api/leads', { page, limit: 100, contact_type: 'contact' });
        const list = arr(j?.data);
        progress.total = Number(j?.pagination?.total) || progress.total;
        db.tx(() => list.forEach(importContact));
        progress.done += list.length;
        const more = j?.pagination?.has_next;
        if (!list.length || more === false || (more === undefined && list.length < 100)) break;
      }
      say(`Contacts: ${progress.counts.contacts ?? 0} (${progress.counts.contacts_new ?? 0} new, the rest updated – nothing duplicated)${progress.counts.opportunities ? `, opportunities: ${progress.counts.opportunities}` : ''}`);
    } catch (e) {
      say(`Contacts stopped: ${(e as Error).message}`);
    }
  }

  if (want('tasks')) {
    progress.part = 'tasks';
    progress.done = 0;
    try {
      const seen = new Set<string>();
      for (let page = 1; page < 1000; page++) {
        const list = tasksOf(await client.get('/api/tasks', { page, limit: 100 })).filter((t) => t?.id && !seen.has(String(t.id)));
        if (!list.length) break;
        db.tx(() => {
          for (const t of list) {
            seen.add(String(t.id));
            const due = t.due_date ? `${String(t.due_date).slice(0, 10)}T${t.due_time ? String(t.due_time).slice(0, 5) : '09:00'}:00` : null;
            const done = !!(t.is_completed ?? t.completed ?? t.completed_at);
            const leadId = s(t.related_lead_id ?? arr(t.related_lead_ids)[0], 100);
            const row = {
              title: s(t.title, 300) || 'Task',
              description: s(t.description, 20_000),
              due_at: due && !Number.isNaN(Date.parse(due)) ? new Date(due).toISOString() : null,
              done: done ? 1 : 0,
              completed_at: done ? s(t.completed_at, 40) || now() : null,
              contact_id: leadId ? (contactOf.get(leadId) ?? null) : null,
            };
            const prev = mapped('task', t.id);
            if (alive('tasks', prev)) db.update('tasks', prev!, row);
            else {
              const tid = id();
              db.insert('tasks', { id: tid, location_id: locationId, created_at: s(t.created_at, 40) || now(), ...row });
              remember('task', t.id, tid);
              count('tasks_new');
            }
            count('tasks');
          }
        });
        progress.done += list.length;
      }
      say(`Tasks: ${progress.counts.tasks ?? 0} (${progress.counts.tasks_new ?? 0} new)`);
    } catch (e) {
      say(`Tasks skipped: ${(e as Error).message}`);
    }
  }

  const wantedAgents = opts.agentIds ?? (opts.agentId ? [opts.agentId] : []);
  if (want('agent') && (wantedAgents === 'all' || wantedAgents.length)) {
    progress.part = 'agent';
    try {
      const agents = app.services.chatAgents as import('../modules/chat-agents.js').ChatAgentsService | undefined;
      const bot = app.services.aiChatBot as { ready: (l: string) => boolean } | undefined;
      if (!agents) throw new Error('website AI agents are missing in this installation');
      const all = opts.agentList ?? (await listVotelAgents(client));
      const pick = wantedAgents === 'all' ? all.filter((a) => !agentInfo(a).preview) : all.filter((a) => wantedAgents.includes(String(a?.agent_id ?? a?.id)));
      if (!pick.length) throw new Error('agent not found in this Votel account');
      progress.total = pick.length;
      progress.done = 0;
      const names: string[] = [];
      let voices = 0;
      let files = 0;
      for (const a of pick) {
        const info = agentInfo(a);
        try {
          const { persona, facts } = splitPrompt(a.system_prompt);
          const sources = [
            ...arr(a.ai_training?.websites)
              .map((w: any) => s(typeof w === 'string' ? w : (w?.url ?? w?.website), 300))
              .filter(Boolean)
              .map((u: string) => `Website: ${u}`),
            ...arr(a.ai_training?.files)
              .map((f: any) => s(typeof f === 'string' ? f : (f?.name ?? f?.filename), 200))
              .filter(Boolean)
              .map((n: string) => `File: ${n}`),
          ];
          const widget = arr(a.widgets)[0] ?? {};
          const botName =
            s(widget.agentName, 60) ||
            info.name
              .replace(/^.*?–\s*/, '')
              .replace(/\s*\([^)]*\)\s*$/, '')
              .slice(0, 60) ||
            'AI assistant';
          const opening = arr(a.conversation_flow?.opening_messages);
          const greeting = s((opening.find((m: any) => m?.channel === 'web') ?? opening[0])?.message, 500);
          const lang = s(a.transcription_settings?.language, 10);
          const color = String(widget.primaryColor ?? widget.color ?? '');
          const input = {
            name: info.name.slice(0, 120) || botName,
            assistant_name: botName,
            enabled: info.enabled,
            voice: true,
            persona,
            facts: [facts, sources.length ? `Sources of the imported agent:\n${sources.join('\n')}` : ''].filter(Boolean).join('\n\n').slice(0, 20_000),
            title: s(widget.title ?? widget.headerTitle, 60) || `Talk to ${botName}`.slice(0, 60),
            greeting,
            voice_lang: /^[a-z]{2}(-[A-Za-z]{2})?$/.test(lang) ? lang : '',
            color: /^#[0-9a-f]{6}$/i.test(color) && luminance(color) <= 0.6 ? color : '', // a white widget colour would hide the chat's header and buttons
            use_site_pages: true,
            use_faq_blocks: true,
            use_project_profile: !opts.forSite,
            source: 'votel',
          };
          const known = mapped('chat_agent', info.id);
          const existing = known ? agents.get(locationId, known) : undefined;
          const saved = agents.save(locationId, input, existing?.id);
          if (!existing) count('agents_new');
          remember('chat_agent', info.id, saved.id);
          names.push(info.name);
          count('agent');
          if (info.voice) voices++;
          if (arr(a.ai_training?.files).length) files++;
        } catch (e) {
          say(`AI agent "${info.name}" skipped: ${(e as Error).message}`);
        }
        progress.done++;
      }
      progress.agent = {
        name: names[0] ?? '',
        names,
        next: [
          ...(bot?.ready(locationId) ? [] : ['Add an AI key under Settings → AI assistant and turn it on, otherwise the agents cannot answer.']),
          'Put each agent on its website: AI agents (left menu) → "Put on a website" (or paste its embed code into an outside site).',
          ...(voices ? ['Votel voices do not carry over: talking uses Gemini Live.'] : []),
          ...(files ? ['Knowledge files stay in Votel: paste what matters into each agent\'s facts.'] : []),
        ],
      };
      say(`AI agents: ${names.length} (${progress.counts.agents_new ?? 0} new, the rest updated) – find them under AI agents in the left menu`);
    } catch (e) {
      say(`AI agents skipped: ${(e as Error).message}`);
    }
  }

  progress.part = 'done';
  return progress;
}
