import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { retry } from '../server/services/anthropic.js';
import { starterPrompt, usefulLinks } from '../server/services/agent-starters.js';

/**
 * The agent builder (KI-Agenten): starting points (blank, use case, website), a knowledge base per agent plus shared knowledge,
 * a test chat that stores nothing, folders and switching all agents on or off.
 */

const calls: { body: any }[] = [];
const msg = (text: string) => ({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 20 } });
const bot = (reply: string, extra: Record<string, unknown> = {}) => JSON.stringify({ reply, confidence: 0.9, handoff: false, handoff_reason: '', lead: { first_name: '', last_name: '', email: '', phone: '' }, buying_intent: false, intent_summary: '', ...extra });
const builder = JSON.stringify({ business: 'Right Weigh Scales', summary: 'We calibrate and repair scales in Northern California.', services: ['Scale calibration', 'Scale repair'], facts: ['Phone (510) 315-8883'], faqs: [{ q: 'Do you repair on site?', a: 'Yes, on site or in our shop.' }] });
let botReply = () => bot('Hello from the test!');
const fake = (async (_url: string, init: any = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  calls.push({ body });
  const text = JSON.stringify(body?.system ?? '').includes('You set up the knowledge') ? builder : botReply();
  return new Response(JSON.stringify(msg(text)), { status: 200, headers: { 'content-type': 'application/json' } });
}) as unknown as typeof fetch;

const KEY = 'sk-ant-api03-testkey-abcdefghijklmnopqrstuvwxyz0123';
let t: Awaited<ReturnType<typeof startTestApp>>;
let site: Server;
let siteUrl = '';
const PAGES: Record<string, string> = {
  '/': '<html><head><title>Right Weigh Scales | Home</title></head><body><h1>Scale calibration</h1><p>Registered service agency in California.</p><a href="/about">About us</a> <a href="/faq">FAQ</a> <a href="/cart.pdf">PDF</a> <a href="https://other.example/about">elsewhere</a></body></html>',
  '/about': '<html><head><title>About</title></head><body><p>Family business since 1985, serving the Bay Area and Northern California.</p></body></html>',
  '/faq': '<html><head><title>FAQ</title></head><body><p>Do you repair on site? Yes, we come to you anywhere in the Bay Area.</p></body></html>',
};
const prevPrivate = process.env.PGHL_ALLOW_PRIVATE_FETCH;

beforeAll(async () => {
  retry.ms = 1;
  process.env.PGHL_ALLOW_PRIVATE_FETCH = '1';
  site = createServer((req, res) => {
    const body = PAGES[req.url ?? '/'];
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/html' });
    res.end(body ?? 'not found');
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', () => r()));
  siteUrl = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
  t = await startTestApp();
  t.app.services.aiFetch = fake;
  await t.setup();
  await t.api.put('/api/ai/settings', { api_key: KEY, enabled: true, bot_mode: 'off' });
});
afterAll(async () => {
  process.env.PGHL_ALLOW_PRIVATE_FETCH = prevPrivate;
  site.close();
  await t.close();
});
beforeEach(() => {
  calls.length = 0;
  botReply = () => bot('Hello from the test!');
});

describe('starting points', () => {
  it('writes the prompt in four sections in the app language, with the chosen use cases', () => {
    const p = starterPrompt({ lang: 'en', assistant_name: 'Kim', business: 'Allure Dental', industry: 'healthcare', use_cases: ['booking', 'nope'] });
    expect(p.persona).toContain('# Identity');
    expect(p.persona).toContain("You're Kim, the AI assistant for Allure Dental (Healthcare & medical)");
    expect(p.persona).toContain('# Task & Goals');
    expect(p.persona).toContain('Help book an appointment');
    expect(p.greeting).toBe("Hi! I'm Kim from Allure Dental. How can I help?");
    expect(starterPrompt({ lang: 'de' }).persona).toContain('# Identität');
    expect(starterPrompt({ lang: 'es', business: 'X' }).title).toBe('Chat con Sara');
  });

  it('picks the useful links of a website: same site, no files, no duplicates', () => {
    expect(usefulLinks(PAGES['/'], 'https://rws.example/')).toEqual(['https://rws.example/about', 'https://rws.example/faq']);
  });

  it('creates an agent from scratch and from a use case', async () => {
    const a = (await t.api.post('/api/chat-agents/starter', { method: 'scratch', lang: 'en', assistant_name: 'Sara' })).data;
    expect(a).toMatchObject({ assistant_name: 'Sara', main: false, knowledge_count: 0 });
    expect(a.persona).toContain('# Response Guidelines');
    const u = (await t.api.post('/api/chat-agents/starter', { method: 'use_case', lang: 'en', industry: 'real_estate', use_cases: ['lead_qualify'], assistant_name: 'Ava', business: 'Keystone Realty' })).data;
    expect(u).toMatchObject({ name: 'Keystone Realty', assistant_name: 'Ava', source: 'use_case' });
    expect(u.persona).toContain('(Real estate)');
    expect(u.persona).toContain('Find out what the person needs');
  });

  it('reads a website: the pages become knowledge, the AI writes facts and FAQ', async () => {
    const r = await t.api.post('/api/chat-agents/starter', { method: 'website', lang: 'en', url: siteUrl });
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ name: 'Right Weigh Scales', ai_used: true, source: 'website' });
    expect(r.data.facts).toContain('We calibrate and repair scales');
    expect(r.data.facts).toContain('- Scale repair');
    const k = (await t.api.get(`/api/chat-agents/${r.data.id}/knowledge`)).data.items;
    expect(k.map((x: any) => x.title).sort()).toEqual(['About', 'FAQ', 'FAQ', 'Right Weigh Scales | Home']);
    expect(k.find((x: any) => x.kind === 'text').preview).toContain('Do you repair on site?');
    // the pages went to the AI, the builder ran with its own purpose
    expect(JSON.stringify(calls[0].body.messages)).toContain('Family business since 1985');
    const purpose = t.app.db.get<{ purpose: string }>(`SELECT purpose FROM ai_calls ORDER BY created_at DESC LIMIT 1`)!.purpose;
    expect(purpose).toBe('agent_builder');
  });

  it('says so when the website cannot be read', async () => {
    const r = await t.api.post('/api/chat-agents/starter', { method: 'website', url: `${siteUrl}/missing` });
    expect(r.status).toBe(400);
  });
});

describe('knowledge, test chat, folders', () => {
  let a: any;
  beforeAll(async () => {
    a = (await t.api.post('/api/chat-agents', { name: 'Allure Dental Assistant', persona: 'You help Allure Dental patients.', folder: 'Dentists' })).data;
  });

  it('keeps knowledge per agent and shared knowledge for all agents', async () => {
    const own = (await t.api.post(`/api/chat-agents/${a.id}/knowledge`, { kind: 'text', title: 'Prices', content: 'A cleaning costs $89.' })).data;
    expect(own).toMatchObject({ kind: 'text', title: 'Prices', agent_id: a.id, chars: 21 });
    await t.api.post(`/api/chat-agents/${a.id}/knowledge`, { kind: 'file', source: 'hours.txt', content: 'Open Mon–Fri 8–5.' });
    await t.api.post(`/api/chat-agents/${a.id}/knowledge`, { kind: 'url', url: `${siteUrl}/about` });
    await t.api.post('/api/chat-agents/shared/knowledge', { title: 'Company', content: 'Neato Ventures builds websites.' });
    const list = (await t.api.get(`/api/chat-agents/${a.id}/knowledge`)).data;
    expect(list.items.map((x: any) => x.title).sort()).toEqual(['About', 'Prices', 'hours.txt']);
    expect(list.shared.map((x: any) => x.title)).toEqual(['Company']);
    expect((await t.api.patch(`/api/chat-agent-knowledge/${own.id}`, { content: 'A cleaning costs $99.' })).data.preview).toBe('A cleaning costs $99.');
    expect((await t.api.post(`/api/chat-agents/${a.id}/knowledge`, { kind: 'text', content: '' })).status).toBe(400);
    expect((await t.api.post('/api/chat-agents/nope/knowledge', { content: 'x' })).status).toBe(404);
    expect((await t.api.get('/api/chat-agents')).data.agents.find((x: any) => x.id === a.id)).toMatchObject({ knowledge_count: 3, folder: 'Dentists' });
  });

  it('answers in the test chat with its knowledge – nothing is stored, even while switched off', async () => {
    await t.api.patch(`/api/chat-agents/${a.id}`, { enabled: false });
    const before = t.app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM conversations')!.n;
    const r = await t.api.post(`/api/chat-agents/${a.id}/test`, { messages: [{ role: 'user', text: 'How much is a cleaning?' }] });
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ reply: 'Hello from the test!', handoff: false });
    const sys = JSON.stringify(calls[0].body.system);
    expect(sys).toContain('A cleaning costs $99.');
    expect(sys).toContain('Open Mon–Fri 8–5.');
    expect(sys).toContain('Family business since 1985');
    expect(sys).toContain('Neato Ventures builds websites.');
    expect(sys).toContain('You help Allure Dental patients.');
    expect(JSON.stringify(calls[0].body.messages)).toContain('How much is a cleaning?');
    expect(t.app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM conversations')!.n).toBe(before);
    // without shared knowledge
    await t.api.patch(`/api/chat-agents/${a.id}`, { use_shared_knowledge: false });
    calls.length = 0;
    await t.api.post(`/api/chat-agents/${a.id}/test`, { messages: [{ role: 'user', text: 'Hi' }] });
    expect(JSON.stringify(calls[0].body.system)).not.toContain('Neato Ventures builds websites.');
  });

  it('shows a hand-off in the test, and asks for a message first', async () => {
    botReply = () => bot('', { handoff: true, handoff_reason: 'wants a person', confidence: 0.2 });
    const r = await t.api.post(`/api/chat-agents/${a.id}/test`, { messages: [{ role: 'user', text: 'I want a human' }] });
    expect(r.data).toMatchObject({ handoff: true, handoff_reason: 'KI: wants a person' });
    expect((await t.api.post(`/api/chat-agents/${a.id}/test`, { messages: [] })).status).toBe(400);
    expect((await t.api.post('/api/chat-agents/main/test', { messages: [{ role: 'user', text: 'Hi' }] })).status).toBe(200);
  });

  it('switches all agents off and on', async () => {
    expect((await t.api.post('/api/chat-agents/bulk', { enabled: false })).data.changed).toBeGreaterThan(2);
    expect((await t.api.get('/api/chat-agents')).data.agents.filter((x: any) => !x.main && x.enabled)).toHaveLength(0);
    await t.api.post('/api/chat-agents/bulk', { enabled: true, ids: [a.id] });
    expect((await t.api.get('/api/chat-agents')).data.agents.filter((x: any) => !x.main && x.enabled).map((x: any) => x.id)).toEqual([a.id]);
  });

  it('takes its knowledge along in a snapshot', () => {
    const part = (t.app.services.snapshotParts as any[]).find((p) => p.key === 'chat_agents');
    const item = part.export(t.app, t.api.location).find((x: any) => x.id === a.id);
    expect(item.folder).toBe('Dentists');
    expect(item.knowledge.map((k: any) => k.title).sort()).toEqual(['About', 'Prices', 'hours.txt']);
  });

  it('deletes knowledge with the agent', async () => {
    await t.api.del(`/api/chat-agents/${a.id}`);
    expect(t.app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM chat_agent_knowledge WHERE agent_id = ?', a.id)!.n).toBe(0);
  });
});
