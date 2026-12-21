import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { applyEdits, cleanPath, prefixRoot, siteName, stripForeignChat } from '../server/modules/site-copy.js';

/**
 * Copied websites (server/modules/site-copy.ts): copying a site by address (fetch mocked – no network), serving it file by file
 * under /p/<site>, the folders of the websites list, the files API with versions, the AI edit check, and copying to a sub-account.
 */

const ORIGIN = 'https://demo-site.example-cdn.net';
const PAGES: Record<string, { type: string; body: string | Buffer }> = {
  '/': {
    type: 'text/html; charset=utf-8',
    body: `<!doctype html><html><head><title>Sunny Dental | Springfield</title>
<link rel="canonical" href="${ORIGIN}/"/><link rel="stylesheet" href="css/site.css?v=3">
<meta property="og:image" content="${ORIGIN}/hero.webp"></head><body>
<a href="/about">About</a> <a href="${ORIGIN}/contact.html#form">Contact</a> <a href="https://elsewhere.example.org/">Out</a>
<img src="hero.webp" srcset="hero.webp 1x, https://img.other-cdn.example.com/team.jpg 2x" alt="">
<script src="https://cdn.tailwindcss.com"></script>
<!-- Chat Widget -->
<script>(function(w,d,s,l,i){ w[l]=w[l]||[]; w[l].config = { "agentId": "ext-agent-123456", "apiUrl": "https://app.votel.ai" };
var j=d.createElement(s); j.src='https://app.votel.ai/widget/embed.js?id='+i; })(window,document,'script','NocotelWidget','widget-1');</script>
<!-- End Chat Widget -->
</body></html>`,
  },
  '/about': { type: 'text/html', body: '<html><head><title>About</title></head><body><a href="/">Home</a><div style="background:url(\'/img/bg.png\')">x</div></body></html>' },
  '/contact.html': { type: 'text/html', body: '<html><body><form action="/thanks"><img src="./img/bg.png"></form></body></html>' },
  '/css/site.css': { type: 'text/css', body: "body{background:url(../img/bg.png)} @import 'fonts.css';" },
  '/css/fonts.css': { type: 'text/css', body: '.x{}' },
  '/hero.webp': { type: 'image/webp', body: Buffer.from('RIFF0000WEBPVP8 hero') },
  '/img/bg.png': { type: 'image/png', body: Buffer.from('\x89PNG bg') },
};
const OTHER = { 'https://img.other-cdn.example.com/team.jpg': { type: 'image/jpeg', body: Buffer.from('\xff\xd8 team') } };
let fetched: string[] = [];
const fakeFetch = async (url: string) => {
  fetched.push(url);
  const u = new URL(url);
  const hit = u.hostname === new URL(ORIGIN).hostname ? PAGES[u.pathname] : (OTHER as any)[`${u.origin}${u.pathname}`];
  const body = hit ? Buffer.from(hit.body) : Buffer.from('nope');
  return { ok: !!hit, status: hit ? 200 : 404, headers: { 'content-type': hit?.type ?? 'text/plain' }, bytes: async () => body };
};

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  t.app.services.siteCopyFetch = fakeFetch;
});
afterAll(async () => {
  await t.close();
});

async function copy(body: Record<string, unknown>) {
  const r = await t.api.post('/api/site-copy', body);
  expect(r.status).toBe(200);
  for (let i = 0; i < 100; i++) {
    const jobs = (await t.api.get('/api/site-copy/jobs')).data;
    const job = jobs.find((j: any) => j.id === r.data.id);
    if (job?.finished_at) return job;
    await new Promise((res) => setTimeout(res, 30));
  }
  throw new Error('copy did not finish');
}

describe('copying a website', () => {
  let siteId = '';
  let slug = '';
  let folderId = '';

  it('copies pages and files, rewrites references to root paths and swaps the chat widget', async () => {
    folderId = (await t.api.post('/api/site-folders', { name: 'Demos' })).data.id;
    const job = await copy({ urls: [`${ORIGIN}/`], folder_id: folderId });
    const item = job.items[0];
    expect(item.status).toBe('done');
    expect(item.name).toBe('Sunny Dental');
    siteId = item.funnel_id;
    slug = item.slug;
    const files = (await t.api.get(`/api/static-sites/${siteId}/files`)).data.map((f: any) => f.path);
    expect(files).toEqual(expect.arrayContaining(['/index.html', '/about/index.html', '/contact.html', '/css/site.css', '/css/fonts.css', '/hero.webp', '/img/bg.png', '/_ext/img.other-cdn.example.com/team.jpg']));
    // nothing outside the site was crawled as a page, CDN scripts were not copied
    expect(fetched.some((u) => u.includes('elsewhere.example.org') || u.includes('tailwindcss'))).toBe(false);

    const home = (await t.api.get(`/api/static-sites/${siteId}/file?path=/index.html`)).data.text as string;
    expect(home).not.toMatch(/votel|NocotelWidget/);
    expect(home).toContain('href="/about"');
    expect(home).toContain('href="/contact.html#form"');
    expect(home).toContain('href="/css/site.css"');
    expect(home).toContain('src="/hero.webp"');
    expect(home).toContain('/_ext/img.other-cdn.example.com/team.jpg 2x');
    expect(home).toContain('content="/hero.webp"');
    expect(home).toContain('href="https://elsewhere.example.org/"');
    expect(home).not.toContain(ORIGIN);
    const css = (await t.api.get(`/api/static-sites/${siteId}/file?path=/css/site.css`)).data.text as string;
    expect(css).toContain('url(/img/bg.png)');

    const list = (await t.api.get('/api/funnels')).data;
    const site = list.find((f: any) => f.id === siteId);
    expect(site).toMatchObject({ kind: 'static', folder_id: folderId, pages: 3 });
    expect(site.settings).toMatchObject({ copied_from: `${ORIGIN}/`, chat_widget: true, source_agent_id: 'ext-agent-123456' });
    // the old platform's agent is not here (no saved connection): the site gets an agent of its own, made from its text –
    // never the sub-account's main agent, which knows other businesses' pages
    const agents = (await t.api.get('/api/chat-agents')).data;
    const own = agents.agents.find((a: any) => a.id === site.settings.chat_agent_id);
    expect(own).toMatchObject({ name: 'Sunny Dental – website', use_project_profile: false, use_site_pages: false });
    expect(own.facts).toContain('About');
  });

  it('serves the copy under /p/<site> with prefixed paths, counts visits but not thumbnails', async () => {
    const page = await t.api.raw(`/p/${slug}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain(`href="/p/${slug}/about"`);
    expect(html).toContain(`src="/p/${slug}/hero.webp"`);
    expect(html).toMatch(/<script src="\/chat\/[^"]+\/widget\.js\?agent=[^"]+" async><\/script><\/body>/);
    expect(page.headers.get('content-security-policy')).toMatch(/sandbox/);

    const about = await t.api.raw(`/p/${slug}/about`);
    expect(await about.text()).toContain(`url('/p/${slug}/img/bg.png')`);
    const css = await t.api.raw(`/p/${slug}/css/site.css`);
    expect(css.headers.get('content-type')).toMatch(/text\/css/);
    expect(await css.text()).toContain(`url(/p/${slug}/img/bg.png)`);
    const img = await t.api.raw(`/p/${slug}/hero.webp`);
    expect(img.headers.get('content-type')).toBe('image/webp');
    expect(Buffer.from(await img.arrayBuffer()).toString()).toContain('hero');
    expect((await t.api.raw(`/p/${slug}/nothing-here`)).status).toBe(404);
    expect((await t.api.raw(`/p/${slug}/robots.txt`)).status).toBe(200);

    await t.api.raw(`/p/${slug}?__thumb=1`);
    const site = (await t.api.get('/api/funnels')).data.find((f: any) => f.id === siteId);
    expect(site.views).toBe(2);
  });

  it('copying the same address again updates the copy instead of adding a second site', async () => {
    const before = (await t.api.get('/api/funnels')).data.length;
    const agentsBefore = (await t.api.get('/api/chat-agents')).data;
    const job = await copy({ urls: [`${ORIGIN}/`] });
    expect(job.items[0]).toMatchObject({ status: 'done', updated: true, funnel_id: siteId });
    // the copy keeps its agent instead of making another one
    expect((await t.api.get('/api/chat-agents')).data.agents.length).toBe(agentsBefore.agents.length);
    const list = (await t.api.get('/api/funnels')).data;
    expect(list.length).toBe(before);
    // the visits counted so far survive the update
    expect(list.find((f: any) => f.id === siteId).views).toBe(2);
  });

  it('uses the agent imported from the old platform when there is one', async () => {
    const mine = (await t.api.post('/api/chat-agents', { name: 'Sunny Dental (imported)' })).data;
    t.app.db.run("INSERT INTO votel_import_map (location_id, kind, ext_id, local_id, updated_at) VALUES (?, 'chat_agent', 'ext-agent-123456', ?, ?)", t.api.location, mine.id, new Date().toISOString());
    await copy({ urls: [`${ORIGIN}/`] });
    const site = (await t.api.get('/api/funnels')).data.find((f: any) => f.id === siteId);
    expect(site.settings.chat_agent_id).toBe(mine.id);
    expect(await (await t.api.raw(`/p/${slug}`)).text()).toContain(`widget.js?agent=${mine.id}`);
  });

  it('reports addresses without a website as failed, in the language of the app', async () => {
    const job = await copy({ urls: ['https://no-such-site.example-cdn.net/'] });
    expect(job.items[0].status).toBe('failed');
    const jobs = (await t.api.get('/api/site-copy/jobs', { 'x-pghl-lang': 'en' })).data;
    expect(jobs.find((j: any) => j.id === job.id).items[0].error).toBe('No web page was found at this address');
    expect((await t.api.post('/api/site-copy', { urls: ['not a url'] })).status).toBe(400);
  });

  it('saves file changes as versions and restores them', async () => {
    const put = await t.api.put(`/api/static-sites/${siteId}/file`, { path: '/about/index.html', text: '<html><body>New about</body></html>' });
    expect(put.status).toBe(200);
    expect(await (await t.api.raw(`/p/${slug}/about`)).text()).toContain('New about');
    const versions = (await t.api.get(`/api/static-sites/${siteId}/versions?path=/about/index.html`)).data;
    expect(versions.length).toBe(1);
    expect((await t.api.post(`/api/static-sites/${siteId}/versions/${versions[0].id}/restore`)).status).toBe(200);
    expect(await (await t.api.raw(`/p/${slug}/about`)).text()).toContain('Home');
    // a new picture, and paths that try to leave the site
    expect((await t.api.put(`/api/static-sites/${siteId}/file`, { path: '/images/logo.png', base64: Buffer.from('png').toString('base64') })).status).toBe(200);
    expect((await t.api.put(`/api/static-sites/${siteId}/file`, { path: '/../etc/passwd', text: 'x' })).status).toBe(400);
    expect((await t.api.put(`/api/static-sites/${siteId}/file`, { path: '/logo.png', text: 'x' })).status).toBe(400);
  });

  it('copies to another sub-account with all files', async () => {
    const r = await t.api.post(`/api/funnels/${siteId}/copy`, {});
    expect(r.status).toBe(200);
    const copies = (await t.api.get('/api/funnels')).data.filter((f: any) => f.kind === 'static' && f.id !== siteId);
    expect(copies.length).toBe(1);
    const files = (await t.api.get(`/api/static-sites/${copies[0].id}/files`)).data.map((f: any) => f.path);
    expect(files).toContain('/hero.webp');
    expect(files).toContain('/index.html');
  });

  it('folders: rename, move a site, delete keeps the sites', async () => {
    expect((await t.api.patch(`/api/site-folders/${folderId}`, { name: 'Client demos' })).status).toBe(200);
    expect((await t.api.get('/api/site-folders')).data[0].name).toBe('Client demos');
    expect((await t.api.patch(`/api/funnels/${siteId}`, { folder_id: 'unknown' })).status).toBe(400);
    expect((await t.api.del(`/api/site-folders/${folderId}`)).status).toBe(200);
    const site = (await t.api.get('/api/funnels')).data.find((f: any) => f.id === siteId);
    expect(site.folder_id).toBeNull();
  });
});

describe('helpers', () => {
  it('applyEdits needs every find to occur exactly once', () => {
    const doc = '<h1>Hello</h1><p>Hello world</p>';
    expect(applyEdits(doc, { summary: 'ok', edits: [{ find: '<h1>Hello</h1>', replace: '<h1>Hi</h1>' }] }).value?.text).toBe('<h1>Hi</h1><p>Hello world</p>');
    expect(applyEdits(doc, { summary: 'ok', edits: [{ find: 'Hello', replace: 'Hi' }] }).errors[0]).toMatch(/more than once/);
    expect(applyEdits(doc, { summary: 'ok', edits: [{ find: 'Bye', replace: 'Hi' }] }).errors[0]).toMatch(/does not occur/);
    expect(applyEdits(doc, { edits: [{ find: '<p>', replace: '<p class="x">' }] }).errors[0]).toMatch(/summary/);
    expect(applyEdits(doc, { summary: 'nothing to do', edits: [] }).value?.count).toBe(0);
  });

  it('cleanPath refuses paths outside the site', () => {
    expect(cleanPath('about/index.html')).toBe('/about/index.html');
    expect(cleanPath('/a%20b.png')).toBe('/a b.png');
    expect(() => cleanPath('/../x')).toThrow();
    expect(() => cleanPath('')).toThrow();
  });

  it('prefixRoot leaves protocol-relative and external references alone', () => {
    const out = prefixRoot('<a href="/x">x</a><img src="//cdn.example.com/a.png"><a href="https://a.example/b">b</a>', '/p/s');
    expect(out).toBe('<a href="/p/s/x">x</a><img src="//cdn.example.com/a.png"><a href="https://a.example/b">b</a>');
  });

  it('reads the agent id of the old chat widget and a short site name', () => {
    expect(stripForeignChat(PAGES['/'].body as string).agentId).toBe('ext-agent-123456');
    expect(siteName('Trinity Pressure Washing | Spokane', 'x.net')).toBe('Trinity Pressure Washing');
    expect(siteName('', 'x.net')).toBe('x.net');
  });
});
