import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { votelTest } from '../server/modules/votel-import.js';
import { listVotelAgents, splitPrompt, tasksOf, votelHost, type VotelClient } from '../server/services/votel-import.js';
import { startTestApp } from './helpers.js';

const KEY = 'sk_test_votel_123';

/** In-memory Votel public API (only what the importer reads). Never talks to the network. */
const fake = {
  calls: [] as string[],
  leads: [
    { id: 'L1', first_name: 'Ava', last_name: 'Stone', email: 'AVA@example.com', phone: '+12085550100', company: 'Stone Realty', city: 'Boise', state: 'ID', postal_code: '83702', country: 'US', tags: ['buyer', 'hot'], notes: 'Wants a 3-bed home', custom_fields: { budget_range: '400-500k' }, pipeline_id: 'P1', column_id: 'C2', created_at: '2026-11-01T10:00:00Z' },
    { id: 'L2', first_name: 'Ben', last_name: 'Ray', email: 'ben@example.com', tags: [], pipeline_id: 'P1', column_id: 'C3' },
    { id: 'L3', full_name: 'Cleo Park', phone: '+12085550199' },
  ],
  tasks: [
    { id: 'T1', title: 'Call Ava back', description: 'About the showing', due_date: '2026-12-22', due_time: '14:30', related_lead_id: 'L1', is_completed: false },
    { id: 'T2', title: 'Send listing', is_completed: true, completed_at: '2026-12-01T09:00:00Z' },
  ],
  prompt: `You are Skylar, the listing assistant for 12 Pine Tree Lane.\n\n${'Answer questions about the home. '.repeat(150)}\n\nFacts: 3 beds, 2 baths.`,
};

function respond(url: string): { status: number; body: unknown } {
  const u = new URL(url);
  fake.calls.push(`${u.host}${u.pathname}`);
  const page = Number(u.searchParams.get('page') || 1);
  switch (u.pathname) {
    case '/api/leads': {
      const limit = Number(u.searchParams.get('limit') || 100);
      const data = fake.leads.slice((page - 1) * limit, page * limit);
      return { status: 200, body: { success: true, data, pagination: { page, limit, total: fake.leads.length, total_pages: Math.ceil(fake.leads.length / limit), has_next: page * limit < fake.leads.length, has_prev: page > 1 } } };
    }
    case '/api/lead-fields/configurations':
      return { status: 200, body: { email: { field_name: 'email', is_custom_field: false, data_type: 'email', label: 'Email' }, budget_range: { field_name: 'budget_range', is_custom_field: true, data_type: 'dropdown', label: 'Budget range', dropdown_options: [{ value: 'a', label: '400-500k' }] } } };
    case '/api/pipeline/':
      return { status: 200, body: { pipelines: [{ id: 'P1', name: 'Buyers', column_template_id: 'TPL1' }], columns: [] } };
    case '/api/pipeline/column-templates':
      return {
        status: 200,
        body: {
          templates: [
            {
              id: 'TPL1',
              name: 'Default',
              columns: [
                { id: 'C1', name: 'New', color: '#2563eb', position: 0, category: 'open' },
                { id: 'C3', name: 'Closed won', color: '#16a34a', position: 2, category: 'won' },
                { id: 'C2', name: 'Showing', color: '#f59e0b', position: 1, category: 'open' },
              ],
            },
          ],
        },
      };
    case '/api/tasks':
      return { status: 200, body: { success: true, groups: page === 1 ? { todo: { tasks: [fake.tasks[0]] }, done: [fake.tasks[1]] } : {} } };
    case '/api/agents':
      return {
        status: 200,
        body: [
          {
            agent_id: 'A1',
            enabled: true,
            metadata: { name: 'Realtor App – Pine Tree Lane Listing Assistant (pine)' },
            system_prompt: fake.prompt,
            model_settings: { provider: 'openai', model: 'gpt-realtime-mini' },
            voice_settings: { provider: 'cartesia', voice_name: 'Skylar - Friendly Guide' },
            transcription_settings: { language: 'en-US' },
            conversation_flow: { opening_messages: [{ channel: 'phone', message: 'Hello caller' }, { channel: 'web', message: 'Hi! Ask me anything about this home.' }] },
            ai_training: { websites: [{ url: 'https://example.com/pine' }], files: [{ name: 'brochure.pdf' }] },
            widgets: [{ agentName: 'Skylar' }],
          },
          { agent_id: 'A2', enabled: true, metadata: { name: 'Realtor App – Preview – Draft (preview-9)' }, system_prompt: 'x' },
        ],
      };
    default:
      return { status: 404, body: { detail: 'Not Found' } };
  }
}

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  votelTest.pauseMs = 0;
  votelTest.fetch = async (url, init) => {
    if (init.headers['x-api-key'] !== KEY) return { status: 401, text: async () => JSON.stringify({ detail: 'Invalid API key' }) };
    const r = respond(url);
    return { status: r.status, text: async () => JSON.stringify(r.body) };
  };
  t = await startTestApp();
  await t.setup();
});
afterAll(async () => {
  votelTest.fetch = undefined;
  await t.close();
});

async function runImport(body: Record<string, unknown>) {
  const r = await t.api.post('/api/import/votel', { api_key: KEY, ...body });
  expect(r.status).toBe(200);
  for (let i = 0; i < 100; i++) {
    const j = (await t.api.get(`/api/import/votel/jobs/${r.data.id}`)).data;
    if (j.status !== 'running') return j;
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error('import did not finish');
}

describe('Votel.ai import', () => {
  it('normalizes the address, splits long prompts and reads grouped task lists', () => {
    expect(votelHost('')).toBe('https://app.votel.ai');
    expect(votelHost('agency.example.com/app/x')).toBe('https://agency.example.com');
    expect(() => votelHost('http://agency.example.com')).toThrow();
    const sp = splitPrompt(fake.prompt);
    expect(sp.persona.length).toBeLessThanOrEqual(4000);
    expect(sp.persona + sp.facts).toContain('3 beds');
    expect(tasksOf({ groups: { a: [{ id: 1 }], b: { items: [{ id: 2 }] } } }).map((x) => x.id)).toEqual([1, 2]);
  });

  it('checks the key and lists what is there', async () => {
    expect((await t.api.post('/api/import/votel/probe', { api_key: 'sk_wrong' })).status).toBe(400);
    expect((await t.api.post('/api/import/votel/probe', { api_key: KEY, host: 'http://insecure.example.com' })).status).toBe(400);
    const p = (await t.api.post('/api/import/votel/probe', { api_key: KEY, host: 'agency.example.com' })).data;
    expect(p.contacts).toBe(3);
    expect(p.pipelines).toBe(1);
    expect(p.agents.map((a: any) => [a.id, a.preview])).toEqual([
      ['A1', false],
      ['A2', true],
    ]);
    expect(fake.calls.every((c) => c.startsWith('agency.example.com/'))).toBe(true);
  });

  it('imports fields, contacts, notes, pipeline stages as opportunities and tasks – and a second run updates instead of duplicating', async () => {
    const job = await runImport({});
    expect(job.status).toBe('done');
    expect(job.progress.counts).toMatchObject({ custom_fields: 1, pipelines: 1, contacts: 3, notes: 1, opportunities: 2, tasks: 2 });
    const db = t.app.db;
    const loc = t.api.location;
    const ava = db.get<any>('SELECT * FROM contacts WHERE location_id = ? AND email = ?', loc, 'ava@example.com');
    expect(ava.first_name).toBe('Ava');
    expect(JSON.parse(ava.tags)).toEqual(['buyer', 'hot']);
    expect(JSON.parse(ava.custom).budget_range).toBe('400-500k');
    // Address fields come along; the state goes into a "State / Province" field that lists can filter by.
    expect(ava).toMatchObject({ city: 'Boise', postal_code: '83702', country: 'US' });
    expect(JSON.parse(ava.custom).state).toBe('ID');
    expect(db.get<any>("SELECT label FROM custom_fields WHERE location_id = ? AND key = 'state'", loc)).toMatchObject({ label: 'State / Province' });
    expect(db.get<any>('SELECT body FROM notes WHERE contact_id = ?', ava.id).body).toBe('Wants a 3-bed home');
    expect(db.get<any>('SELECT first_name, last_name FROM contacts WHERE location_id = ? AND phone = ?', loc, '+12085550199')).toMatchObject({ first_name: 'Cleo', last_name: 'Park' });
    const pipe = db.get<any>("SELECT * FROM pipelines WHERE location_id = ? AND name = 'Buyers'", loc);
    expect(JSON.parse(pipe.stages).map((s: any) => s.name)).toEqual(['New', 'Showing', 'Closed won']);
    const opps = db.all<any>('SELECT o.status, o.stage_id, c.email FROM opportunities o JOIN contacts c ON c.id = o.contact_id WHERE o.pipeline_id = ? ORDER BY c.email', pipe.id);
    const stageName = (sid: string) => JSON.parse(pipe.stages).find((s: any) => s.id === sid)?.name;
    expect(opps.map((o) => [o.email, o.status, stageName(o.stage_id)])).toEqual([
      ['ava@example.com', 'open', 'Showing'],
      ['ben@example.com', 'won', 'Closed won'],
    ]);
    const tasks = db.all<any>("SELECT * FROM tasks WHERE location_id = ? AND title IN ('Call Ava back', 'Send listing') ORDER BY title", loc);
    expect(tasks.map((x) => [x.title, x.done, x.contact_id === ava.id])).toEqual([
      ['Call Ava back', 0, true],
      ['Send listing', 1, false],
    ]);
    expect(tasks[0].due_at).toBeTruthy();

    const before = ['contacts', 'opportunities', 'tasks', 'notes', 'pipelines'].map((tb) => db.get<any>(`SELECT COUNT(*) n FROM ${tb} WHERE location_id = ?`, loc).n);
    fake.leads[0].first_name = 'Avery';
    expect((await runImport({})).status).toBe('done');
    const after = ['contacts', 'opportunities', 'tasks', 'notes', 'pipelines'].map((tb) => db.get<any>(`SELECT COUNT(*) n FROM ${tb} WHERE location_id = ?`, loc).n);
    expect(after).toEqual(before);
    expect(db.get<any>('SELECT first_name FROM contacts WHERE id = ?', ava.id).first_name).toBe('Avery');
  });

  it('brings the chosen AI agents over as website AI agents, each its own', async () => {
    expect((await t.api.post('/api/import/votel', { api_key: KEY, parts: ['agent'] })).status).toBe(400);
    const job = await runImport({ parts: ['agent'], agent_ids: ['A1', 'A2'] });
    expect(job.status).toBe('done');
    expect(job.progress.counts.agent).toBe(2);
    expect(job.progress.agent.names).toHaveLength(2);
    expect(job.progress.agent.next.join(' ')).toMatch(/Gemini Live/);
    const list = (await t.api.get('/api/chat-agents')).data.agents;
    const sky = list.find((a: any) => a.name.includes('Pine Tree Lane'));
    expect(sky).toMatchObject({ source: 'votel', enabled: true, voice: true });
    const full = (await t.api.get(`/api/chat-agents/${sky.id}`)).data;
    expect(full).toMatchObject({ assistant_name: 'Skylar', greeting: 'Hi! Ask me anything about this home.', voice_lang: 'en-US', title: 'Talk to Skylar' });
    expect(full.persona).toContain('You are Skylar');
    expect(full.facts).toContain('https://example.com/pine');
    // the sub-account's own bot stays as it was
    expect(t.app.db.get<any>('SELECT data FROM ai_settings WHERE location_id = ?', t.api.location)?.data ?? '{}').not.toContain('Skylar');
    // a second run updates instead of duplicating; 'all' skips the builder's preview copies
    const again = await runImport({ parts: ['agent'], agent_ids: 'all' });
    expect(again.progress.counts.agent).toBe(1);
    expect((await t.api.get('/api/chat-agents')).data.agents).toHaveLength(list.length);
  });

  it('remembers the connection (key sealed) and updates from Votel without duplicates', async () => {
    expect((await t.api.get('/api/import/votel/connection')).data).toEqual({ connected: false });
    expect((await t.api.post('/api/import/votel/probe', {})).status).toBe(400);
    const r = await t.api.put('/api/import/votel/connection', { api_key: KEY });
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ connected: true, host: 'https://app.votel.ai', key_hint: '…_123' });
    expect(r.data.probe.agents.length).toBeGreaterThan(0);
    expect(JSON.stringify(r.data)).not.toContain(KEY);
    const row = t.app.db.get<any>('SELECT key_sealed FROM votel_connections WHERE location_id = ?', t.api.location);
    expect(row.key_sealed).not.toContain(KEY);
    // after leaving the page: no key needed for the check or the import
    expect((await t.api.post('/api/import/votel/probe', {})).status).toBe(200);
    expect((await t.api.post('/api/import/votel', { update: true })).status).toBe(400); // nothing imported with the saved connection yet
    const loc = t.api.location;
    const count = () => t.app.db.get<any>('SELECT COUNT(*) n FROM contacts WHERE location_id = ?', loc).n;
    const first = await runImport({ api_key: undefined, parts: ['contacts', 'agent'], agent_ids: ['A1'] });
    expect(first.status).toBe('done');
    const saved = (await t.api.get('/api/import/votel/connection')).data;
    expect(saved).toMatchObject({ last_parts: ['contacts', 'agent'], last_agent_ids: ['A1'] });
    expect(saved.last_import_at).toBeTruthy();
    const before = count();
    fake.leads.push({ id: 'L9', first_name: 'Nina', last_name: 'New', email: 'nina@example.com' } as any);
    const up = await runImport({ api_key: undefined, update: true });
    fake.leads.pop();
    expect(up.status).toBe('done');
    expect(count()).toBe(before + 1);
    expect(up.progress.counts.contacts_new).toBe(1);
    expect(up.progress.log.join(' ')).toMatch(/1 new, the rest updated/);
    expect((await t.api.del('/api/import/votel/connection')).data).toEqual({ connected: false });
  });

  it('imports one agent on demand for a copied website, without the company profile', async () => {
    const loc = t.api.location;
    const svc = (t.app.services as any).votelSiteAgent as (l: string, id: string) => Promise<string | undefined>;
    t.app.db.run("DELETE FROM votel_import_map WHERE location_id = ? AND kind = 'chat_agent'", loc);
    expect(await svc(loc, 'A1')).toBeUndefined(); // no saved connection yet
    expect((await t.api.put('/api/import/votel/connection', { api_key: KEY })).status).toBe(200);
    expect(await svc(loc, 'NOPE')).toBeUndefined(); // not in the Votel account
    const id = await svc(loc, 'A1');
    expect(id).toBeTruthy();
    const full = (await t.api.get(`/api/chat-agents/${id}`)).data;
    expect(full).toMatchObject({ source: 'votel', use_project_profile: false });
    expect(full.name).toContain('Pine Tree Lane');
    expect(await svc(loc, 'A1')).toBe(id); // second call reuses the mapping
    await t.api.del('/api/import/votel/connection');
  });

  it('pages through long agent lists', async () => {
    const all = Array.from({ length: 250 }, (_, i) => ({ agent_id: `X${i}`, metadata: { name: `Agent ${i}` } }));
    const asked: any[] = [];
    const client = {
      get: async (_path: string, q: Record<string, any> = {}) => {
        asked.push(q);
        if (q.offset !== undefined) return all.slice(q.offset, q.offset + q.limit);
        return all.slice(0, 100); // ignores page – like an API that only knows offset
      },
    } as unknown as VotelClient;
    const got = await listVotelAgents(client);
    expect(got).toHaveLength(250);
    expect(new Set(got.map((a) => a.agent_id)).size).toBe(250);
  });
});
