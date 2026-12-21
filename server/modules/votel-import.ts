import type { Module } from '../core/app.js';
import { HttpError, bad, notFound, str } from '../core/http.js';
import { id, now } from '../core/util.js';
import { openSecret, sealSecret } from '../core/secrets.js';
import { VOTEL_PARTS, VotelClient, VotelError, importFromVotel, listVotelAgents, probeVotel, votelHost, type VotelPart, type VotelProgress } from '../services/votel-import.js';

interface Job {
  id: string;
  locationId: string;
  status: 'running' | 'done' | 'failed';
  progress: VotelProgress;
  error?: string;
  startedAt: string;
}

/** Import jobs live in memory only. The key is kept only when the person saves the connection – sealed, like other credentials. */
const jobs = new Map<string, Job>();

/** Tests swap the HTTP layer here. */
export const votelTest: { fetch?: ConstructorParameters<typeof VotelClient>[2]; pauseMs?: number } = {};

const hostOf = (raw: unknown) => {
  try {
    return votelHost(raw);
  } catch (e) {
    throw bad((e as Error).message);
  }
};

const asHttp = (e: unknown) => (e instanceof VotelError ? new HttpError(e.status === 401 || e.status === 403 ? 400 : 502, e.message) : new HttpError(502, (e as Error).message));

export const votelImportModule: Module = {
  name: 'votel-import',
  migrations: [
    [
      '001-map',
      `CREATE TABLE votel_import_map (
        location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, ext_id TEXT NOT NULL, local_id TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY (location_id, kind, ext_id)
      );`,
    ],
    [
      '002-connection',
      `CREATE TABLE votel_connections (
        location_id TEXT PRIMARY KEY REFERENCES locations(id) ON DELETE CASCADE,
        host TEXT NOT NULL, key_sealed TEXT NOT NULL, key_hint TEXT NOT NULL DEFAULT '',
        last_parts TEXT NOT NULL DEFAULT '[]', last_agent_ids TEXT NOT NULL DEFAULT '[]', last_import_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );`,
    ],
  ],
  register(app) {
    const { router, db } = app;
    type Conn = { location_id: string; host: string; key_sealed: string; key_hint: string; last_parts: string; last_agent_ids: string; last_import_at: string | null };
    const conn = (locId: string) => db.get<Conn>('SELECT * FROM votel_connections WHERE location_id = ?', locId);
    const parse = (v: string, fb: any) => {
      try {
        return JSON.parse(v);
      } catch {
        return fb;
      }
    };
    /** The saved connection as the browser sees it – never the key itself. */
    const connOut = (locId: string) => {
      const c = conn(locId);
      if (!c) return { connected: false };
      return { connected: true, host: c.host, key_hint: c.key_hint, last_parts: parse(c.last_parts, []), last_agent_ids: parse(c.last_agent_ids, []), last_import_at: c.last_import_at };
    };
    /** A key in the request wins; without one the saved connection is used. */
    const clientOf = (locId: string, body: any) => {
      const key = str(body?.api_key, 'API key', { max: 400 });
      if (key) return new VotelClient(hostOf(body?.host), key, votelTest.fetch, votelTest.pauseMs);
      const c = conn(locId);
      if (!c) throw bad('Bitte den geheimen API-Schlüssel eintragen');
      return new VotelClient(c.host, openSecret(app, c.key_sealed), votelTest.fetch, votelTest.pauseMs);
    };

    /**
     * The local agent for a Votel agent that sits on a copied website (modules/site-copy.ts): the one imported before, or – with
     * the sub-account's saved connection – that single agent imported now. Read-only towards Votel. undefined: no connection,
     * or the agent is not in the account (any more).
     */
    const agentLists = new Map<string, { at: number; list: any[] }>();
    app.services.votelSiteAgent = async (locId: string, extId: string): Promise<string | undefined> => {
      const mapped = () => db.get<{ local_id: string }>("SELECT local_id FROM votel_import_map WHERE location_id = ? AND kind = 'chat_agent' AND ext_id = ?", locId, extId)?.local_id;
      const known = mapped();
      if (known) return known;
      const c = conn(locId);
      if (!c) return undefined;
      const client = new VotelClient(c.host, openSecret(app, c.key_sealed), votelTest.fetch, votelTest.pauseMs);
      let cached = agentLists.get(locId);
      if (!cached || Date.now() - cached.at > 10 * 60_000) {
        cached = { at: Date.now(), list: await listVotelAgents(client) };
        agentLists.set(locId, cached);
      }
      if (!cached.list.some((a) => String(a?.agent_id ?? a?.id) === extId)) return undefined;
      await importFromVotel(app, locId, client, { parts: ['agent'], agentIds: [extId], agentList: cached.list, forSite: true });
      return mapped();
    };

    router.get('/api/import/votel/connection', 'location', (ctx) => connOut(ctx.locationId));
    // Saves address and key after checking them against Votel (read-only); answers with what the key can see.
    router.put('/api/import/votel/connection', 'location', async (ctx) => {
      if (ctx.viaApiKey) throw new HttpError(403, 'Nur in der Oberfläche');
      const key = str(ctx.body?.api_key, 'API key', { required: true, max: 400 });
      const host = hostOf(ctx.body?.host);
      let probe;
      try {
        probe = await probeVotel(new VotelClient(host, key, votelTest.fetch, votelTest.pauseMs));
      } catch (e) {
        throw asHttp(e);
      }
      const row = { host, key_sealed: sealSecret(app, key), key_hint: `…${key.slice(-4)}`, updated_at: now() };
      if (conn(ctx.locationId)) db.run('UPDATE votel_connections SET host = ?, key_sealed = ?, key_hint = ?, updated_at = ? WHERE location_id = ?', row.host, row.key_sealed, row.key_hint, row.updated_at, ctx.locationId);
      else db.insert('votel_connections', { location_id: ctx.locationId, created_at: now(), ...row });
      return { ...connOut(ctx.locationId), probe };
    });
    router.delete('/api/import/votel/connection', 'location', (ctx) => {
      if (ctx.viaApiKey) throw new HttpError(403, 'Nur in der Oberfläche');
      db.run('DELETE FROM votel_connections WHERE location_id = ?', ctx.locationId);
      return connOut(ctx.locationId);
    });

    router.post('/api/import/votel/probe', 'location', async (ctx) => {
      if (ctx.viaApiKey) throw new HttpError(403, 'Nur in der Oberfläche');
      const client = clientOf(ctx.locationId, ctx.body);
      try {
        return await probeVotel(client);
      } catch (e) {
        throw asHttp(e);
      }
    });

    router.post('/api/import/votel', 'location', async (ctx) => {
      if (ctx.viaApiKey) throw new HttpError(403, 'Nur in der Oberfläche');
      const client = clientOf(ctx.locationId, ctx.body);
      // update: run again with what the last import took (saved connection) – new records are added, known ones refreshed
      const last = ctx.body?.update ? conn(ctx.locationId) : undefined;
      if (ctx.body?.update && !last?.last_import_at) throw bad('Noch kein Import mit gespeicherter Verbindung');
      if (last) {
        ctx.body.parts = parse(last.last_parts, []);
        const ids = parse(last.last_agent_ids, []);
        ctx.body.agent_ids = ids;
      }
      const asked: string[] = Array.isArray(ctx.body?.parts) && ctx.body.parts.length ? ctx.body.parts : VOTEL_PARTS.filter((p) => p !== 'agent');
      const parts = asked.filter((p) => (VOTEL_PARTS as readonly string[]).includes(p)) as VotelPart[];
      const agentId = str(ctx.body?.agent_id, 'Agent', { max: 100 });
      // agent_ids: the Votel agents to bring over as website AI agents – a list, or 'all' (every agent but the builder's previews)
      const rawIds = ctx.body?.agent_ids;
      const agentIds: string[] | 'all' =
        rawIds === 'all' ? 'all' : [...new Set([...(Array.isArray(rawIds) ? rawIds : []), ...(agentId ? [agentId] : [])].map((x) => String(x ?? '').trim()).filter((x) => /^[\w.:-]{1,100}$/.test(x)))].slice(0, 1000);
      if (!parts.length) throw bad('Bitte mindestens einen Teil wählen');
      if (parts.includes('agent') && agentIds !== 'all' && !agentIds.length) throw bad('Bitte einen KI-Agenten wählen');
      if ([...jobs.values()].some((j) => j.locationId === ctx.locationId && j.status === 'running')) throw bad('Es läuft schon ein Import');
      const job: Job = { id: id(), locationId: ctx.locationId, status: 'running', progress: { part: 'start', done: 0, log: [], counts: {} }, startedAt: new Date().toISOString() };
      jobs.set(job.id, job);
      const locId = ctx.locationId;
      importFromVotel(app, locId, client, { parts, agentIds }, job.progress)
        .then(() => {
          job.status = 'done';
          // remembered for "Update from Votel" when the connection is saved
          if (conn(locId)) db.run('UPDATE votel_connections SET last_parts = ?, last_agent_ids = ?, last_import_at = ? WHERE location_id = ?', JSON.stringify(parts), JSON.stringify(agentIds), now(), locId);
        })
        .catch((e) => {
          job.status = 'failed';
          job.error = (e as Error).message;
        });
      return { id: job.id };
    });

    router.get('/api/import/votel/jobs/:id', 'location', (ctx) => {
      const job = jobs.get(ctx.params.id);
      if (!job || job.locationId !== ctx.locationId) throw notFound();
      return job;
    });
  },
};
