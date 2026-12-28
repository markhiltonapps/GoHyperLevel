import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { id } from '../server/core/util.js';

/** AI agent performance: the Dashboard card, GET /api/dashboard/ai-agents and its MCP tool (docs/ai-assistant.md#ai-agent-performance). */

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
});
afterAll(async () => {
  await t.close();
});

const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString();

describe('AI agent performance', () => {
  it('shows the main assistant with zeros when nothing happened yet', async () => {
    const r = (await t.api.get('/api/dashboard/ai-agents')).data;
    expect(r.agents).toEqual([{ id: 'main', name: '', kind: 'chat', conversations: 0, leads: 0, bookings: 0, handoffs: 0, deals: 0 }]);
    expect(r.perDay).toEqual([]);
  });

  it('counts conversations, leads, bookings and hand-overs per chat agent and for the phone AI', async () => {
    const db = t.app.db;
    const agent = (await t.api.post('/api/chat-agents', { name: 'Sales chat' })).data;
    const loc = agent.location_id;
    const cal = (await t.api.post('/api/calendars', { name: 'Intro call' })).data;

    /** A conversation the bot answered `daysAgo`, optionally tied to an agent, with or without an e-mail on the contact. */
    const chat = async (o: { first: string; email?: string; agentId?: string; daysAgo: number; handoff?: boolean; booked?: boolean; deal?: boolean }) => {
      const c = (await t.api.post('/api/contacts', { first_name: o.first, ...(o.email ? { email: o.email } : {}) })).data;
      const conv = id();
      const at = ago(o.daysAgo);
      db.insert('conversations', { id: conv, location_id: loc, contact_id: c.id, unread: 0, starred: 0, last_message: '', last_message_at: at, created_at: at });
      db.insert('messages', { id: id(), location_id: loc, conversation_id: conv, contact_id: c.id, channel: 'chat', direction: 'in', body: 'Hi', status: 'received', source: 'Live-Chat', created_at: at });
      db.insert('messages', { id: id(), location_id: loc, conversation_id: conv, contact_id: c.id, channel: 'chat', direction: 'out', body: '🤖 Hello!', status: 'sent', source: 'KI-Assistent', created_at: at });
      db.run('INSERT INTO ai_conversations (conversation_id, location_id, handoff_at, opportunity_id, updated_at) VALUES (?, ?, ?, ?, ?)', conv, loc, o.handoff ? at : null, o.deal ? 'opp1' : null, at);
      if (o.agentId) db.run('INSERT INTO chat_agent_conversations (conversation_id, location_id, agent_id, updated_at) VALUES (?, ?, ?, ?)', conv, loc, o.agentId, at);
      if (o.booked)
        db.insert('appointments', { id: id(), location_id: loc, calendar_id: cal.id, contact_id: c.id, title: 'Intro', start_at: ago(-2), end_at: ago(-2), status: 'confirmed', source: 'KI-Assistent', manage_token: id(), created_at: at });
    };
    await chat({ first: 'Robin', email: 'robin@example.com', agentId: agent.id, daysAgo: 1, booked: true, deal: true });
    await chat({ first: 'Kim', agentId: agent.id, daysAgo: 2, handoff: true });
    await chat({ first: 'Alex', email: 'alex@example.com', daysAgo: 3 });
    await chat({ first: 'Old', email: 'old@example.com', agentId: agent.id, daysAgo: 60, booked: true });

    // two phone AI calls: one booked, one put through to the team
    const call = (outcome: string, extra: Record<string, unknown>) => {
      const callId = id();
      db.insert('calls', { id: callId, location_id: loc, direction: 'in', status: 'completed', started_at: ago(1), updated_at: ago(1) });
      db.insert('voice_ai_sessions', { id: id(), location_id: loc, call_id: callId, call_sid: id(), outcome, started_at: ago(1), last_at: ago(1), ...extra });
    };
    call('booked', { appointment_id: 'appt1' });
    call('transferred', { transfer_status: 'answered' });

    const r = (await t.api.get('/api/dashboard/ai-agents?days=30')).data;
    const by = (k: string) => r.agents.find((a: any) => a.id === k);
    expect(by(agent.id)).toMatchObject({ name: 'Sales chat', kind: 'chat', conversations: 2, leads: 1, bookings: 1, handoffs: 1, deals: 1 });
    expect(by('main')).toMatchObject({ name: '', kind: 'chat', conversations: 1, leads: 1, bookings: 0, handoffs: 0 });
    expect(by('phone')).toMatchObject({ kind: 'phone', conversations: 2, leads: 2, bookings: 1, handoffs: 1 });
    expect(r.totals).toEqual({ conversations: 5, leads: 4, bookings: 2, handoffs: 2, deals: 1 });
    expect(r.perDay.reduce((n: number, d: any) => n + d.n, 0)).toBe(5);

    // the 60-day-old chat counts in a longer period; the dashboard carries the same numbers
    expect((await t.api.get('/api/dashboard/ai-agents?days=90')).data.totals.conversations).toBe(6);
    expect((await t.api.get('/api/dashboard?days=30')).data.ai.totals).toEqual(r.totals);
  });
});
