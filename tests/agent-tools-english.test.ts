import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { TOOL_TITLES_EN } from '../server/i18n/tool-titles-en.js';
import { uiItems } from '../server/modules/agent.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
});
afterAll(async () => t.close());

const EN = { 'x-pghl-lang': 'en' };

describe('AI assistant tools in English', () => {
  it('has an English label for every tool title and group', async () => {
    const de = (await t.api.get('/api/agent/tools')).data as { title: string; group: string }[];
    const gpt = (await t.api.get('/api/agent/gpt-actions/tools')).data as { title: string; group: string }[];
    const missing = [...de, ...gpt].flatMap((x) => [x.title, x.group]).filter((s) => !(s in TOOL_TITLES_EN));
    expect([...new Set(missing)]).toEqual([]);
  });

  it('lists the tools in English when the browser asks for English', async () => {
    const de = (await t.api.get('/api/agent/tools')).data as { name: string; title: string; group: string }[];
    const en = (await t.api.get('/api/agent/tools', EN)).data as { name: string; title: string; group: string }[];
    const site = en.find((x) => x.title.startsWith('Design a funnel'));
    expect(site, 'the website design tool').toBeTruthy();
    expect(de.find((x) => x.name === site!.name)?.title).toBe('Funnel oder Website mit KI entwerfen');
    expect(en.filter((x) => /[äöüß]/i.test(x.title + x.group))).toEqual([]);
    const gpt = (await t.api.get('/api/agent/gpt-actions/tools', EN)).data as { title: string }[];
    expect(gpt.filter((x) => /[äöüß]/i.test(x.title))).toEqual([]);
  });

  it('shows past tool calls with English labels and errors', () => {
    const history = [
      { role: 'assistant', content: [{ type: 'tool_call', id: 'c1', name: 'site_ai', args: {} }] },
      { role: 'user', content: [{ type: 'tool_result', id: 'c1', content: 'x', isError: true, meta: { title: 'Funnel oder Website mit KI entwerfen', status: 'error', error: 'Werkzeug nicht verfügbar' } }] },
    ] as any;
    const tool = (en: boolean) => uiItems(history, en)[0].blocks[0].tools[0];
    expect(tool(false).title).toBe('Funnel oder Website mit KI entwerfen');
    expect(tool(true).title).toBe(TOOL_TITLES_EN['Funnel oder Website mit KI entwerfen']);
    expect(tool(true).error).not.toMatch(/Werkzeug/);
  });
});
