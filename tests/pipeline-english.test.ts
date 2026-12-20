import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { englishDefaultPipelines } from '../server/modules/pipelines.js';

/** An English install (PGHL_CONTENT_LANGUAGE=en) gets the built-in pipeline in English, and old German defaults are renamed. */

let t: Awaited<ReturnType<typeof startTestApp>>;
const before = process.env.PGHL_CONTENT_LANGUAGE;
beforeAll(async () => {
  process.env.PGHL_CONTENT_LANGUAGE = 'en';
  t = await startTestApp();
  await t.setup();
});
afterAll(async () => {
  if (before === undefined) delete process.env.PGHL_CONTENT_LANGUAGE;
  else process.env.PGHL_CONTENT_LANGUAGE = before;
  await t.close();
});

describe('default pipeline on an English install', () => {
  it('seeds a new sub-account with English stage names', async () => {
    const list = (await t.api.get('/api/pipelines')).data;
    expect(list[0].name).toBe('Sales');
    expect(list[0].stages.map((s: any) => s.name)).toEqual(['New lead', 'Contacted', 'Appointment booked', 'Proposal sent', 'Won']);
    const p = (await t.api.post('/api/pipelines', { name: 'Hiring' })).data;
    expect(p.stages.map((s: any) => s.name)).toEqual(['New', 'In progress', 'Won']);
  });

  it('renames the German built-in names of existing pipelines, keeps names people typed and stage ids', async () => {
    const p = (await t.api.post('/api/pipelines', { name: 'Vertrieb', stages: ['Neuer Lead', 'Kontaktiert', 'Rückruf', 'Gewonnen'] })).data;
    expect(englishDefaultPipelines(t.app)).toBeGreaterThanOrEqual(1);
    const after = (await t.api.get('/api/pipelines')).data.find((x: any) => x.id === p.id);
    expect(after.name).toBe('Sales');
    expect(after.stages.map((s: any) => s.name)).toEqual(['New lead', 'Contacted', 'Rückruf', 'Won']);
    expect(after.stages.map((s: any) => s.id)).toEqual(p.stages.map((s: any) => s.id));
    expect(englishDefaultPipelines(t.app)).toBe(0);
  });
});
