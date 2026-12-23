import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
let ch: any;
let meeting: any;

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
  return { ws, got, closed, send: (o: unknown) => ws.send(JSON.stringify(o)) };
};

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  await t.api.put('/api/me/language', { lang: 'en' });
  ch = (await t.api.post('/api/team-chat/channels', { name: 'sales', kind: 'public' })).data;
});
afterAll(() => t.close());

describe('team chat meetings', () => {
  it('starts a meeting in a channel and announces it as a card', async () => {
    const r = await t.api.post(`/api/team-chat/channels/${ch.id}/meetings`, {});
    expect(r.status).toBe(200);
    meeting = r.data;
    expect(meeting).toMatchObject({ title: 'Meeting', channel_id: ch.id, ended_at: null, people: [], can_manage: true, guests: false, guest_link: null });
    // a second start returns the running meeting
    expect((await t.api.post(`/api/team-chat/channels/${ch.id}/meetings`, {})).data.id).toBe(meeting.id);
    const msgs = (await t.api.get(`/api/team-chat/channels/${ch.id}/messages`)).data.messages;
    expect(msgs.at(-1).meta.meeting).toMatchObject({ id: meeting.id, title: 'Meeting', ended_at: null });
  });

  it('introduces the browsers to each other: welcome, join, signals, chat, state, leave', async () => {
    const a = open((await t.api.post(`/api/team-chat/meetings/${meeting.id}/ticket`, {})).data.path);
    await waitFor(() => a.got.some((m) => m.type === 'welcome'));
    const wa = a.got.find((m) => m.type === 'welcome');
    expect(wa).toMatchObject({ you: { name: 'Chef', guest: false }, peers: [], title: 'Meeting' });
    expect(wa.ice.length).toBeGreaterThan(0);
    // a ticket works once
    const ticket = (await t.api.post(`/api/team-chat/meetings/${meeting.id}/ticket`, {})).data.path;
    const b = open(ticket);
    await waitFor(() => b.got.some((m) => m.type === 'welcome'));
    const wb = b.got.find((m) => m.type === 'welcome');
    expect(wb.peers.map((p: any) => p.id)).toEqual([wa.you.id]);
    await waitFor(() => a.got.some((m) => m.type === 'join'));
    const reused = open(ticket);
    await reused.closed;
    expect(reused.got).toHaveLength(0);

    b.send({ type: 'signal', to: wa.you.id, data: { kind: 'offer', sdp: { type: 'offer', sdp: 'x' } } });
    await waitFor(() => a.got.some((m) => m.type === 'signal'));
    expect(a.got.find((m) => m.type === 'signal')).toMatchObject({ from: wb.you.id, data: { kind: 'offer' } });
    a.send({ type: 'chat', text: '  hello  ' });
    await waitFor(() => b.got.some((m) => m.type === 'chat'));
    expect(b.got.find((m) => m.type === 'chat')).toMatchObject({ name: 'Chef', text: 'hello' });
    b.send({ type: 'state', mic: false, cam: true, screen: false });
    await waitFor(() => a.got.some((m) => m.type === 'state'));
    expect(a.got.find((m) => m.type === 'state')).toMatchObject({ id: wb.you.id, mic: false });
    expect((await t.api.get(`/api/team-chat/meetings/${meeting.id}`)).data.people).toHaveLength(2);
    b.ws.close();
    await waitFor(() => a.got.some((m) => m.type === 'leave'));
    a.ws.close();
    await a.closed;
  });

  it('lets guests in only with a link that is switched on', async () => {
    const off = (await t.api.post(`/api/team-chat/meetings/${meeting.id}/guests`, { on: true })).data;
    expect(off.guest_link).toMatch(/\/app\/join\/[\w-]{20,}$/);
    const token = off.guest_link.split('/').pop();
    const info = (await t.api.get(`/api/public/meet/${token}`)).data;
    expect(info).toMatchObject({ title: 'Meeting', host: 'Chef', ended: false });
    expect((await t.api.post(`/api/public/meet/${token}/ticket`, { name: '' })).status).toBe(400);
    const g = open((await t.api.post(`/api/public/meet/${token}/ticket`, { name: 'Dana Customer', company: ' Northwind  Dental ' })).data.path);
    await waitFor(() => g.got.some((m) => m.type === 'welcome'));
    expect(g.got[0].you).toMatchObject({ name: 'Dana Customer', guest: true, company: 'Northwind Dental', logo: null });
    // a team member's profile picture reaches the guest through the meeting, only while the member is in it
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    expect((await t.api.post('/api/me/avatar', { data: PNG })).status).toBe(200);
    // and so do their company name and logo (for the name bar)
    expect((await t.api.put('/api/me/profile', { company: 'Acme Studios' })).status).toBe(200);
    expect((await t.api.post('/api/me/company-logo', { data: PNG })).status).toBe(200);
    const host = open((await t.api.post(`/api/team-chat/meetings/${meeting.id}/ticket`, {})).data.path);
    await waitFor(() => g.got.some((m) => m.type === 'join'));
    const pic = g.got.find((m) => m.type === 'join').peer.avatar;
    expect(pic).toMatch(new RegExp(`^/api/public/meet/avatar/${meeting.id}/[\\w-]+\\?v=`));
    const joined = g.got.find((m) => m.type === 'join').peer;
    expect(joined.company).toBe('Acme Studios');
    expect(joined.logo).toMatch(new RegExp(`^/api/public/meet/logo/${meeting.id}/[\\w-]+\\?v=`));
    expect((await fetch(t.base + joined.logo)).status).toBe(200);
    expect(g.got[0].you.avatar).toBeNull();
    expect((await fetch(t.base + pic)).status).toBe(200);
    host.ws.close();
    await host.closed;
    await waitFor(() => g.got.some((m) => m.type === 'leave'));
    expect((await fetch(t.base + pic)).status).toBe(404);
    expect((await fetch(t.base + joined.logo)).status).toBe(404);
    await t.api.del('/api/me/avatar');
    await t.api.del('/api/me/company-logo');
    await t.api.put('/api/me/profile', { company: '' });
    // switching the link off closes guests and the link stops working
    await t.api.post(`/api/team-chat/meetings/${meeting.id}/guests`, { on: false });
    await g.closed;
    expect((await t.api.get(`/api/public/meet/${token}`)).status).toBe(404);
    // switched on again: a new link
    const again = (await t.api.post(`/api/team-chat/meetings/${meeting.id}/guests`, { on: true })).data;
    expect(again.guest_link).not.toBe(off.guest_link);
  });

  it('ends for everyone and the card shows it', async () => {
    const a = open((await t.api.post(`/api/team-chat/meetings/${meeting.id}/ticket`, {})).data.path);
    await waitFor(() => a.got.some((m) => m.type === 'welcome'));
    const r = await t.api.post(`/api/team-chat/meetings/${meeting.id}/end`, {});
    expect(r.data.ended_at).toBeTruthy();
    await a.closed;
    expect(a.got.at(-1)).toMatchObject({ type: 'ended' });
    expect((await t.api.post(`/api/team-chat/meetings/${meeting.id}/ticket`, {})).status).toBe(409);
    const msgs = (await t.api.get(`/api/team-chat/channels/${ch.id}/messages`)).data.messages;
    const card = msgs.find((m: any) => m.meta?.meeting?.id === meeting.id).meta.meeting;
    expect(card.ended_at).toBeTruthy();
    expect(card.duration_sec).toBeGreaterThanOrEqual(0);
    // a new start opens a new meeting
    expect((await t.api.post(`/api/team-chat/channels/${ch.id}/meetings`, {})).data.id).not.toBe(meeting.id);
  });

  it('is reachable only for people who can read the conversation', async () => {
    const priv = (await t.api.post('/api/team-chat/channels', { name: 'board', kind: 'private' })).data;
    const m = (await t.api.post(`/api/team-chat/channels/${priv.id}/meetings`, {})).data;
    await t.api.post('/api/users', { email: 'helper@example.com', name: 'Helper', password: 'geheim123', role: 'member', locations: [t.api.location], permissions: ['teamchat'] });
    t.api.clearCookie();
    expect((await t.api.post('/api/auth/login', { email: 'helper@example.com', password: 'geheim123' })).status).toBe(200);
    expect((await t.api.get(`/api/team-chat/meetings/${m.id}`)).status).toBe(404);
    expect((await t.api.post(`/api/team-chat/meetings/${m.id}/ticket`, {})).status).toBe(404);
    expect((await t.api.post(`/api/team-chat/channels/${priv.id}/meetings`, {})).status).toBe(404);
  });
});
