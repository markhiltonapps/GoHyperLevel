import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { startTestApp } from './helpers.js';
import { joinTranscript, notesText, parseSummary } from '../server/modules/teamchat-meet-rec.js';

/** Meeting recordings (docs/team-chat.md#recording): a host records; pieces go up while it runs; transcript and AI notes afterwards. */

let t: Awaited<ReturnType<typeof startTestApp>>;
let ch: any;
let meeting: any;
let token = '';

const waitFor = async (fn: () => boolean | Promise<boolean>, ms = 5000) => {
  const end = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 25));
  }
};
const sockets: WebSocket[] = [];
const open = (path: string) => {
  const got: any[] = [];
  const ws = new WebSocket(`${t.base.replace('http', 'ws')}${path}`);
  sockets.push(ws);
  ws.onmessage = (ev) => typeof ev.data === 'string' && got.push(JSON.parse(ev.data));
  const has = (type: string, pred: (m: any) => boolean = () => true) => got.some((m) => m.type === type && pred(m));
  return { ws, got, has };
};

// WebM starts with the EBML mark; the rest of these test pieces is filler
const WEBM = (n: number) => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(n, 7)]);
const piece = (path: string, body: Buffer) => t.api.raw(path, { method: 'POST', body: new Uint8Array(body), headers: { 'x-pghl': '1', 'x-pghl-lang': 'en', cookie: t.api.cookie, 'x-location-id': t.api.location, 'content-type': 'application/octet-stream' } });

const stt: string[] = [];
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
// OpenAI answers /audio/transcriptions; Gemini answers generateContent with the text in a candidate (an empty one = silence)
const geminiSaw: string[] = [];
const fakeStt = (async (url: string, init: any = {}) => {
  if (String(url).endsWith('/audio/transcriptions')) return json({ text: stt.shift() ?? 'Hello.' });
  if (String(url).includes('generativelanguage.googleapis.com') && String(url).includes(':generateContent')) {
    const part = JSON.parse(init.body).contents[0].parts.find((x: any) => x.inline_data);
    geminiSaw.push(part.inline_data.mime_type);
    const text = stt.shift() ?? '';
    return json({ candidates: [{ content: { parts: text ? [{ text }] : [] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
  }
  return json({ error: 'no route' }, 404);
}) as unknown as typeof fetch;
const prompts: string[] = [];
const NOTES = { summary: 'The team planned the spring launch and agreed on the budget.', decisions: ['Launch on March 3'], action_items: [{ owner: 'Dana', task: 'Send the press release by Friday' }], topics: ['launch', 'budget'], sections: [] as { title: string; items: string[] }[] };
let reply: unknown = NOTES;
const fakeClaude = (async (_u: string, init: any = {}) => {
  prompts.push(JSON.parse(init.body).messages[0].content);
  return json({ id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: JSON.stringify(reply) }], stop_reason: 'end_turn', usage: { input_tokens: 500, output_tokens: 120 } });
}) as unknown as typeof fetch;

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  await t.api.put('/api/me/language', { lang: 'en' });
  t.app.services.aiFetch = fakeClaude;
  t.app.services.genmediaFetch = fakeStt;
  await t.api.put('/api/ai/settings', { api_key: 'sk-ant-api03-testkey-abcdefghijklmnopqrstuvwxyz0123', enabled: true });
  expect((await t.api.post('/api/ai-connections', { provider: 'openai', api_key: 'sk-test-stt-key-1234567890', capabilities: ['stt'], models: { stt: 'gpt-4o-transcribe' } })).status).toBeLessThan(300);
  ch = (await t.api.post('/api/team-chat/channels', { name: 'launch', kind: 'public' })).data;
  meeting = (await t.api.post(`/api/team-chat/channels/${ch.id}/meetings`, {})).data;
  token = (await t.api.post(`/api/team-chat/meetings/${meeting.id}/guests`, { on: true })).data.guest_link.split('/').pop();
}, 60_000);
afterAll(async () => {
  for (const ws of sockets) ws.close();
  await t.close();
});

describe('meeting recording helpers', () => {
  it('reads the AI notes, joins the transcript with time marks, writes the chat message', () => {
    expect(parseSummary('```json\n' + JSON.stringify(NOTES) + '\n```')).toEqual(NOTES);
    expect(parseSummary('{"summary": ""}')).toBeNull();
    // a meeting type's own sections; empty ones are left out
    const typed = parseSummary(JSON.stringify({ ...NOTES, sections: [{ title: 'Strengths', items: ['Clear answers'] }, { title: 'Concerns', items: [] }] }));
    expect(typed?.sections).toEqual([{ title: 'Strengths', items: ['Clear answers'] }]);
    expect(notesText('en', 'Interview', 60, 'ready', typed)).toContain('Strengths:\n• Clear answers');
    expect(parseSummary('not json')).toBeNull();
    expect(joinTranscript([{ start: 0, text: ' Hi all. ' }, { start: 600, text: '' }, { start: 3725, text: 'Bye.' }])).toBe('[0:00] Hi all.\n\n[1:02:05] Bye.');
    const done = notesText('en', 'Launch', 754, 'ready', NOTES);
    expect(done).toContain('📝 Meeting notes: Launch (12:34)');
    expect(done).toContain('• Dana: Send the press release by Friday');
    expect(notesText('es', 'Launch', 0, 'recording', null)).toBe('🔴 Grabación: Launch');
    expect(notesText('en', 'Launch', 60, 'failed', null, 'quota')).toContain('could not be written: quota');
  });
});

describe('recording a meeting', () => {
  it('refuses to record before the host is in the room', async () => {
    const r = await t.api.post(`/api/team-chat/meetings/${meeting.id}/recording`, {}, { 'x-pghl-lang': 'en' });
    expect(r.status).toBe(409);
    expect(r.data.error).toBe('Join the meeting first.');
  });

  it('records: everyone is told, pieces in order, transcript and notes in the chat, then delete', async () => {
    const h = open((await t.api.post(`/api/team-chat/meetings/${meeting.id}/ticket`, {})).data.path);
    await waitFor(() => h.has('welcome'));
    const g = open((await t.api.post(`/api/public/meet/${token}/ticket`, { name: 'Dana' })).data.path);
    await waitFor(() => g.has('welcome'));

    const start = await t.api.post(`/api/team-chat/meetings/${meeting.id}/recording`, { kind: 'sales' });
    expect(start.status).toBe(200);
    const id = start.data.id as string;
    expect(start.data.max_sec).toBe(3 * 3600);
    // everyone in the room sees it, and the join page says so
    await waitFor(() => g.has('room', (m) => m.rec?.by === 'Chef'));
    expect((await t.api.get(`/api/public/meet/${token}`)).data.recording).toBe(true);
    expect((await t.api.get(`/api/team-chat/meetings/${meeting.id}`)).data.recording).toBe(true);
    expect((await t.api.post(`/api/team-chat/meetings/${meeting.id}/recording`, {})).status).toBe(409);
    // the message in the conversation (in the sub-account's content language: German in this test install)
    const msgs = () => t.api.get(`/api/team-chat/channels/${ch.id}/messages`).then((r) => r.data.messages as any[]);
    const msg = async () => (await msgs()).find((m) => m.meta?.recording?.id === id);
    expect((await msg())?.body).toMatch(/^🔴 Aufnahme: /);

    // pieces: in order, the right kind of bytes, only from the person recording
    expect((await piece(`/api/team-chat/recordings/${id}/video?seq=0`, Buffer.from('<html>no video'))).status).toBe(400);
    expect((await piece(`/api/team-chat/recordings/${id}/video?seq=0`, WEBM(5000))).status).toBe(200);
    expect((await piece(`/api/team-chat/recordings/${id}/video?seq=0`, WEBM(5000))).status).toBe(200); // sent twice: ignored
    const gap = await piece(`/api/team-chat/recordings/${id}/video?seq=5`, WEBM(10));
    expect(gap.status).toBe(409);
    expect((await piece(`/api/team-chat/recordings/${id}/video?seq=1`, Buffer.alloc(3000, 1))).status).toBe(200);
    stt.push('We plan the spring launch.', 'Dana sends the press release.');
    expect((await piece(`/api/team-chat/recordings/${id}/audio?part=0&start=0`, WEBM(800))).status).toBe(200);
    expect((await piece(`/api/team-chat/recordings/${id}/audio?part=1&start=600`, WEBM(800))).status).toBe(200);
    expect((await piece(`/api/team-chat/recordings/${id}/audio?part=2&start=1200`, Buffer.from('MZ not audio'))).status).toBe(400);
    // without a login no pieces
    const anon = await t.api.raw(`/api/team-chat/recordings/${id}/video?seq=2`, { method: 'POST', body: new Uint8Array(WEBM(10)), headers: { 'x-pghl': '1', 'x-location-id': t.api.location } });
    expect(anon.status).toBe(401);

    // finish: the sign goes away for everyone, then transcript and notes
    const fin = await t.api.post(`/api/team-chat/recordings/${id}/finish`, {});
    expect(fin.status).toBe(200);
    await waitFor(() => g.has('room', (m) => m.rec === null));
    await waitFor(async () => (await t.api.get(`/api/team-chat/recordings/${id}`)).data.status === 'ready');
    const rec = (await t.api.get(`/api/team-chat/recordings/${id}`)).data;
    expect(rec.transcript).toBe('[0:00] We plan the spring launch.\n\n[10:00] Dana sends the press release.');
    expect(rec.summary).toEqual(NOTES);
    expect(rec.video).toMatchObject({ mime: 'video/webm', bytes: 5004 + 3000 });
    expect(rec.can_delete).toBe(true);
    expect(prompts.at(-1)).toContain('[10:00] Dana sends the press release.');
    expect(prompts.at(-1)).toContain('in German');
    // the meeting type picked at the start decides what the summary looks at
    expect(rec.kind).toBe('sales');
    expect(prompts.at(-1)).toContain('a sales call');
    expect(prompts.at(-1)).toContain('"Einwände und Bedenken"');

    // the Meetings tab: past meetings with their recordings, searchable (transcript too) and by type
    const list = (qs = '') => t.api.get(`/api/team-chat/meetings${qs}`).then((r) => r.data.meetings as any[]);
    const mine = (await list()).find((x) => x.id === meeting.id);
    expect(mine).toMatchObject({ title: meeting.title, channel: { id: ch.id } });
    expect(mine.recordings).toEqual([expect.objectContaining({ id, status: 'ready', kind: 'sales', video: true, transcript: true, summary: NOTES.summary })]);
    expect((await list('?q=press%20release')).map((x) => x.id)).toContain(meeting.id);
    expect(await list('?q=zebra-nothing')).toEqual([]);
    expect((await list('?kind=sales')).map((x) => x.id)).toContain(meeting.id);
    expect(await list('?kind=interview')).toEqual([]);

    // the summary again for another meeting type – the transcript stays, nothing is transcribed again
    expect((await t.api.post(`/api/team-chat/recordings/${id}/summary`, { kind: 'party' })).status).toBe(400);
    reply = { ...NOTES, sections: [{ title: 'Stärken', items: ['Clear answers'] }] };
    const sttBefore = stt.length;
    const again = await t.api.post(`/api/team-chat/recordings/${id}/summary`, { kind: 'interview' });
    expect(again.status).toBe(200);
    await waitFor(async () => (await t.api.get(`/api/team-chat/recordings/${id}`)).data.kind === 'interview');
    const re = (await t.api.get(`/api/team-chat/recordings/${id}`)).data;
    expect(re).toMatchObject({ status: 'ready', kind: 'interview', transcript: rec.transcript });
    expect(re.summary.sections).toEqual([{ title: 'Stärken', items: ['Clear answers'] }]);
    expect(prompts.at(-1)).toContain('a job interview');
    expect(stt.length).toBe(sttBefore);
    expect((await msg()).body).toContain('Stärken:\n• Clear answers');
    reply = NOTES;
    const m = await msg();
    expect(m.body).toContain('📝 Besprechungsnotizen: ');
    expect(m.body).toContain('Aufgaben:\n• Dana: Send the press release by Friday');
    expect(m.meta.recording).toMatchObject({ id, status: 'ready', video: true });

    // the video plays (also in parts, for seeking) and is never run as a page
    const full = await t.api.raw(`/api/team-chat/recordings/${id}/video?locationId=${t.api.location}`, { headers: { cookie: t.api.cookie } });
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('video/webm');
    expect(full.headers.get('x-content-type-options')).toBe('nosniff');
    expect(full.headers.get('content-security-policy')).toContain('sandbox');
    expect((await full.arrayBuffer()).byteLength).toBe(8004);
    const part = await t.api.raw(`/api/team-chat/recordings/${id}/video?locationId=${t.api.location}`, { headers: { cookie: t.api.cookie, range: 'bytes=0-3' } });
    expect(part.status).toBe(206);
    expect(Buffer.from(await part.arrayBuffer())).toEqual(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    const txt = await t.api.raw(`/api/team-chat/recordings/${id}/transcript.txt?locationId=${t.api.location}`, { headers: { cookie: t.api.cookie } });
    expect(await txt.text()).toContain('[10:00] Dana sends the press release.');
    // over: no more pieces
    expect((await piece(`/api/team-chat/recordings/${id}/video?seq=2`, WEBM(10))).status).toBe(409);

    // a rewrite the AI cannot answer readably: the old notes stay and the reason is shown, not "AI not set up"
    reply = 'not json at all';
    const promptsBefore = prompts.length;
    expect((await t.api.post(`/api/team-chat/recordings/${id}/summary`, { kind: 'sales' })).status).toBe(200);
    await waitFor(async () => !!(await t.api.get(`/api/team-chat/recordings/${id}`)).data.error);
    const failed = (await t.api.get(`/api/team-chat/recordings/${id}`, { 'x-pghl-lang': 'en' })).data;
    expect(failed).toMatchObject({ status: 'ready', kind: 'interview', transcript: rec.transcript });
    expect(failed.error).toBe('The summary could not be written: The AI did not return a readable summary.');
    expect(failed.summary.sections).toEqual([{ title: 'Stärken', items: ['Clear answers'] }]);
    expect(prompts.length - promptsBefore).toBe(2); // asked twice before giving up
    reply = NOTES;

    // after the meeting: whoever recorded is sent to the recording; the others see that one exists
    expect((await t.api.get(`/api/team-chat/meetings/${meeting.id}/recordings`)).data.recordings).toEqual([{ id, status: 'ready', mine: true }]);

    // delete: files, notes message and row go
    const dir = join(t.app.config.dataDir, 'meet-recordings', id);
    expect(readdirSync(dir).sort()).toEqual(['audio-000.webm', 'audio-001.webm', 'video']);
    expect((await t.api.del(`/api/team-chat/recordings/${id}`)).status).toBe(200);
    expect(existsSync(dir)).toBe(false);
    expect((await t.api.get(`/api/team-chat/recordings/${id}`)).status).toBe(404);
    expect((await msgs()).find((x) => x.id === m.id)?.body ?? '').toBe('');
    h.ws.close();
    g.ws.close();
  });

  it('records a meeting in a direct message (no sub-account on the conversation)', async () => {
    const u = await t.api.post('/api/users', { email: 'maria@example.com', name: 'Maria Muster', password: 'geheim-12345', role: 'member', locations: [t.api.location], permissions: ['teamchat'] });
    expect(u.status).toBe(200);
    const dm = (await t.api.post('/api/team-chat/dms', { user_ids: [u.data.id] })).data;
    const dmMeeting = (await t.api.post(`/api/team-chat/channels/${dm.id}/meetings`, {})).data;
    const h = open((await t.api.post(`/api/team-chat/meetings/${dmMeeting.id}/ticket`, {})).data.path);
    await waitFor(() => h.has('welcome'));
    const id = (await t.api.post(`/api/team-chat/meetings/${dmMeeting.id}/recording`, {})).data.id;
    expect((await piece(`/api/team-chat/recordings/${id}/video?seq=0`, WEBM(100))).status).toBe(200);
    stt.push('Quick check-in.');
    expect((await piece(`/api/team-chat/recordings/${id}/audio?part=0&start=0`, WEBM(100))).status).toBe(200);
    expect((await t.api.post(`/api/team-chat/recordings/${id}/finish`, {})).status).toBe(200);
    await waitFor(async () => (await t.api.get(`/api/team-chat/recordings/${id}`)).data.status === 'ready');
    expect((await t.api.get(`/api/team-chat/recordings/${id}`)).data.transcript).toBe('[0:00] Quick check-in.');
    // someone outside the conversation sees nothing
    await t.api.post('/api/users', { email: 'otto@example.com', name: 'Otto Anders', password: 'geheim-12345', role: 'member', locations: [t.api.location], permissions: ['teamchat'] });
    const login = await t.api.raw('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-pghl': '1' }, body: JSON.stringify({ email: 'otto@example.com', password: 'geheim-12345' }) });
    const otto = String(login.headers.get('set-cookie')).split(';')[0];
    const seen = await t.api.raw(`/api/team-chat/recordings/${id}`, { headers: { cookie: otto, 'x-pghl': '1', 'x-location-id': t.api.location } });
    expect([403, 404]).toContain(seen.status);
    const del = await t.api.raw(`/api/team-chat/recordings/${id}`, { method: 'DELETE', headers: { cookie: otto, 'x-pghl': '1', 'x-location-id': t.api.location } });
    expect([403, 404]).toContain(del.status);
    h.ws.close();
  });

  it('lets the assistant search recordings and read one – only those the asker may read', async () => {
    const m3 = (await t.api.post(`/api/team-chat/channels/${ch.id}/meetings`, { title: 'Acme pricing call' })).data;
    const h = open((await t.api.post(`/api/team-chat/meetings/${m3.id}/ticket`, {})).data.path);
    await waitFor(() => h.has('welcome'));
    const id = (await t.api.post(`/api/team-chat/meetings/${m3.id}/recording`, { kind: 'sales' })).data.id;
    expect((await piece(`/api/team-chat/recordings/${id}/video?seq=0`, WEBM(100))).status).toBe(200);
    stt.push('Welcome everyone. Acme asked about pricing for twenty more seats and a discount.');
    expect((await piece(`/api/team-chat/recordings/${id}/audio?part=0&start=0`, WEBM(100))).status).toBe(200);
    expect((await t.api.post(`/api/team-chat/recordings/${id}/finish`, {})).status).toBe(200);
    await waitFor(async () => (await t.api.get(`/api/team-chat/recordings/${id}`)).data.status === 'ready');
    h.ws.close();

    const search = (qs: string, headers?: Record<string, string>) => t.api.get(`/api/team-chat/recording-search?${qs}`, headers).then((r) => r.data);
    const found = await search('q=discount%20pricing');
    expect(found.total).toBe(1);
    expect(found.recordings[0]).toMatchObject({ id, title: m3.title, kind: 'sales', matched: ['discount', 'pricing'], link: `/app/team-chat/recording/${id}`, summary: { summary: NOTES.summary } });
    expect(found.recordings[0].passages).toEqual(['[0:00] Welcome everyone. Acme asked about pricing for twenty more seats and a discount.']);
    // filters: type and dates
    expect((await search('q=pricing&kind=interview')).total).toBe(0);
    expect((await search(`q=pricing&from=${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}`)).total).toBe(0);
    expect((await search(`q=pricing&to=${new Date().toISOString().slice(0, 10)}`)).total).toBe(1);
    // without words: the newest recordings with their notes – the direct message one too, for its members
    const all = await search('limit=1');
    expect(all.recordings[0].id).toBe(id);
    expect(all.more).toBe(true);
    expect((await search('q=check-in')).recordings.map((r: any) => r.title)).toHaveLength(1);
    // someone outside the direct message does not find it
    const login = await t.api.raw('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-pghl': '1' }, body: JSON.stringify({ email: 'otto@example.com', password: 'geheim-12345' }) });
    const otto = { cookie: String(login.headers.get('set-cookie')).split(';')[0] };
    expect((await search('q=check-in', otto)).total).toBe(0);
    expect((await search('q=pricing', otto)).total).toBe(1);

    // the same as tools (MCP, as the assistant uses them): a key sees public channels only
    const key = (await t.api.post('/api/api-keys', { name: 'Claude' })).data.key;
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const r = await fetch(`${t.base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { location_id: t.api.location, ...args } } }) });
      return (await r.json()).result;
    };
    const s1 = await rpc('ghl_meeting_search', { q: 'seats', kind: 'sales' });
    expect(s1.isError, s1.content[0].text).toBe(false);
    expect(s1.structuredContent.recordings.map((r: any) => r.id)).toEqual([id]);
    expect((await rpc('ghl_meeting_search', { q: 'check-in' })).structuredContent.total).toBe(0);
    const one = await rpc('ghl_meeting_get', { id });
    expect(one.structuredContent).toMatchObject({ id, title: m3.title, kind: 'sales', transcript: '[0:00] Welcome everyone. Acme asked about pricing for twenty more seats and a discount.', transcript_more: false, summary: { decisions: NOTES.decisions } });
    const later = await rpc('ghl_meeting_get', { id, transcript_offset: 15 });
    expect(later.structuredContent.transcript).toBe('everyone. Acme asked about pricing for twenty more seats and a discount.');
  });

  it('stops the recording when the person recording leaves, and refuses to start on a full disk', async () => {
    const h = open((await t.api.post(`/api/team-chat/meetings/${meeting.id}/ticket`, {})).data.path);
    await waitFor(() => h.has('welcome'));
    const id = (await t.api.post(`/api/team-chat/meetings/${meeting.id}/recording`, {})).data.id;
    h.ws.close();
    await waitFor(async () => (await t.api.get(`/api/team-chat/recordings/${id}`)).data.status !== 'recording');
    expect((await t.api.get(`/api/team-chat/meetings/${meeting.id}`)).data.recording).toBe(false);
    // pieces still on their way are taken, then it is finished (no sound: the page says why)
    expect((await piece(`/api/team-chat/recordings/${id}/video?seq=0`, WEBM(100))).status).toBe(200);
    await t.api.post(`/api/team-chat/recordings/${id}/finish`, {});
    await waitFor(async () => (await t.api.get(`/api/team-chat/recordings/${id}`)).data.status === 'failed');
    expect((await t.api.get(`/api/team-chat/recordings/${id}`, { 'x-pghl-lang': 'en' })).data.error).toBe('No sound was recorded');

    const h2 = open((await t.api.post(`/api/team-chat/meetings/${meeting.id}/ticket`, {})).data.path);
    await waitFor(() => h2.has('welcome'));
    process.env.PGHL_MEET_REC_MIN_FREE_MB = String(1024 * 1024 * 1024);
    try {
      const r = await t.api.post(`/api/team-chat/meetings/${meeting.id}/recording`, {}, { 'x-pghl-lang': 'en' });
      expect(r.status).toBe(507);
      expect(r.data.error).toContain('Not enough storage space');
    } finally {
      delete process.env.PGHL_MEET_REC_MIN_FREE_MB;
    }
    h2.ws.close();
  });
  it('writes the transcript with a Google Gemini connection and leaves out a part Gemini could not read', async () => {
    // only Gemini can transcribe now
    const conns = (await t.api.get('/api/ai-connections')).data;
    for (const c of conns.connections ?? conns.items ?? conns) if (c.provider === 'openai' && !c.implicit) expect((await t.api.del(`/api/ai-connections/${c.id}`)).status).toBeLessThan(300);
    expect((await t.api.post('/api/ai-connections', { provider: 'gemini', api_key: 'AIzaSyTestKey-abcdefghijklmnopqrstuvw' })).status).toBeLessThan(300);
    const m2 = (await t.api.post(`/api/team-chat/channels/${ch.id}/meetings`, {})).data;
    const h = open((await t.api.post(`/api/team-chat/meetings/${m2.id}/ticket`, {})).data.path);
    await waitFor(() => h.has('welcome'));
    const id = (await t.api.post(`/api/team-chat/meetings/${m2.id}/recording`, {})).data.id;
    expect((await piece(`/api/team-chat/recordings/${id}/video?seq=0`, WEBM(100))).status).toBe(200);
    expect((await piece(`/api/team-chat/recordings/${id}/audio?part=0&start=0`, WEBM(100))).status).toBe(200);
    expect((await piece(`/api/team-chat/recordings/${id}/audio?part=1&start=600`, WEBM(100))).status).toBe(200);
    geminiSaw.length = 0;
    stt.length = 0;
    stt.push('', 'We agreed to ship on Monday.');
    expect((await t.api.post(`/api/team-chat/recordings/${id}/finish`, {})).status).toBe(200);
    await waitFor(async () => (await t.api.get(`/api/team-chat/recordings/${id}`)).data.status !== 'processing' && (await t.api.get(`/api/team-chat/recordings/${id}`)).data.status !== 'uploading');
    const rec = (await t.api.get(`/api/team-chat/recordings/${id}`)).data;
    expect(rec.status).toBe('ready');
    expect(rec.transcript).toBe('[10:00] We agreed to ship on Monday.');
    // the browser's WebM sound goes to Gemini as it is (Gemini reads audio/webm)
    expect(geminiSaw).toEqual(['audio/webm', 'audio/webm']);
    h.ws.close();
  });
});
