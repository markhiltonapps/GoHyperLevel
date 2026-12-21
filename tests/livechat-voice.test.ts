import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { retry } from '../server/services/anthropic.js';
import { VOICE_RULE } from '../server/services/ai-context.js';
import { MAX_VOICE_BYTES, speakable } from '../server/modules/livechat.js';

/**
 * Voice mode of the website chat (docs/livechat-voice.md): spoken messages are chat messages the bot answers briefly, the
 * window waits for the answer, the sub-account's own speech provider reads it aloud or transcribes a recording – with a
 * fake Claude API and a fake OpenAI speech provider.
 */

const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(200, 2)]);
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(400, 5)]);
const KEY = 'sk-ant-api03-testkey-abcdefghijklmnopqrstuvwxyz0123';

const claude: any[] = [];
let reply = 'Wir haben montags bis freitags von 9 bis 17 Uhr geöffnet.';
const botJson = () =>
  JSON.stringify({ reply, confidence: 0.9, handoff: false, handoff_reason: '', lead: { first_name: '', last_name: '', email: '', phone: '' }, buying_intent: false, intent_summary: '' });
const aiFetch = (async (_url: string, init: any = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  claude.push(body);
  const json = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: botJson() }], stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 20 } };
  return new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } });
}) as unknown as typeof fetch;

const speech: { url: string; body: any }[] = [];
const providerFetch = async (url: string, init: any = {}) => {
  let body: any = init.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      /* text */
    }
  }
  speech.push({ url, body });
  if (url.endsWith('/audio/speech')) return new Response(new Uint8Array(MP3), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
  if (url.endsWith('/audio/transcriptions')) return new Response(JSON.stringify({ text: ' Was kostet eine Website? ' }), { status: 200, headers: { 'content-type': 'application/json' } });
  return new Response(JSON.stringify({ error: `no route ${url}` }), { status: 404, headers: { 'content-type': 'application/json' } });
};

let t: Awaited<ReturnType<typeof startTestApp>>;
const loc = () => t.api.location;
const flush = () => t.app.events.flush();
const chat = (body: Record<string, unknown>) =>
  t.api.raw(`/api/public/chat/${loc()}/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
const log = async (visitor: string, q = '') => (await (await t.api.raw(`/api/public/chat/${loc()}/messages?visitor=${visitor}${q}`)).json()).messages as any[];
const setChat = (chat: Record<string, unknown>) => t.api.patch('/api/location', { settings: { chat: { enabled: true, ask_email: false, ...chat } } });
const frameConfig = async () => {
  const page = await (await t.api.raw(`/chat/${loc()}/frame?l=en-US`)).text();
  return JSON.parse(/var C=(\{.*?\}),vis=/.exec(page)![1]);
};
const sourceOf = (visitor: string) =>
  t.app.db.get<{ source: string }>(`SELECT m.source FROM messages m JOIN chat_visitors v ON v.contact_id = m.contact_id WHERE v.token = ? AND m.direction = 'in' ORDER BY m.created_at DESC LIMIT 1`, visitor)!.source;
const upload = (buf: Buffer, q = '?language=de') => t.api.raw(`/api/public/chat/${loc()}/transcribe${q}`, { method: 'POST', headers: { 'content-type': 'audio/webm' }, body: buf });

beforeAll(async () => {
  retry.ms = 1;
  t = await startTestApp();
  t.app.services.aiFetch = aiFetch;
  t.app.services.genmediaFetch = providerFetch;
  await t.setup();
  await t.api.put('/api/ai/settings', { api_key: KEY, enabled: true, bot_mode: 'always', facts: 'Webdesign-Agentur in Leipzig.' });
  await setChat({});
}, 60_000);
afterAll(() => t.close());
beforeEach(() => {
  claude.length = 0;
  speech.length = 0;
  reply = 'Wir haben montags bis freitags von 9 bis 17 Uhr geöffnet.';
});

describe('speakable text', () => {
  it('drops links, markup and emoji before reading aloud', () => {
    expect(speakable('**Gern!** 👋 Mehr unter https://example.com/preise – bis _bald_ ✅')).toBe('Gern! Mehr unter – bis bald');
    expect(speakable('')).toBe('');
  });
});

describe('voice mode switch', () => {
  it('is off by default: no microphone, spoken flags are ignored', async () => {
    const cfg = await frameConfig();
    expect(cfg.voice).toEqual({ on: false, tts: false, stt: false, live: false });
    expect(cfg.lang).toBe('en-US'); // the page's language from widget.js
    const v = await chat({ body: 'Hallo', voice: true });
    await flush();
    expect(sourceOf(v.visitor)).toBe('Live-Chat');
    expect((await t.api.raw(`/api/public/chat/${loc()}/speech?visitor=${v.visitor}&at=x`)).status).toBe(404);
    expect((await upload(WEBM)).status).toBe(404);
  });

  it('lets the widget use the microphone and tells the frame what the server can do', async () => {
    await setChat({ voice: true, voice_lang: 'de-DE' });
    const js = await (await t.api.raw(`/chat/${loc()}/widget.js`)).text();
    expect(js).toContain("setAttribute('allow','microphone; autoplay')");
    expect(js).toContain("'&l='+encodeURIComponent(document.documentElement.lang||'')");
    const cfg = await frameConfig();
    expect(cfg.voice).toEqual({ on: true, tts: false, stt: false, live: false }); // no speech provider yet: the browser speaks
    expect(cfg.lang).toBe('de-DE'); // the setting wins over the page
    const info = (await t.api.get('/api/livechat')).data;
    expect(info).toMatchObject({ voice: true, voice_output: 'auto', voice_lang: 'de-DE', voice_providers: { tts: false, stt: false } });
    // Nonsense in the stored settings is not passed on.
    await setChat({ voice: 'yes', voice_lang: '<script>', voice_output: 'loud' });
    expect((await t.api.get('/api/livechat')).data).toMatchObject({ voice: false, voice_output: 'auto', voice_lang: '' });
  });
});

describe('spoken messages', () => {
  beforeAll(() => setChat({ voice: true }));

  it('marks a spoken message and has the bot answer briefly and speakably', async () => {
    const v = await chat({ body: 'Wann habt ihr offen?', voice: true });
    await flush();
    expect(sourceOf(v.visitor)).toBe('Live-Chat (Sprache)');
    expect(claude).toHaveLength(1);
    expect(claude[0].messages.at(-1).content).toContain(VOICE_RULE);
    const msgs = await log(v.visitor);
    expect(msgs.map((m) => [m.direction, m.body])).toEqual([
      ['in', 'Wann habt ihr offen?'],
      ['out', `🤖 ${reply}`], // the bot's answers are marked as such
    ]);
    expect(msgs.every((m) => m.id === undefined)).toBe(true); // ids stay on the server

    // Typed in the same chat: the normal chat rules, no voice rule.
    await chat({ body: 'Und am Samstag?', visitor: v.visitor });
    await flush();
    expect(claude).toHaveLength(2);
    expect(claude[1].messages.at(-1).content).not.toContain(VOICE_RULE);
  });

  it('holds a request open until the answer is there (`wait`), and gives up after the time asked for', async () => {
    const v = await chat({ body: 'Hallo', voice: true });
    await flush();
    const after = (await log(v.visitor)).at(-1).created_at;
    // Nothing new: answers empty after about a second, not at once.
    let started = Date.now();
    expect(await log(v.visitor, `&after=${encodeURIComponent(after)}&wait=1`)).toEqual([]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    // An answer arriving meanwhile ends the wait early.
    started = Date.now();
    const pending = log(v.visitor, `&after=${encodeURIComponent(after)}&wait=20`);
    setTimeout(() => void chat({ body: 'Noch was', visitor: v.visitor, voice: true }), 300);
    const got = await pending;
    expect(got[0].body).toBe('Noch was');
    expect(Date.now() - started).toBeLessThan(5000);
    await flush();
  });
});

describe('own speech provider', () => {
  let visitor = '';
  let answerAt = '';
  let prewarmed: string[] = [];

  beforeAll(async () => {
    await t.api.post('/api/ai-connections', { provider: 'openai', api_key: 'sk-test-voice-key-1234567890', capabilities: ['audio_tts', 'stt'], models: { audio_tts: 'gpt-4o-mini-tts', stt: 'gpt-4o-transcribe' } });
    await setChat({ voice: true });
    reply = 'Eine Website kostet ab 990 Euro. Details: https://example.com/preise 🙂';
    const v = await chat({ body: 'Was kostet eine Website?', voice: true });
    await flush();
    visitor = v.visitor;
    answerAt = (await log(visitor)).find((m) => m.direction === 'out').created_at;
    // The bot starts the audio of a spoken answer as soon as it writes it, so the widget does not wait for it later.
    prewarmed = speech.filter((s) => s.url.endsWith('/audio/speech')).map((s) => s.body.input);
  });

  it('says in the frame that the server speaks and transcribes', async () => {
    expect((await frameConfig()).voice).toEqual({ on: true, tts: true, stt: true, live: false });
    await setChat({ voice: true, voice_output: 'browser' });
    expect((await frameConfig()).voice).toEqual({ on: true, tts: false, stt: true, live: false });
    await setChat({ voice: true, voice_output: 'auto' });
  });

  it('reads the visitor’s own answer aloud – speakable text, once, then from the cache', async () => {
    const url = `/api/public/chat/${loc()}/speech?visitor=${visitor}&at=${encodeURIComponent(answerAt)}&lang=de`;
    const r = await t.api.raw(url);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('audio/mpeg');
    expect(Buffer.from(await r.arrayBuffer()).subarray(0, 3).toString()).toBe('ID3');
    expect(prewarmed).toEqual(['Eine Website kostet ab 990 Euro. Details:']);
    expect((await t.api.raw(url)).status).toBe(200);
    expect(speech.filter((s) => s.url.endsWith('/audio/speech'))).toHaveLength(0);
  });

  it('speaks nothing but the answers of the visitor’s own chat', async () => {
    const other = await chat({ body: 'Hallo', voice: true });
    await flush();
    const before = speech.length;
    const at = encodeURIComponent(answerAt);
    const ownQuestion = encodeURIComponent((await log(visitor)).find((m) => m.direction === 'in').created_at);
    for (const q of [`visitor=${other.visitor}&at=${at}`, `visitor=nope&at=${at}`, `visitor=${visitor}&at=${ownQuestion}`, `visitor=${visitor}&at=2020-01-01T00:00:00.000Z`, `visitor=${visitor}`]) {
      expect((await t.api.raw(`/api/public/chat/${loc()}/speech?${q}`)).status, q).toBe(404);
    }
    expect(speech).toHaveLength(before);
  });

  it('transcribes a recording for browsers without speech recognition – within limits', async () => {
    const r = await upload(WEBM);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ text: 'Was kostet eine Website?' });
    expect(speech.at(-1)!.url).toContain('/audio/transcriptions');
    expect((await upload(Buffer.alloc(0))).status).toBe(400);
    expect((await upload(Buffer.alloc(MAX_VOICE_BYTES + 10, 1))).status).toBe(413);
    await setChat({ voice: false });
    expect((await upload(WEBM)).status).toBe(404);
    await setChat({ voice: true });
  });
});

describe('website pages as knowledge', () => {
  it('gives the bot the text of the pages – and leaves it out when switched off', async () => {
    const funnel = (await t.api.post('/api/funnels', { name: 'Hauptseite' })).data;
    const page = (await t.api.get(`/api/funnels/${funnel.id}`)).data.pages[0];
    await t.api.patch(`/api/funnel-pages/${page.id}`, {
      blocks: [
        { id: 'h1', type: 'hero', heading: 'Websites für Bäckereien', subheading: 'Fertig in zwei Wochen', button_text: 'Anfragen', button_url: '#kontakt', align: 'center' },
        { id: 'x1', type: 'html', html: '<script>geheim()</script>' },
      ],
    });
    await chat({ body: 'Was macht ihr?', voice: true });
    await flush();
    const system = claude.at(-1).system.map((b: any) => b.text).join('\n');
    expect(system).toContain('## Hauptseite – ');
    expect(system).toContain('Websites für Bäckereien Fertig in zwei Wochen Anfragen');
    expect(system).not.toContain('geheim()');
    expect(system).not.toContain('#kontakt');
    expect((await t.api.get('/api/ai/settings')).data.sources.page_count).toBeGreaterThanOrEqual(1);

    await t.api.put('/api/ai/settings', { use_site_pages: false });
    await chat({ body: 'Und sonst?', voice: true });
    await flush();
    expect(claude.at(-1).system.map((b: any) => b.text).join('\n')).not.toContain('Websites für Bäckereien');
    await t.api.put('/api/ai/settings', { use_site_pages: true });
  });
});
