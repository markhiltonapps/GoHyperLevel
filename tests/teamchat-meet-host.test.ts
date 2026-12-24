import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** The host's controls in a meeting room (docs/team-chat.md#meetings): mute, ask to unmute, lobby, lock, remove, files, hands, reactions. */

let t: Awaited<ReturnType<typeof startTestApp>>;
let ch: any;
let meeting: any;
let token = '';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const waitFor = async (fn: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};
const open = (path: string) => {
  const got: any[] = [];
  const ws = new WebSocket(`${t.base.replace('http', 'ws')}${path}`);
  ws.onmessage = (ev) => typeof ev.data === 'string' && got.push(JSON.parse(ev.data));
  const closed = new Promise<void>((r) => ((ws.onclose = () => r()), (ws.onerror = () => r())));
  const has = (type: string, pred: (m: any) => boolean = () => true) => got.some((m) => m.type === type && pred(m));
  return { ws, got, closed, has, send: (o: unknown) => ws.send(JSON.stringify(o)) };
};
const host = async () => {
  const h = open((await t.api.post(`/api/team-chat/meetings/${meeting.id}/ticket`, {})).data.path);
  await waitFor(() => h.has('welcome'));
  return h;
};
const guest = async (name: string) => {
  const r = await t.api.post(`/api/public/meet/${token}/ticket`, { name });
  if (r.status !== 200) return { status: r.status, error: r.data.error };
  return open(r.data.path);
};

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  await t.api.put('/api/me/language', { lang: 'en' });
  ch = (await t.api.post('/api/team-chat/channels', { name: 'clients', kind: 'public' })).data;
  meeting = (await t.api.post(`/api/team-chat/channels/${ch.id}/meetings`, {})).data;
  token = (await t.api.post(`/api/team-chat/meetings/${meeting.id}/guests`, { on: true })).data.guest_link.split('/').pop();
});
afterAll(() => t.close());

describe('meeting host controls', () => {
  it('marks the host, gives everyone a room key, passes hands and reactions on', async () => {
    const h = await host();
    const w = h.got.find((m) => m.type === 'welcome');
    expect(w.you).toMatchObject({ name: 'Chef', host: true, hand: 0 });
    expect(w.key).toMatch(/^[\w-]{20,}$/);
    expect(w.room).toEqual({ type: 'room', locked: false, lobby: false, rec: null });
    const g: any = await guest('Dana');
    await waitFor(() => g.has('welcome'));
    expect(g.got[0].you).toMatchObject({ guest: true, host: false });
    g.send({ type: 'hand', up: true });
    await waitFor(() => h.has('state', (m) => m.id === g.got[0].you.id && m.hand > 0));
    g.send({ type: 'react', emoji: '👏' });
    g.send({ type: 'react', emoji: '<script>' });
    await waitFor(() => h.has('react'));
    expect(h.got.filter((m) => m.type === 'react')).toEqual([{ type: 'react', from: g.got[0].you.id, emoji: '👏' }]);

    // the host mutes (switches off) – and can only ask to switch back on
    h.send({ type: 'control', to: g.got[0].you.id, action: 'mute' });
    await waitFor(() => g.has('control', (m) => m.action === 'mute'));
    expect(g.got.find((m) => m.type === 'control')).toMatchObject({ action: 'mute', by: 'Chef' });
    await waitFor(() => h.has('state', (m) => m.id === g.got[0].you.id && m.mic === false));
    h.send({ type: 'control', to: g.got[0].you.id, action: 'ask-unmute' });
    await waitFor(() => g.has('control', (m) => m.action === 'ask-unmute'));
    h.send({ type: 'control', to: g.got[0].you.id, action: 'lower-hand' });
    await waitFor(() => h.has('state', (m) => m.id === g.got[0].you.id && m.hand === 0));

    // a guest is no host: its controls are ignored
    const before = h.got.length;
    g.send({ type: 'control', to: w.you.id, action: 'mute' });
    g.send({ type: 'room', locked: true });
    await new Promise((r) => setTimeout(r, 150));
    expect(h.got.slice(before).filter((m) => m.type === 'control' || m.type === 'room')).toEqual([]);
    g.ws.close();
    h.ws.close();
    await h.closed;
  });

  it('keeps guests in the waiting room until the host lets them in (or not)', async () => {
    const h = await host();
    h.send({ type: 'room', lobby: true });
    await waitFor(() => h.has('room', (m) => m.lobby));
    const g: any = await guest('Eve');
    await waitFor(() => g.has('waiting'));
    expect(g.has('welcome')).toBe(false);
    await waitFor(() => h.has('knock', (m) => m.waiting.length === 1));
    const knock = h.got.find((m) => m.type === 'knock');
    expect(knock).toMatchObject({ name: 'Eve', waiting: [{ name: 'Eve' }] });
    h.send({ type: 'admit', id: knock.waiting[0].id });
    await waitFor(() => g.has('welcome'));
    expect(g.got.find((m) => m.type === 'welcome').peers.map((p: any) => p.name)).toEqual(['Chef']);

    const no: any = await guest('Mallory');
    await waitFor(() => h.has('knock', (m) => m.waiting.some((x: any) => x.name === 'Mallory')));
    const id = h.got.filter((m) => m.type === 'knock').at(-1).waiting.find((x: any) => x.name === 'Mallory').id;
    h.send({ type: 'deny', id });
    await no.closed;
    expect(no.got.map((m: any) => m.type)).toEqual(['waiting', 'denied']);
    h.send({ type: 'room', lobby: false });
    g.ws.close();
    h.ws.close();
    await h.closed;
  });

  it('locks the room and removes people for good', async () => {
    const h = await host();
    const g: any = await guest('Trudy');
    await waitFor(() => g.has('welcome'));
    h.send({ type: 'control', to: g.got[0].you.id, action: 'remove' });
    await g.closed;
    expect(g.got.at(-1)).toMatchObject({ type: 'removed', by: 'Chef' });
    expect(await guest('trudy ')).toMatchObject({ status: 409, error: expect.stringMatching(/removed|entfernt/i) });

    h.send({ type: 'room', locked: true });
    await waitFor(() => h.has('room', (m) => m.locked));
    expect(await guest('Oscar')).toMatchObject({ status: 409, error: expect.stringMatching(/locked|gesperrt/i) });
    // the host still gets in
    expect((await t.api.post(`/api/team-chat/meetings/${meeting.id}/ticket`, {})).status).toBe(200);
    h.send({ type: 'room', locked: false });
    await waitFor(() => h.has('room', (m) => !m.locked));
    h.ws.close();
    await h.closed;
  });

  it('shares files in the room and keeps them in the conversation', async () => {
    const h = await host();
    const g: any = await guest('Peggy');
    await waitFor(() => g.has('welcome'));
    const key = g.got.find((m: any) => m.type === 'welcome').key;
    expect((await t.api.post('/api/public/meet/files', { key: 'nope', name: 'a.png', data: PNG })).status).toBe(403);
    expect((await t.api.post('/api/public/meet/files', { key, name: 'evil.html', data: 'data:text/html;base64,PGI+aGk8L2I+' })).status).toBe(400);
    const r = await t.api.post('/api/public/meet/files', { key, name: 'plan.png', data: PNG });
    expect(r.status).toBe(200);
    await waitFor(() => h.has('chat', (m) => !!m.file));
    const line = h.got.find((m) => m.type === 'chat' && m.file);
    expect(line).toMatchObject({ name: 'Peggy', file: { name: 'plan.png', mime: 'image/png', image: true } });
    const res = await fetch(`${t.base}${line.file.url}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
    // a video goes up as raw bytes – only with a key of someone in the room – and plays in parts
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(2000, 3)]);
    const raw = (k: string) => fetch(`${t.base}/api/public/meet/files?key=${k}&name=${encodeURIComponent('demo.mp4')}`, { method: 'POST', body: new Uint8Array(mp4), headers: { 'x-pghl': '1', 'content-type': 'video/mp4' } });
    expect((await raw('nope')).status).toBe(403); // a stranger: refused (and a big file of theirs is not even read)
    expect((await raw(key)).status).toBe(200);
    await waitFor(() => h.has('chat', (m) => m.file?.mime === 'video/mp4'));
    const vid = h.got.find((m) => m.type === 'chat' && m.file?.mime === 'video/mp4').file;
    const seek = await fetch(`${t.base}${vid.url}`, { headers: { range: 'bytes=4-11' } });
    expect(seek.status).toBe(206);
    expect(seek.headers.get('content-disposition')).toMatch(/^inline/);
    expect(Buffer.from(await seek.arrayBuffer()).toString('latin1')).toBe('ftypmp42');
    // in the conversation's Files, from the guest (marked as guest in the sub-account's language)
    const files = (await t.api.get(`/api/team-chat/channels/${ch.id}/files`)).data.files;
    expect(files.find((f: any) => f.name === 'plan.png')).toMatchObject({ name: 'plan.png', by: expect.stringMatching(/^Peggy \((guest|Gast)\)$/) });
    // after the meeting the room link is gone; the file stays in the conversation
    await t.api.post(`/api/team-chat/meetings/${meeting.id}/end`, {});
    await h.closed;
    expect((await fetch(`${t.base}${line.file.url}`)).status).toBe(404);
    expect((await t.api.get(`/api/team-chat/channels/${ch.id}/files`)).data.files).toHaveLength(2);
  });
});
