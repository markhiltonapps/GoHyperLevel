import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { anthropicSse, fakeModel, sse } from './agent-fakes.js';
import { retry } from '../server/services/agent-llm.js';
import { brandImageHint, brandKitText, cleanKit } from '../server/services/brand-kit.js';

const AKEY = 'sk-ant-api03-brandkit-abcdefghijklmnopqrstuvwxyz';
const model = fakeModel();
let t: Awaited<ReturnType<typeof startTestApp>>;
let loc = '';

beforeAll(async () => {
  retry.ms = 1;
  t = await startTestApp();
  t.app.services.agentFetch = model.fetch;
  await t.setup();
  loc = t.api.location;
  await t.api.post('/api/ai-connections', { provider: 'anthropic', api_key: AKEY, models: { text: 'claude-sonnet-5-5' } });
  await t.api.post('/api/users', { email: 'member@example.com', name: 'Member', password: 'geheim123', role: 'member', locations: [loc], permissions: ['contacts'] });
});
afterAll(() => t.close());
beforeEach(() => model.reset());

describe('brand kit', () => {
  it('cleans input: known fields, http(s) links only, #rrggbb colours, at most 10', () => {
    const k = cleanKit({ name: ' Neato ', logo_url: 'javascript:alert(1)', website: 'https://neato.example', colors: [{ name: 'Primary', hex: '#1A73E8' }, { hex: 'red' }, ...Array(12).fill({ hex: '#000000' })], evil: 'x' });
    expect(k.name).toBe('Neato');
    expect(k.logo_url).toBe('');
    expect(k.website).toBe('https://neato.example');
    expect(k.colors[0]).toEqual({ name: 'Primary', hex: '#1a73e8' });
    expect(k.colors.every((c) => /^#[0-9a-f]{6}$/.test(c.hex))).toBe(true);
    expect(k.colors.length).toBeLessThanOrEqual(10);
    expect((k as any).evil).toBeUndefined();
    expect(brandKitText(cleanKit({}))).toBe('');
    expect(brandImageHint(cleanKit({ image_style: 'bright natural light', colors: [{ hex: '#112233' }] }))).toBe('Brand style: bright natural light; colour palette #112233.');
  });

  it('is saved per sub-account and read by the assistant', async () => {
    expect((await t.api.get('/api/brand-kit')).data).toMatchObject({ can_edit: true, kit: { name: '', colors: [] } });
    const r = await t.api.put('/api/brand-kit', { name: 'Neato Ventures', voice: 'Friendly, plain English, no jargon.', colors: [{ name: 'Primary', hex: '#2563eb' }], heading_font: 'Montserrat', image_style: 'Bright photos' });
    expect(r.status).toBe(200);
    expect(r.data.kit).toMatchObject({ name: 'Neato Ventures', heading_font: 'Montserrat', colors: [{ name: 'Primary', hex: '#2563eb' }] });
    expect(r.data.kit.updated_at).toMatch(/^\d{4}-\d\d-\d\dT/);
    model.reply(sse(anthropicSse([{ type: 'text', text: 'Hi!' }])));
    await t.api.post('/api/agent/chat', { message: 'Write a short welcome email' });
    const system = JSON.stringify(model.calls[0].body.system);
    expect(system).toContain('Brand kit of this sub-account');
    expect(system).toContain('Friendly, plain English, no jargon.');
    expect(system).toContain('#2563eb');
  });

  it('members without settings access can read but not change it', async () => {
    t.api.clearCookie();
    expect((await t.api.post('/api/auth/login', { email: 'member@example.com', password: 'geheim123' })).status).toBe(200);
    const g = await t.api.get('/api/brand-kit');
    expect(g.data).toMatchObject({ can_edit: false, kit: { name: 'Neato Ventures' } });
    expect((await t.api.put('/api/brand-kit', { name: 'Hacked' })).status).toBe(403);
  });
});
