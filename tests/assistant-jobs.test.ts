import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { anthropicSse, fakeModel, sse } from './agent-fakes.js';
import { retry } from '../server/services/agent-llm.js';
import { hmInTz } from '../server/core/time.js';

const AKEY = 'sk-ant-api03-assistant-jobs-abcdefghijklmnopqrstuvwxyz';
const model = fakeModel();
const mails: { to: string; subject: string; text: string }[] = [];
const say = (text: string) => ({ type: 'text' as const, text });

let t: Awaited<ReturnType<typeof startTestApp>>;
let loc = '';

beforeAll(async () => {
  retry.ms = 1;
  t = await startTestApp();
  t.app.services.agentFetch = model.fetch;
  t.app.services.emailTransports = { capture: async (_l: any, mail: any) => (mails.push({ to: mail.to, subject: mail.subject, text: mail.text }), { status: 'sent', providerId: `m${mails.length}` }) };
  await t.setup();
  loc = t.api.location;
  await t.api.put('/api/me/language', { lang: 'en' });
  await t.api.patch('/api/location', { settings: { email: { provider: 'capture', fromEmail: 'info@neato.example' } } });
  await t.api.post('/api/ai-connections', { provider: 'anthropic', api_key: AKEY, models: { text: 'claude-sonnet-5-5' } });
});
afterAll(() => t.close());
beforeEach(() => model.reset());

describe('scheduled AI jobs', () => {
  it('validates and saves a job', async () => {
    expect((await t.api.post('/api/assistant-jobs', { name: 'x', prompt: 'y', time: '25:00' })).status).toBe(400);
    expect((await t.api.post('/api/assistant-jobs', { name: '', prompt: 'y', time: '08:00' })).status).toBe(400);
    expect((await t.api.post('/api/assistant-jobs', { name: 'x', prompt: 'y', time: '08:00', deliver: 'bot' })).status).toBe(400);
    const r = await t.api.post('/api/assistant-jobs', { name: 'Weekly review', prompt: 'Sum up my week.', time: '08:00', days: ['mon', 'mon', 'xyz'] });
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ name: 'Weekly review', days: ['mon'], deliver: 'app', enabled: true, runs: [] });
    const all = (await t.api.post('/api/assistant-jobs', { name: 'Daily', prompt: 'Daily check.', time: '08:00', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] })).data;
    expect(all.days).toHaveLength(7);
    expect(t.app.db.get<any>('SELECT days FROM assistant_jobs WHERE id = ?', all.id).days).toBe('[]');
    const list = (await t.api.get('/api/assistant-jobs')).data;
    expect(list.jobs).toHaveLength(2);
    expect(list.timezone).toBeTruthy();
    expect((await t.api.del(`/api/assistant-jobs/${all.id}`)).status).toBe(200);
  });

  it('runs now: a new assistant conversation, a bell note and the run history', async () => {
    const job = (await t.api.get('/api/assistant-jobs')).data.jobs[0];
    model.reply(sse(anthropicSse([say('**3 new contacts**, 1 deal won.')])));
    const r = await t.api.post(`/api/assistant-jobs/${job.id}/run`, {});
    expect(r.status).toBe(200);
    expect(r.data.run).toMatchObject({ status: 'ok', trigger: 'manual', excerpt: '3 new contacts, 1 deal won.' });
    expect(JSON.stringify(model.calls[0].body.messages)).toContain('Sum up my week.');
    const conv = t.app.db.get<any>('SELECT * FROM agent_conversations WHERE id = ?', r.data.run.conversation_id);
    expect(conv?.title).toBe('Scheduled: Weekly review');
    const bell = (await t.api.get('/api/pm/notifications')).data;
    expect(bell.unread).toBe(1);
    expect(bell.items[0]).toMatchObject({ kind: 'ai_job', title: 'Scheduled: Weekly review', body: '3 new contacts, 1 deal won.' });
    expect(bell.items[0].link).toContain(`/app/agents/jobs?open=${r.data.run.conversation_id}`);
    expect(r.data.job.runs).toHaveLength(1);
  });

  it('runs on its days at its time, once a day, and e-mails the result when asked', async () => {
    const zone = t.app.location(loc)!.timezone || 'Europe/Berlin';
    const at = new Date();
    const today = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: zone }).format(at).toLowerCase().slice(0, 3);
    const other = today === 'mon' ? 'tue' : 'mon';
    const job = (await t.api.post('/api/assistant-jobs', { name: 'Stale leads', prompt: 'Which leads wait?', time: hmInTz(at, zone), days: [other], deliver: 'email' })).data;
    // not one of its days
    expect(await t.app.services.assistantJobs.runDue(at)).toBe(0);
    await t.api.patch(`/api/assistant-jobs/${job.id}`, { days: [today] });
    model.reply(sse(anthropicSse([say('Two leads are waiting.')])));
    expect(await t.app.services.assistantJobs.runDue(at)).toBe(1);
    expect(mails.at(-1)).toMatchObject({ to: 'chef@example.com', subject: 'Scheduled: Stale leads', text: 'Two leads are waiting.' });
    // once a day
    expect(await t.app.services.assistantJobs.runDue(at)).toBe(0);
    // switched off: no run
    await t.api.patch(`/api/assistant-jobs/${job.id}`, { enabled: false });
    t.app.db.run('UPDATE assistant_jobs SET last_run_on = NULL WHERE id = ?', job.id);
    expect(await t.app.services.assistantJobs.runDue(at)).toBe(0);
  });

  it('is private to the person who saved it', async () => {
    const job = (await t.api.get('/api/assistant-jobs')).data.jobs[0];
    await t.api.post('/api/users', { email: 'helper@example.com', name: 'Helper', password: 'geheim123', role: 'member', locations: [loc], permissions: ['contacts'] });
    t.api.clearCookie();
    expect((await t.api.post('/api/auth/login', { email: 'helper@example.com', password: 'geheim123' })).status).toBe(200);
    expect((await t.api.get('/api/assistant-jobs')).data.jobs).toHaveLength(0);
    expect((await t.api.patch(`/api/assistant-jobs/${job.id}`, { name: 'mine' })).status).toBe(404);
    expect((await t.api.post(`/api/assistant-jobs/${job.id}/run`, {})).status).toBe(404);
  });
});
