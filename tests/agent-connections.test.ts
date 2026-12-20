import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { anthropicSse, events, fakeModel, sse } from './agent-fakes.js';
import { retry } from '../server/services/agent-llm.js';
import { installOutboundGuard, uninstallOutboundGuard } from '../server/services/outbound-guard.js';

/**
 * "Why did my assistant say it couldn't tell that I'm connected to Facebook and Instagram?" – the in-app
 * assistant reads what is connected (ghl_connections) and looks things up in the app's own guides (ghl_app_help).
 */

const AKEY = 'sk-ant-api03-agentconnections-abcdefghijklmnopqrstuvwxyz';
const APP_SECRET = 'c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6'; // oss-check: allow (fake test secret)
const PAGE_TOKEN = 'EAAGpageC' + 'c'.repeat(40);
const model = fakeModel();
const metaFake = async (input: string, init: RequestInit = {}) => {
  const path = new URL(String(input)).pathname.replace(/^\/v\d+\.\d+\//, '');
  const json = (d: any, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  if ((init.method ?? 'GET') === 'GET' && path === '4004') return json({ name: 'Neato Ventures' });
  if ((init.method ?? 'GET') === 'GET' && path === '4994') return json({ username: 'neato.ventures' });
  if (path.endsWith('/subscribed_apps')) return json({ success: true });
  return json({ error: { message: `unknown ${path}`, code: 100 } }, 400);
};

let t: Awaited<ReturnType<typeof startTestApp>>;
const tool = (id: string, name: string, input: Record<string, unknown> = {}) => ({ type: 'tool_use' as const, id, name, input });

/** One assistant turn that calls `name`, then answers; returns the tool result the model got back. */
async function runTool(name: string, input: Record<string, unknown> = {}) {
  model.reset();
  model.reply(sse(anthropicSse([tool('c1', name, input)])));
  model.reply(sse(anthropicSse([{ type: 'text', text: 'Fertig.' }])));
  const r = await t.api.post('/api/agent/chat', { message: 'Bin ich mit Facebook und Instagram verbunden?' });
  const ev = typeof r.data === 'string' ? events(r.data) : [];
  expect(ev.find((e) => e.type === 'tool_result' && e.id === 'c1'), JSON.stringify(ev).slice(0, 800)).toMatchObject({ status: 'ok' });
  const back = JSON.stringify(model.calls[1].body.messages);
  return { back, system: JSON.stringify(model.calls[0].body.system ?? ''), tools: (model.calls[0].body.tools ?? []).map((x: any) => x.name) as string[] };
}

beforeAll(async () => {
  installOutboundGuard();
  retry.ms = 1;
  t = await startTestApp();
  t.app.services.agentFetch = model.fetch;
  t.app.services.metaFetch = metaFake;
  await t.setup();
  expect((await t.api.post('/api/ai-connections', { provider: 'anthropic', api_key: AKEY, models: { text: 'claude-sonnet-5-5' } })).status).toBe(200);
}, 120_000);
afterAll(async () => {
  await t.close();
  uninstallOutboundGuard();
});

describe('the assistant knows what is connected', () => {
  it('says nothing is connected before, and names the page and Instagram account after connecting', async () => {
    const before = await runTool('ghl_connections');
    expect(before.tools).toEqual(expect.arrayContaining(['ghl_connections', 'ghl_app_help']));
    expect(before.system).toContain('ghl_connections');
    expect(before.back).toMatch(/\\"messenger\\":\{\\"connected\\":false/);

    const s = await t.api.put('/api/settings/meta', { app_secret: APP_SECRET, page_id: '4004', ig_account_id: '4994', page_token: PAGE_TOKEN });
    expect(s.status).toBe(200);
    const after = await runTool('ghl_connections');
    expect(after.back).toMatch(/\\"messenger\\":\{\\"connected\\":true/);
    expect(after.back).toMatch(/\\"instagram\\":\{\\"connected\\":true/);
    expect(after.back).toContain('settings/channels');
    // the catalogue rows come along (Stripe, e-mail …), credentials never
    expect(after.back).toContain('\\"key\\":\\"stripe\\"');
    expect(after.back).not.toContain(PAGE_TOKEN);
    expect(after.back).not.toContain(APP_SECRET);
    expect(after.back).not.toMatch(/verify_token/);
  });

  it('looks up how-to questions in the built-in guides', async () => {
    const r = await runTool('ghl_app_help', { query: 'instagram messenger inbox' });
    expect(r.back).toMatch(/meta-channels|handbook/);
    expect(r.back).toMatch(/Instagram/);
  });
});
