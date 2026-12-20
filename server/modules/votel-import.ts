import type { Module } from '../core/app.js';
import { HttpError, bad, notFound, str } from '../core/http.js';
import { id } from '../core/util.js';
import { VOTEL_PARTS, VotelClient, VotelError, importFromVotel, probeVotel, votelHost, type VotelPart, type VotelProgress } from '../services/votel-import.js';

interface Job {
  id: string;
  locationId: string;
  status: 'running' | 'done' | 'failed';
  progress: VotelProgress;
  error?: string;
  startedAt: string;
}

/** Import jobs live in memory only: the Votel key is never written to disk. */
const jobs = new Map<string, Job>();

/** Tests swap the HTTP layer here. */
export const votelTest: { fetch?: ConstructorParameters<typeof VotelClient>[2]; pauseMs?: number } = {};

const clientOf = (body: any) => {
  const key = str(body?.api_key, 'API key', { required: true, max: 400 });
  let host: string;
  try {
    host = votelHost(body?.host);
  } catch (e) {
    throw bad((e as Error).message);
  }
  return new VotelClient(host, key, votelTest.fetch, votelTest.pauseMs);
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
  ],
  register(app) {
    const { router } = app;

    router.post('/api/import/votel/probe', 'location', async (ctx) => {
      if (ctx.viaApiKey) throw new HttpError(403, 'Nur in der Oberfläche');
      const client = clientOf(ctx.body);
      try {
        return await probeVotel(client);
      } catch (e) {
        throw asHttp(e);
      }
    });

    router.post('/api/import/votel', 'location', async (ctx) => {
      if (ctx.viaApiKey) throw new HttpError(403, 'Nur in der Oberfläche');
      const client = clientOf(ctx.body);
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
      importFromVotel(app, ctx.locationId, client, { parts, agentIds }, job.progress)
        .then(() => (job.status = 'done'))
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
