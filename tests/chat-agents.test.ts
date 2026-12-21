import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { retry } from '../server/services/anthropic.js';

/** Many website AI agents per sub-account: each with its own instructions, facts, greeting and voice, each on its own websites. */

type Reply = { status: number; json: any };
const calls: { body: any }[] = [];
const botJson = (reply: string) => ({
  status: 200,
  json: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: JSON.stringify({ reply, confidence: 0.9, handoff: false, handoff_reason: '', lead: { first_name: '', last_name: '', email: '', phone: '' }, buying_intent: false, intent_summary: '' }) }], stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 20 } },
});
let respond: () => Reply = () => botJson('Hi!');
const fake = (async (_url: string, init: any = {}) => {
  calls.push({ body: init.body ? JSON.parse(init.body) : null });
  const r = respond();
  return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json' } });
}) as unknown as typeof fetch;

const KEY = 'sk-ant-api03-testkey-abcdefghijklmnopqrstuvwxyz0123';
let t: Awaited<ReturnType<typeof startTestApp>>;
let keystone: any;
let maple: any;
const loc = () => t.api.location;
const chat = (body: Record<string, unknown>) =>
  t.api.raw(`/api/public/chat/${loc()}/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
const systemText = (c: { body: any }) => JSON.stringify(c.body?.system ?? '');
const settle = async () => {
  await t.app.events.flush();
  await new Promise((res) => setTimeout(res, 50));
};

beforeAll(async () => {
  retry.ms = 1;
  t = await startTestApp();
  t.app.services.aiFetch = fake;
  await t.setup();
  // The main agent stays quiet (bot off) – the website agents answer on their own sites anyway.
  await t.api.put('/api/ai/settings', { api_key: KEY, enabled: true, bot_mode: 'off', persona: 'MAIN-PERSONA' });
  keystone = (await t.api.post('/api/funnels', { name: 'Keystone Drive', template: 'blank' })).data;
  maple = (await t.api.post('/api/funnels', { name: 'Maple Court', template: 'blank' })).data;
  const page = (text: string) => JSON.stringify([{ type: 'text', text }]);
  t.app.db.run('UPDATE funnel_pages SET blocks = ? WHERE funnel_id = ?', page('Keystone has a heated pool and three bedrooms.'), keystone.id);
  t.app.db.run('UPDATE funnel_pages SET blocks = ? WHERE funnel_id = ?', page('Maple Court has a big garden.'), maple.id);
});
afterAll(async () => t.close());
beforeEach(() => {
  calls.length = 0;
  respond = () => botJson('Hi!');
});

describe('website AI agents', () => {
  let a1: any;
  let a2: any;

  it('creates as many agents as wanted and lists them after the main agent', async () => {
    a1 = (await t.api.post('/api/chat-agents', { name: 'Keystone Drive Listing Assistant', assistant_name: 'Kim', persona: 'You sell Keystone Drive.', facts: 'Price: $450,000.', greeting: 'Hi, I am Kim!', title: 'Ask about Keystone', voice_lang: 'en-US' })).data;
    expect(a1).toMatchObject({ name: 'Keystone Drive Listing Assistant', enabled: true, voice: true, main: false });
    a2 = (await t.api.post('/api/chat-agents', { name: 'Maple Court Assistant', persona: 'You sell Maple Court.', facts: 'Price: $300,000.' })).data;
    for (let i = 0; i < 5; i++) expect((await t.api.post('/api/chat-agents', { name: `Extra ${i}` })).status).toBe(200);
    const list = (await t.api.get('/api/chat-agents')).data.agents;
    expect(list[0]).toMatchObject({ id: 'main', main: true });
    expect(list).toHaveLength(8);
    expect(a1.embed).toContain(`widget.js?agent=${a1.id}`);
    expect((await t.api.post('/api/chat-agents', { name: '' })).status).toBe(400);
    expect((await t.api.post('/api/chat-agents', { name: 'x', color: 'red' })).status).toBe(400);
  });

  it('never draws the chat in a colour too light to read (a white imported widget colour), and the launcher is the orb pill', async () => {
    expect((await t.api.patch(`/api/chat-agents/${a2.id}`, { color: '#ffffff' })).status).toBe(200);
    const frame = await (await t.api.raw(`/chat/${loc()}/frame?ag=${a2.id}`)).text();
    expect(frame).toContain('--brand: #2563eb');
    expect(frame).not.toContain('--brand: #ffffff');
    const js = await (await t.api.raw(`/chat/${loc()}/widget.js?agent=${a2.id}`)).text();
    expect(js).toContain('attachShadow');
    expect(js).toMatch(/Chat with us|Chat mit uns/);
    expect(js).not.toContain('color:#ffffff');
    expect((await t.api.patch(`/api/chat-agents/${a2.id}`, { color: '' })).status).toBe(200);
  });

  it('keeps one conversation per website and agent, and names the website in the chat header', async () => {
    const page = (slug: string) => encodeURIComponent(`https://sites.example.com/p/${slug}`);
    const onMaple = await (await t.api.raw(`/chat/${loc()}/frame?ag=${a2.id}&page=${page(maple.slug)}`)).text();
    expect(onMaple).toContain('>Maple Court</div>');
    const onKeystone = await (await t.api.raw(`/chat/${loc()}/frame?ag=${a1.id}&page=${page(keystone.slug)}`)).text();
    expect(onKeystone).toContain('>Keystone Drive</div>');
    // the browser's stored chat is keyed by sub-account, agent and website – never by the sub-account alone
    expect(onMaple).toContain("key='pghl_chat_'+C.loc+'|'+(C.agent||'')+'|'+site");
    expect(onMaple).not.toContain("key='pghl_chat_'+C.loc,");
  });

  it('puts each agent on its own website; the page loads that agent', async () => {
    expect((await t.api.post(`/api/chat-agents/${a1.id}/site`, { site: keystone.slug })).data).toMatchObject({ ok: true, site: keystone.id });
    expect((await t.api.post(`/api/chat-agents/${a2.id}/site`, { site: 'Maple Court' })).status).toBe(200);
    const page = await (await t.api.raw(`/p/${keystone.slug}`)).text();
    expect(page).toContain(`/widget.js?agent=${a1.id}`);
    const js = await (await t.api.raw(`/chat/${loc()}/widget.js?agent=${a1.id}`)).text();
    expect(js).toContain(`ag="${a1.id}"`);
    const frame = await (await t.api.raw(`/chat/${loc()}/frame?ag=${a1.id}`)).text();
    expect(frame).toContain('Ask about Keystone');
    expect(frame).toContain('Hi, I am Kim!');
    expect(frame).toContain(`"agent":"${a1.id}"`);
    // the main chat is off, but the agents' chat windows work on their own
    expect(await (await t.api.raw(`/chat/${loc()}/widget.js`)).text()).toContain('chat off');
    const listed = (await t.api.get(`/api/chat-agents/${a1.id}`)).data;
    expect(listed.sites).toEqual([{ id: keystone.id, name: 'Keystone Drive', chat_on: true }]);
  });

  it('answers with the agent of the website: its own instructions, facts and only its site pages', async () => {
    respond = () => botJson('The house costs $450,000.');
    const r = await chat({ body: 'How much is it?', agent: a1.id });
    expect(r).toMatchObject({ ok: true, bot: true });
    await settle();
    const call = calls.find((c) => systemText(c).includes('Keystone'));
    expect(call, JSON.stringify(calls.map(systemText)).slice(0, 500)).toBeTruthy();
    const sys = systemText(call!);
    expect(sys).toContain('You sell Keystone Drive.');
    expect(sys).toContain('Price: $450,000.');
    expect(sys).toContain('heated pool');
    expect(sys).not.toContain('Maple Court has a big garden');
    expect(sys).not.toContain('MAIN-PERSONA');
    const log = (await (await t.api.raw(`/api/public/chat/${loc()}/messages?visitor=${r.visitor}`)).json()).messages;
    expect(log.map((m: any) => m.body).join(' ')).toContain('$450,000');
  });

  it('a second visitor on the other site gets the other agent; without an agent the main one (off) stays quiet', async () => {
    const r = await chat({ body: 'Tell me about the garden', agent: a2.id });
    expect(r.bot).toBe(true);
    await settle();
    expect(calls.some((c) => systemText(c).includes('You sell Maple Court.') && !systemText(c).includes('heated pool'))).toBe(true);
    calls.length = 0;
    await t.api.patch('/api/location', { settings: { chat: { enabled: true } } });
    const m = await chat({ body: 'Hello main' });
    expect(m.bot).toBe(false);
    await settle();
    expect(calls).toHaveLength(0);
  });

  it('a switched-off agent does not answer; an agent of another sub-account is ignored', async () => {
    await t.api.patch(`/api/chat-agents/${a2.id}`, { enabled: false });
    expect((await t.api.raw(`/chat/${loc()}/frame?ag=${a2.id}`)).status).toBe(404);
    const other = (await t.api.post('/api/locations', { name: 'Other client' })).data.id;
    const foreign = (await t.api.post('/api/chat-agents', { name: 'Foreign' }, { 'x-location-id': other })).data;
    expect(foreign.id).toBeTruthy();
    const js = await (await t.api.raw(`/chat/${loc()}/widget.js?agent=${foreign.id}`)).text();
    expect(js).not.toContain(foreign.id);
  });

  it('the website settings pick the agent; an empty choice means the main agent', async () => {
    await t.api.patch(`/api/funnels/${maple.id}`, { settings: { chat_agent_id: a2.id } });
    expect(await (await t.api.raw(`/p/${maple.slug}`)).text()).toContain(`widget.js?agent=${a2.id}`);
    await t.api.patch(`/api/funnels/${maple.id}`, { settings: { chat_agent_id: '' } });
    expect(await (await t.api.raw(`/p/${maple.slug}`)).text()).not.toContain('widget.js?agent=');
    await t.api.patch(`/api/funnels/${maple.id}`, { settings: { chat_agent_id: '"><script>' } });
    expect((await t.api.get(`/api/funnels/${maple.id}`)).data.settings.chat_agent_id).toBe('');
    await t.api.post(`/api/chat-agents/${a2.id}/site`, { site: maple.id });
  });

  it('deleting an agent puts its websites back on the main agent', async () => {
    expect((await t.api.del(`/api/chat-agents/${a2.id}`)).status).toBe(200);
    const f = (await t.api.get(`/api/funnels/${maple.id}`)).data;
    expect(f.settings.chat_agent_id).toBeUndefined();
    expect(f.settings.chat_widget).toBe(true);
    expect((await t.api.get(`/api/chat-agents/${a2.id}`)).status).toBe(404);
  });

  it('the AI assistant can list and create agents and put one on a site', async () => {
    const tools = (t.app.services.mcpTools ?? []) as any[];
    expect(tools.map((x) => x.name)).toEqual(expect.arrayContaining(['ghl_list_chat_agents', 'ghl_save_chat_agent']));
    const en = (await t.api.get('/api/agent/tools', { 'x-pghl-lang': 'en' })).data as any[];
    expect(en.find((x) => x.name === 'ghl_save_chat_agent')).toMatchObject({ klass: 'write' });
  });
});

describe('website AI agents in snapshots', () => {
  const inLoc = async <T>(loc: string, fn: () => Promise<T>): Promise<T> => {
    const before = t.api.location;
    t.api.setLocation(loc);
    try {
      return await fn();
    } finally {
      t.api.setLocation(before);
    }
  };

  it('a snapshot takes every agent, and the copied websites show the copied agents', async () => {
    const mine = (await t.api.get('/api/chat-agents')).data.agents.filter((a: any) => !a.main);
    const kim = mine.find((a: any) => a.assistant_name === 'Kim');
    const snap = await t.api.post('/api/snapshots', { location_id: loc(), name: 'With agents' });
    expect(snap.status).toBe(200);
    expect(snap.data.summary?.website_agents ?? (await t.api.get('/api/snapshots')).data.find((x: any) => x.id === snap.data.id).summary.website_agents).toBe(mine.length);
    const client = (await t.api.post('/api/agency/clients', { name: 'Clone client', snapshot_id: snap.data.id })).data.location.id;
    const copied = (await inLoc(client, () => t.api.get('/api/chat-agents'))).data.agents.filter((a: any) => !a.main);
    expect(copied).toHaveLength(mine.length);
    const kim2 = copied.find((a: any) => a.name === kim.name);
    expect(kim2.id).not.toBe(kim.id);
    expect(kim2.sites.map((x: any) => x.name)).toEqual(['Keystone Drive']);
    const full = (await inLoc(client, () => t.api.get(`/api/chat-agents/${kim2.id}`))).data;
    expect(full).toMatchObject({ assistant_name: 'Kim', persona: 'You sell Keystone Drive.', facts: 'Price: $450,000.', greeting: 'Hi, I am Kim!', source: 'snapshot' });
    // the copied website names the new agent, never the original one
    const site = (await inLoc(client, () => t.api.get('/api/funnels'))).data.find((f: any) => f.name === 'Keystone Drive');
    const html = await (await t.api.raw(`/p/${site.slug}`)).text();
    expect(html).toContain(`widget.js?agent=${kim2.id}`);
    expect(html).not.toContain(kim.id);
  });

  it('copying one website takes only the agent on it', async () => {
    const target = (await t.api.post('/api/agency/clients', { name: 'One site client' })).data.location.id;
    expect((await t.api.post(`/api/funnels/${keystone.id}/copy`, { location_id: target })).status).toBe(200);
    const copied = (await inLoc(target, () => t.api.get('/api/chat-agents'))).data.agents.filter((a: any) => !a.main);
    expect(copied.map((a: any) => a.assistant_name)).toEqual(['Kim']);
  });
});

