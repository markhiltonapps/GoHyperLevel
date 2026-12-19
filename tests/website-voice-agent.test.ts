import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** A talking bot on a website in one step (route + the AI assistant's tool ghl_website_voice_agent), no phone needed. */

const KEY = 'sk-ant-api03-testkey-abcdefghijklmnopqrstuvwxyz0123';
let t: Awaited<ReturnType<typeof startTestApp>>;
let site: any;
beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  site = (await t.api.post('/api/funnels', { name: 'Generic Dentist', template: 'blank' })).data;
});
afterAll(async () => t.close());

describe('website voice agent', () => {
  it('asks for an AI key first', async () => {
    const r = await t.api.post('/api/livechat/voice-agent', { site: site.slug }, { 'x-pghl-lang': 'en' });
    expect(r.status).toBe(409);
    expect(r.data.error).toMatch(/AI key/);
  });

  it('turns on the bot, the chat with voice mode and the chat on the site', async () => {
    await t.api.put('/api/ai/settings', { api_key: KEY, monthly_limit_usd: 7 });
    const r = await t.api.post('/api/livechat/voice-agent', {
      site: `https://example.com/p/${site.slug}`,
      bot_name: 'Sam',
      instructions: 'You are the receptionist of Generic Dentist. Never give diagnoses.',
      facts: 'Open Mon–Fri 8–5.',
      greeting: 'Hi! Tap the microphone and ask me anything.',
      voice_lang: 'en-US',
    });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.site).toMatchObject({ id: site.id, draft: false });
    const ai = (await t.api.get('/api/ai/settings')).data.settings;
    expect(ai).toMatchObject({ bot_mode: 'always', assistant_name: 'Sam', use_site_pages: true, monthly_limit_usd: 7 });
    expect(ai.persona).toContain('Never give diagnoses');
    const chat = (await t.api.get('/api/livechat')).data;
    expect(chat).toMatchObject({ enabled: true, voice: true, voice_lang: 'en-US', greeting: 'Hi! Tap the microphone and ask me anything.' });
    const f = (await t.api.get(`/api/funnels/${site.id}`)).data;
    expect(f.settings.chat_widget).toBe(true);
    const page = await (await t.api.raw(`/p/${site.slug}`)).text();
    expect(page).toContain('/widget.js');
  });

  it('says when the bot answers (typing dots) and moves voice out of the sandboxed page into a talk window', async () => {
    const page = await (await t.api.raw(`/p/${site.slug}`)).text();
    const loc = /\/chat\/([^/"']+)\/widget\.js/.exec(page)?.[1];
    expect(loc).toBeTruthy();
    const r = await t.api.post(`/api/public/chat/${loc}/messages`, { body: 'Hello' });
    expect(r.data).toMatchObject({ ok: true, bot: true });
    const frame = await (await t.api.raw(`/chat/${loc}/frame?talk=1&v=${r.data.visitor}`)).text();
    expect(frame).toContain('talk=1&v=');
    expect(frame).toContain(`"visitor":"${r.data.visitor}"`);
    expect(frame).toContain("className='m out typing'");
  });

  it('opens talking with a talk/type toggle, and leaves name and email to the bot', async () => {
    await t.api.patch('/api/location', { settings: { chat: { enabled: true, ask_email: true, voice: true } } });
    const page = await (await t.api.raw(`/p/${site.slug}`)).text();
    const loc = /\/chat\/([^/"']+)\/widget\.js/.exec(page)?.[1];
    const frame = await (await t.api.raw(`/chat/${loc}/frame`)).text();
    expect(frame).toContain('"askEmail":false');
    expect(frame).toContain('id="mode"');
    expect(frame).toContain("mType:'⌨️ Type'");
  });

  it('names the sites when there are several and none is given', async () => {
    await t.api.post('/api/funnels', { name: 'Second site', template: 'blank' });
    const r = await t.api.post('/api/livechat/voice-agent', {});
    expect(r.status).toBe(400);
    expect(r.data.error).toContain(site.slug);
  });

  it('is a tool of the AI assistant, with an English title', async () => {
    const en = (await t.api.get('/api/agent/tools', { 'x-pghl-lang': 'en' })).data as any[];
    expect(en.find((x) => x.name === 'ghl_website_voice_agent')).toMatchObject({ title: 'Set up the website voice agent', klass: 'write' });
  });
});
