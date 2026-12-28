import type { App } from '../core/app.js';
import { ymdInTz } from '../core/time.js';
import { AI_SOURCES } from './ai-booking.js';

/**
 * "AI agent performance" (Dashboard card, GET /api/dashboard/ai-agents, MCP ghl_ai_agent_performance, docs/ai-assistant.md#ai-agent-performance):
 * what each customer-facing AI agent did in a period.
 *
 * - Chat agents (KI-Agenten → the main assistant and every chat agent): a conversation counts when the bot answered in it in the
 *   period (a message with source "KI-Assistent"); the agent is the one the conversation is tied to (chat_agent_conversations,
 *   none = the main assistant). Lead = the contact left an e-mail or phone number; booked = the AI booked an appointment for the
 *   contact after its first answer; handed over = the bot passed the chat to the team; deal = the bot created an opportunity.
 * - The phone AI (KI-Telefonagent): every AI call that started in the period. Lead = the call ended with a booking, a message, a
 *   task, an opportunity or a booking link; booked = it booked an appointment; handed over = it put the caller through.
 *
 * Only counts – no names or texts of customers leave this function.
 */

export interface AgentPerformance {
  id: string;
  /** '' for the main assistant and the phone AI: the client names them in its language. */
  name: string;
  kind: 'chat' | 'phone';
  conversations: number;
  leads: number;
  bookings: number;
  handoffs: number;
  deals: number;
}

export interface AiPerformance {
  agents: AgentPerformance[];
  totals: Omit<AgentPerformance, 'id' | 'name' | 'kind'>;
  /** Conversations and calls handled by AI per local day of the sub-account (days without any are left out). */
  perDay: { day: string; n: number }[];
}

const BOT_SOURCE = 'KI-Assistent';
const PHONE_LEAD_OUTCOMES = ['booked', 'message', 'opportunity', 'task', 'sms_link', 'transferred'];
const MAX_ROWS = 20_000;

const hasTable = (app: App, name: string) => !!app.db.get(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?`, name);

export function aiPerformance(app: App, locationId: string, since: string): AiPerformance {
  const { db } = app;
  const tz = app.location(locationId)?.timezone || 'Europe/Berlin';
  const rows = new Map<string, AgentPerformance>();
  const perDay = new Map<string, number>();
  const row = (id: string, name: string, kind: AgentPerformance['kind']) => {
    let r = rows.get(id);
    if (!r) rows.set(id, (r = { id, name, kind, conversations: 0, leads: 0, bookings: 0, handoffs: 0, deals: 0 }));
    return r;
  };
  const day = (iso: string) => {
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) return;
    const d = ymdInTz(new Date(at), tz);
    perDay.set(d, (perDay.get(d) ?? 0) + 1);
  };

  // The main assistant and the chat agents always show (also with 0), so a new agent is visible before its first chat.
  row('main', '', 'chat');
  const agents = hasTable(app, 'chat_agents') ? db.all<{ id: string; name: string }>('SELECT id, name FROM chat_agents WHERE location_id = ? ORDER BY created_at', locationId) : [];
  for (const a of agents) row(a.id, a.name, 'chat');

  if (hasTable(app, 'ai_conversations')) {
    const linked = hasTable(app, 'chat_agent_conversations');
    const marks = AI_SOURCES.map(() => '?').join(', ');
    const chats = db.all<{ first_at: string; agent: string | null; lead: number; handoff: number; deal: number; booked: number }>(
      `WITH conv AS (
         SELECT m.conversation_id AS id, MIN(m.created_at) AS first_at FROM messages m
         WHERE m.location_id = ? AND m.source = ? AND m.direction = 'out' AND m.created_at >= ? GROUP BY m.conversation_id
       )
       SELECT conv.first_at, ${linked ? 'x.agent_id' : 'NULL'} AS agent,
         COALESCE(ct.email != '' OR ct.phone != '', 0) AS lead,
         COALESCE(a.handoff_at >= ?, 0) AS handoff,
         (a.opportunity_id IS NOT NULL AND a.opportunity_id != '') AS deal,
         EXISTS (SELECT 1 FROM appointments ap WHERE ap.location_id = v.location_id AND ap.contact_id = v.contact_id
                 AND ap.source IN (${marks}) AND ap.created_at >= conv.first_at) AS booked
       FROM conv JOIN conversations v ON v.id = conv.id
       LEFT JOIN ai_conversations a ON a.conversation_id = conv.id
       ${linked ? 'LEFT JOIN chat_agent_conversations x ON x.conversation_id = conv.id' : ''}
       LEFT JOIN contacts ct ON ct.id = v.contact_id
       LIMIT ${MAX_ROWS}`,
      locationId,
      BOT_SOURCE,
      since,
      since,
      ...AI_SOURCES,
    );
    for (const c of chats) {
      // a conversation of a deleted agent falls back to the main assistant (the link row goes with the agent)
      const r = (c.agent && rows.get(c.agent)) || rows.get('main')!;
      r.conversations++;
      r.leads += Number(c.lead) ? 1 : 0;
      r.bookings += Number(c.booked) ? 1 : 0;
      r.handoffs += Number(c.handoff) ? 1 : 0;
      r.deals += Number(c.deal) ? 1 : 0;
      day(c.first_at);
    }
  }

  if (hasTable(app, 'voice_ai_sessions')) {
    const calls = db.all<{ started_at: string; outcome: string; appointment_id: string | null; task_id: string | null; opportunity_id: string | null; transfer_status: string }>(
      `SELECT started_at, outcome, appointment_id, task_id, opportunity_id, transfer_status FROM voice_ai_sessions
       WHERE location_id = ? AND started_at >= ? ORDER BY started_at LIMIT ${MAX_ROWS}`,
      locationId,
      since,
    );
    if (calls.length) {
      const r = row('phone', '', 'phone');
      for (const c of calls) {
        r.conversations++;
        const booked = !!c.appointment_id || c.outcome === 'booked';
        r.bookings += booked ? 1 : 0;
        r.handoffs += c.outcome === 'transferred' || c.transfer_status === 'answered' ? 1 : 0;
        r.deals += c.opportunity_id ? 1 : 0;
        r.leads += booked || !!c.task_id || !!c.opportunity_id || PHONE_LEAD_OUTCOMES.includes(c.outcome) ? 1 : 0;
        day(c.started_at);
      }
    }
  }

  const list = [...rows.values()];
  const sum = (k: keyof AiPerformance['totals']) => list.reduce((n, r) => n + r[k], 0);
  return {
    agents: list,
    totals: { conversations: sum('conversations'), leads: sum('leads'), bookings: sum('bookings'), handoffs: sum('handoffs'), deals: sum('deals') },
    perDay: [...perDay].sort(([a], [b]) => (a < b ? -1 : 1)).map(([d, n]) => ({ day: d, n })),
  };
}
