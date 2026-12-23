import type { Module } from '../core/app.js';
import { bad, notFound, str, type Ctx } from '../core/http.js';
import { textToHtml } from '../core/template.js';
import { hmInTz, ymdInTz } from '../core/time.js';
import { id as newId, now } from '../core/util.js';
import { deliverEmail } from '../services/messaging.js';
import { plainText } from './assistant-bots.js';
import { userFromRow } from './agent.js';

/**
 * Scheduled AI jobs (KI-Assistenten → Geplante Aufgaben, docs/ai-agent.md#scheduled-jobs): an instruction the assistant runs
 * on chosen days at a time, as the person who saved it – with their login and rights. Each run is a new conversation in the
 * assistant ("Geplant: <name>"), so the whole answer can be read and continued there. Runs are automatic: the assistant reads
 * and reports, and anything that would change data waits for an OK (KI-Assistenten → Freigaben), as with the morning brief.
 *
 * The result goes to the bell (and a push), by e-mail to the person's login address, or through a bot they paired
 * (assistant-bots.ts). Every job belongs to one person; nobody else sees or runs it.
 *
 *   GET    /api/assistant-jobs           location – my jobs and their last runs
 *   POST   /api/assistant-jobs           location – { name, prompt, time, days, deliver, bot_id, agent_id, enabled }
 *   PATCH  /api/assistant-jobs/:id       location – the same fields
 *   DELETE /api/assistant-jobs/:id       location
 *   POST   /api/assistant-jobs/:id/run   location – run now
 */

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const DELIVER = ['app', 'email', 'bot'] as const;
const MAX_JOBS = 25;
const RUNS_KEPT = 20;

type Job = {
  id: string;
  location_id: string;
  user_id: string;
  name: string;
  prompt: string;
  time: string;
  days: string[];
  deliver: (typeof DELIVER)[number];
  bot_id: string | null;
  agent_id: string | null;
  enabled: boolean;
  last_run_on: string | null;
  created_at: string;
};

const TITLE: Record<string, string> = { de: 'Geplant: {name}', en: 'Scheduled: {name}', es: 'Programado: {name}' };
const NO_BOT: Record<string, string> = {
  de: 'Der Bot ist aus oder nicht mit dir verbunden – das Ergebnis steht nur in der Glocke.',
  en: 'The bot is off or not connected to you – the result is only in the bell.',
  es: 'El bot está apagado o no está conectado contigo – el resultado solo está en la campana.',
};

export const assistantJobsModule: Module = {
  name: 'assistant-jobs',
  migrations: [
    [
      '001-init',
      `
      CREATE TABLE assistant_jobs (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL, prompt TEXT NOT NULL, time TEXT NOT NULL, days TEXT NOT NULL DEFAULT '[]',
        deliver TEXT NOT NULL DEFAULT 'app', bot_id TEXT, agent_id TEXT, enabled INTEGER NOT NULL DEFAULT 1,
        last_run_on TEXT, created_at TEXT NOT NULL
      );
      CREATE INDEX assistant_jobs_user ON assistant_jobs(location_id, user_id);
      CREATE TABLE assistant_job_runs (
        id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES assistant_jobs(id) ON DELETE CASCADE,
        at TEXT NOT NULL, status TEXT NOT NULL, conversation_id TEXT, excerpt TEXT NOT NULL DEFAULT '', error TEXT,
        trigger TEXT NOT NULL DEFAULT 'schedule'
      );
      CREATE INDEX assistant_job_runs_job ON assistant_job_runs(job_id, at);
      `,
    ],
  ],
  register(app) {
    const { db, router } = app;
    const toJob = (r: any): Job => ({ ...r, days: JSON.parse(r.days || '[]'), enabled: !!r.enabled });
    const tz = (locId: string) => app.location(locId)?.timezone || 'Europe/Berlin';
    const weekday = (at: Date, zone: string) => new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: zone }).format(at).toLowerCase().slice(0, 3);
    const langOf = (userId: string) => {
      const l = db.get<{ lang: string | null }>('SELECT lang FROM users WHERE id = ?', userId)?.lang;
      return l === 'de' || l === 'es' ? l : 'en';
    };
    const userOk = (userId: string, locId: string) => {
      const u = db.get('SELECT * FROM users WHERE id = ?', userId);
      if (!u) return null;
      const user = userFromRow(u);
      return user.role === 'admin' || user.locations.includes(locId) ? user : null;
    };
    const running = new Set<string>();

    /** One run: a fresh assistant conversation as the owner, then the result to the chosen place. */
    const runJob = async (j: Job, trigger: 'schedule' | 'manual') => {
      if (running.has(j.id)) throw bad('Diese Aufgabe läuft gerade schon.');
      const user = userOk(j.user_id, j.location_id);
      if (!user) return null;
      running.add(j.id);
      const lang = langOf(user.id);
      const title = TITLE[lang].replace('{name}', j.name);
      const run = { id: newId(), job_id: j.id, at: now(), status: 'ok', conversation_id: null as string | null, excerpt: '', error: null as string | null, trigger };
      try {
        const r = await app.services.agent.run({ user, locationId: j.location_id, agentId: j.agent_id, conversationId: null, text: j.prompt, source: 'schedule', automatic: true, title });
        run.conversation_id = r.conversation_id ?? null;
        const text = String(r.text || (r.status === 'error' ? r.error || '' : '')).trim();
        if (r.status === 'error') (run.status = 'error'), (run.error = String(r.error || '').slice(0, 300));
        run.excerpt = plainText(text).slice(0, 400);
        const link = `/app/agents/jobs?open=${encodeURIComponent(run.conversation_id ?? '')}`;
        // the bell (pm_notifications is the app's notification list) and a push to the person's devices
        db.insert('pm_notifications', { id: newId(), location_id: j.location_id, user_id: user.id, kind: 'ai_job', task_id: null, project_id: null, title: title.slice(0, 200), body: run.excerpt.slice(0, 400), link, ref: `job:${run.id}`, read_at: null, created_at: now() });
        void Promise.resolve(app.services.pushNotify?.({ locationId: j.location_id, userIds: [user.id], kind: 'tasks', title, body: run.excerpt.slice(0, 140), url: link, tag: `job-${j.id}` })).catch(() => undefined);
        if (j.deliver === 'email' && user.email) {
          const loc = app.location(j.location_id);
          const body = plainText(text) || '…';
          if (loc) await deliverEmail(loc as any, { to: user.email, subject: title.slice(0, 200), text: body, html: textToHtml(body) });
        } else if (j.deliver === 'bot' && j.bot_id) {
          const ok = await app.services.assistantBots?.sendTo?.(j.bot_id, user.id, title, text || '…');
          if (!ok) run.error = NO_BOT[lang];
        }
      } catch (e) {
        run.status = 'error';
        run.error = String((e as Error).message).slice(0, 300);
      } finally {
        running.delete(j.id);
      }
      db.insert('assistant_job_runs', run);
      db.run(`DELETE FROM assistant_job_runs WHERE job_id = ? AND id NOT IN (SELECT id FROM assistant_job_runs WHERE job_id = ? ORDER BY at DESC LIMIT ${RUNS_KEPT})`, j.id, j.id);
      return run;
    };

    /** Due jobs: on one of their days, from their time up to an hour late (a restart or a slow tick), once per day. */
    const runDue = async (at: Date = new Date()) => {
      let n = 0;
      for (const j of db.all<any>('SELECT * FROM assistant_jobs WHERE enabled = 1').map(toJob)) {
        const zone = tz(j.location_id);
        if (!TIME.test(j.time)) continue;
        const [h, m] = j.time.split(':').map(Number);
        const [ch, cm] = hmInTz(at, zone).split(':').map(Number);
        const late = ch * 60 + cm - (h * 60 + m);
        if (late < 0 || late > 60) continue;
        if (!(j.days.length ? j.days : [...DAYS]).includes(weekday(at, zone))) continue;
        const today = ymdInTz(at, zone);
        if (j.last_run_on === today) continue;
        db.run('UPDATE assistant_jobs SET last_run_on = ? WHERE id = ?', today, j.id);
        await runJob(j, 'schedule').catch((e) => console.error('[assistant-jobs]', (e as Error).message));
        n++;
      }
      return n;
    };
    let lastTick = 0;
    app.onTick(async () => {
      if (Date.now() - lastTick < 55_000) return;
      lastTick = Date.now();
      await runDue();
    });
    app.services.assistantJobs = { runDue };

    // --- web API -------------------------------------------------------------------------------------------------------
    const mine = (ctx: Ctx) => {
      const r = db.get<any>('SELECT * FROM assistant_jobs WHERE id = ? AND location_id = ? AND user_id = ?', ctx.params.id, ctx.locationId, ctx.user?.id ?? '');
      if (!r) throw notFound('Aufgabe nicht gefunden.');
      return toJob(r);
    };
    const clean = (ctx: Ctx, body: any, base?: Job): Omit<Job, 'id' | 'location_id' | 'user_id' | 'last_run_on' | 'created_at'> => {
      const b = body ?? {};
      const name = b.name !== undefined ? str(b.name, 'Name', { max: 80 }) : (base?.name ?? '');
      const prompt = b.prompt !== undefined ? str(b.prompt, 'Auftrag', { max: 4000 }) : (base?.prompt ?? '');
      if (!name) throw bad('Bitte gib der Aufgabe einen Namen.');
      if (!prompt) throw bad('Bitte schreib, was der Assistent tun soll.');
      const time = b.time !== undefined ? String(b.time).trim() : (base?.time ?? '');
      if (!TIME.test(time)) throw bad('Uhrzeit bitte als HH:MM (z. B. 07:30)');
      const days = b.days !== undefined ? (Array.isArray(b.days) ? [...new Set(b.days.map(String).filter((d: string) => (DAYS as readonly string[]).includes(d)))] as string[] : []) : (base?.days ?? []);
      const deliver = b.deliver !== undefined ? b.deliver : (base?.deliver ?? 'app');
      if (!(DELIVER as readonly string[]).includes(deliver)) throw bad('Ungültiger Wert für deliver');
      let botId = b.bot_id !== undefined ? (b.bot_id ? String(b.bot_id) : null) : (base?.bot_id ?? null);
      if (deliver === 'bot') {
        if (!botId || !db.get('SELECT 1 FROM assistant_bots WHERE id = ? AND location_id = ?', botId, ctx.locationId)) throw bad('Bitte wähle einen Bot.');
      } else botId = null;
      let agentId = b.agent_id !== undefined ? (b.agent_id ? String(b.agent_id) : null) : (base?.agent_id ?? null);
      if (agentId) {
        const list = (app.services.agentDefs?.listFor(ctx.user, ctx.locationId) ?? []) as { id: string }[];
        if (!list.some((a) => a.id === agentId)) throw bad('Diesen Agenten gibt es hier nicht');
      } else agentId = null;
      const enabled = b.enabled !== undefined ? !!b.enabled : (base?.enabled ?? true);
      return { name, prompt, time, days: days.length === 7 ? [] : days, deliver, bot_id: botId, agent_id: agentId, enabled };
    };
    const out = (j: Job) => ({
      id: j.id,
      name: j.name,
      prompt: j.prompt,
      time: j.time,
      days: j.days.length ? j.days : [...DAYS],
      deliver: j.deliver,
      bot_id: j.bot_id,
      agent_id: j.agent_id,
      enabled: j.enabled,
      running: running.has(j.id),
      created_at: j.created_at,
      runs: db.all<any>('SELECT id, at, status, conversation_id, excerpt, error, trigger FROM assistant_job_runs WHERE job_id = ? ORDER BY at DESC LIMIT 5', j.id),
    });
    const row = (v: ReturnType<typeof clean>) => ({ ...v, days: JSON.stringify(v.days), enabled: v.enabled ? 1 : 0 });

    router.get('/api/assistant-jobs', 'location', (ctx) => ({
      jobs: db.all<any>('SELECT * FROM assistant_jobs WHERE location_id = ? AND user_id = ? ORDER BY time, name', ctx.locationId, ctx.user?.id ?? '').map(toJob).map(out),
      timezone: tz(ctx.locationId),
      bots: db.all<{ id: string; name: string; channel: string }>('SELECT id, name, channel FROM assistant_bots WHERE location_id = ? ORDER BY name', ctx.locationId),
    }));

    router.post('/api/assistant-jobs', 'location', (ctx) => {
      if (!ctx.user) throw bad('Nur mit Login.');
      if ((db.get<{ n: number }>('SELECT COUNT(*) AS n FROM assistant_jobs WHERE location_id = ? AND user_id = ?', ctx.locationId, ctx.user.id)?.n ?? 0) >= MAX_JOBS) throw bad('Höchstens 25 geplante Aufgaben.');
      const v = clean(ctx, ctx.body);
      const j = { id: newId(), location_id: ctx.locationId, user_id: ctx.user.id, ...row(v), last_run_on: null, created_at: now() };
      db.insert('assistant_jobs', j);
      return out(toJob(j));
    });

    router.patch('/api/assistant-jobs/:id', 'location', (ctx) => {
      const j = mine(ctx);
      const v = clean(ctx, ctx.body, j);
      const r = row(v);
      // a new time today may run again today
      db.run('UPDATE assistant_jobs SET name = ?, prompt = ?, time = ?, days = ?, deliver = ?, bot_id = ?, agent_id = ?, enabled = ?, last_run_on = CASE WHEN ? <> time THEN NULL ELSE last_run_on END WHERE id = ?', r.name, r.prompt, r.time, r.days, r.deliver, r.bot_id, r.agent_id, r.enabled, r.time, j.id);
      return out(toJob(db.get<any>('SELECT * FROM assistant_jobs WHERE id = ?', j.id)));
    });

    router.delete('/api/assistant-jobs/:id', 'location', (ctx) => {
      const j = mine(ctx);
      db.run('DELETE FROM assistant_jobs WHERE id = ?', j.id);
      return { ok: true };
    });

    router.post('/api/assistant-jobs/:id/run', 'location', async (ctx) => {
      const j = mine(ctx);
      const run = await runJob(j, 'manual');
      if (!run) throw bad('Nur mit Login.');
      return { run, job: out(toJob(db.get<any>('SELECT * FROM assistant_jobs WHERE id = ?', j.id))) };
    });
  },
};
