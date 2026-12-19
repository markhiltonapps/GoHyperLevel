import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { acceptWebSocket, defaultWsClient, type ServerWs } from '../server/services/voice-ws.js';

/** Realtime voice of the website chat (modules/livechat-live.ts) against a fake Gemini Live server – no real call. */

const KEY = 'sk-ant-api03-testkey-abcdefghijklmnopqrstuvwxyz0123';
const GEMINI = 'AIza-live-chat-test-key-1234567890';

interface FakeLive {
  url: string;
  setups: any[];
  inputs: any[];
  socks: ServerWs[];
  close: () => Promise<void>;
}
async function fakeLive(): Promise<FakeLive> {
  const f: FakeLive = { url: '', setups: [], inputs: [], socks: [], close: async () => undefined };
  const server: Server = createServer((_q, r) => r.end());
  server.on('upgrade', (req, socket, head) => {
    if (new URL(String(req.url), 'http://x').searchParams.get('key') !== GEMINI) return socket.destroy();
    const ws = acceptWebSocket(req, socket, head);
    if (!ws) return;
    f.socks.push(ws);
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (m.setup) {
        f.setups.push(m.setup);
        return void ws.send(new Uint8Array(Buffer.from(JSON.stringify({ setupComplete: {} }))));
      }
      f.inputs.push(m);
      if (m.realtimeInput?.audio && f.inputs.length === 1) {
        ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: 'What does a cleaning ' } } }));
        ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: 'cost?' } } }));
        ws.send(JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.from([1, 0, 2, 0]).toString('base64') } }] }, outputTranscription: { text: 'A cleaning is ' } } }));
        ws.send(JSON.stringify({ serverContent: { outputTranscription: { text: 'ninety dollars.' }, turnComplete: true } }));
      }
      if (m.realtimeInput?.audio && f.inputs.length === 2) {
        ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: 'Thanks, bye!' } } }));
        ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: 'c1', name: 'end_conversation', args: {} }] } }));
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  f.url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  f.close = () =>
    new Promise((r) => {
      for (const s of f.socks) s.close();
      server.close(() => r());
      setTimeout(r, 200);
    });
  return f;
}
async function waitFor(fn: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 15));
  }
}

let t: Awaited<ReturnType<typeof startTestApp>>;
let live: FakeLive;
const loc = () => t.api.location;
const setChat = (chat: Record<string, unknown>) => t.api.patch('/api/location', { settings: { chat: { enabled: true, ask_email: false, voice: true, ...chat } } });
const frameConfig = async () => JSON.parse(/var C=(\{.*?\}),key=/.exec(await (await t.api.raw(`/chat/${loc()}/frame`)).text())![1]);
const start = (body: Record<string, unknown> = {}) => t.api.raw(`/api/public/chat/${loc()}/live`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  live = await fakeLive();
  t.app.services.chatLiveWs = defaultWsClient;
  t.app.services.chatLiveBase = live.url;
  await t.api.put('/api/ai/settings', { api_key: KEY, enabled: true, bot_mode: 'always', assistant_name: 'Dana', persona: 'Warm and calm.', facts: 'Generic Dentist, open Mon–Fri 8–5. Cleaning: 90 dollars.' });
  await setChat({});
}, 60_000);
afterAll(async () => {
  await live.close();
  await t.close();
});

describe('realtime voice of the website chat', () => {
  it('stays classic without a Google Gemini connection', async () => {
    expect((await frameConfig()).voice.live).toBe(false);
    const r = await start();
    expect(r.status).toBe(409);
    expect((await t.api.get('/api/livechat')).data.realtime_ready).toBe(false);
  });

  it('talks through the server: audio both ways, the turn lands in the chat, the key never reaches the browser', async () => {
    const conn = await t.api.post('/api/ai-connections', { provider: 'gemini', api_key: GEMINI, capabilities: ['audio_tts'] });
    expect(conn.status, JSON.stringify(conn.data)).toBe(200);
    expect((await t.api.get('/api/livechat')).data).toMatchObject({ realtime_ready: true, voice_engine: 'realtime' });
    expect((await frameConfig()).voice.live).toBe(true);
    const r = await start({ page: 'https://example.com/p/dentist' });
    expect(r.status).toBe(200);
    const s = await r.json();
    expect(s.ticket && s.visitor).toBeTruthy();
    expect(JSON.stringify(s)).not.toContain('AIza');

    const got: any[] = [];
    const bins: Uint8Array[] = [];
    const ws = new WebSocket(`${t.base.replace('http', 'ws')}${s.path}`);
    ws.binaryType = 'arraybuffer';
    ws.onmessage = (ev) => (typeof ev.data === 'string' ? got.push(JSON.parse(ev.data)) : bins.push(new Uint8Array(ev.data as ArrayBuffer)));
    await waitFor(() => got.some((m) => m.type === 'ready'));
    const setup = live.setups.at(-1);
    expect(setup.model).toBe('models/gemini-live-1');
    expect(setup.generationConfig.responseModalities).toEqual(['AUDIO']);
    const system = setup.systemInstruction.parts[0].text;
    for (const part of ['"Dana"', 'Speak German', 'Warm and calm.', 'Cleaning: 90 dollars.', 'end_conversation']) expect(system).toContain(part);
    expect(setup.tools[0].functionDeclarations.map((f: any) => f.name)).toEqual(['end_conversation']);

    ws.send(new Uint8Array([0, 1, 0, 1]));
    await waitFor(() => got.some((m) => m.type === 'turn_complete'));
    expect(live.inputs[0].realtimeInput.audio.mimeType).toBe('audio/pcm;rate=16000');
    expect(bins[0]).toEqual(new Uint8Array([1, 0, 2, 0]));
    expect(got.filter((m) => m.type === 'transcript' && m.who === 'user').map((m) => m.text).join('')).toBe('What does a cleaning cost?');

    await waitFor(() => !!t.app.db.get(`SELECT id FROM messages m JOIN chat_visitors v ON v.contact_id = m.contact_id WHERE v.token = ? AND m.direction = 'out'`, s.visitor));
    const msgs = (await (await t.api.raw(`/api/public/chat/${loc()}/messages?visitor=${s.visitor}`)).json()).messages;
    expect(msgs.map((m: any) => [m.direction, m.body])).toEqual([
      ['in', 'What does a cleaning cost?'],
      ['out', '🤖 A cleaning is ninety dollars.'],
    ]);
    const row = t.app.db.get<{ source: string; conversation_id: string }>(`SELECT source, conversation_id FROM messages WHERE body = 'What does a cleaning cost?'`)!;
    expect(row.source).toBe('Live-Chat (Sprache)');
    expect((await t.api.get(`/api/ai/conversations/${row.conversation_id}`)).data).toMatchObject({ bot_status: 'active', bot_replies: 1 });

    // "bye" → the model ends the conversation, the socket closes
    const closed = new Promise<void>((res) => (ws.onclose = () => res()));
    ws.send(new Uint8Array([0, 1, 0, 1]));
    await waitFor(() => got.some((m) => m.type === 'end'));
    ws.send(JSON.stringify({ type: 'bye' }));
    await closed;
    expect(live.inputs.find((m) => m.toolResponse)?.toolResponse.functionResponses[0]).toMatchObject({ id: 'c1', name: 'end_conversation' });
    await waitFor(() => !!t.app.db.get(`SELECT id FROM messages WHERE body = 'Thanks, bye!'`));

    // a ticket works once
    const again = new WebSocket(`${t.base.replace('http', 'ws')}${s.path}`);
    expect(await new Promise<boolean>((res) => ((again.onerror = () => res(true)), (again.onopen = () => res(false))))).toBe(true);
  });

  it('can be switched to the classic voice, and is off while the bot is off', async () => {
    await setChat({ voice_engine: 'classic' });
    expect((await frameConfig()).voice.live).toBe(false);
    expect((await start()).status).toBe(409);
    await setChat({ voice_engine: 'realtime' });
    expect((await frameConfig()).voice.live).toBe(true);
    await t.api.put('/api/ai/settings', { bot_mode: 'off' });
    expect((await frameConfig()).voice.live).toBe(false);
    expect((await start()).status).toBe(409);
    await t.api.put('/api/ai/settings', { bot_mode: 'always' });
  });
});
