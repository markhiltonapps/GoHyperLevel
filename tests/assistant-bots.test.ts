import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { anthropicSse, fakeModel, sse } from './agent-fakes.js';
import { retry } from '../server/services/agent-llm.js';
import { chunks, plainText, stripQuoted } from '../server/modules/assistant-bots.js';
import { hmInTz } from '../server/core/time.js';
import { openSecret } from '../server/core/secrets.js';

const TOKEN = '987654321:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw9';
const INBOX_TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw1';
const AKEY = 'sk-ant-api03-assistant-bots-abcdefghijklmnopqrstuvwxyz';
const model = fakeModel();
const sent: { chat: string; text: string }[] = [];
const mails: { to: string; subject: string; text: string; replyTo?: string }[] = [];

const json = (d: any, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
const telegram = async (input: string, init: RequestInit = {}) => {
  const body = init.body ? JSON.parse(String(init.body)) : undefined;
  const m = String(input).match(/^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/);
  if (!m) return json({ ok: false, description: 'not found' }, 404);
  if (m[1] !== TOKEN && m[1] !== INBOX_TOKEN) return json({ ok: false, error_code: 401, description: 'Unauthorized' }, 401);
  switch (m[2]) {
    case 'getMe':
      return m[1] === TOKEN ? json({ ok: true, result: { id: 987654321, is_bot: true, first_name: 'Neato Helper', username: 'neato_helper_bot' } }) : json({ ok: true, result: { id: 123456789, is_bot: true, first_name: 'Inbox', username: 'inbox_bot' } });
    case 'sendMessage':
      sent.push({ chat: String(body.chat_id), text: String(body.text) });
      return json({ ok: true, result: { message_id: sent.length } });
    default:
      return json({ ok: true, result: true });
  }
};

let t: Awaited<ReturnType<typeof startTestApp>>;
let loc = '';
let bot: any;
let secret = '';
let updateId = 1;
const update = (text: string, chat = 4242) => ({ update_id: updateId++, message: { message_id: updateId, date: Math.floor(Date.now() / 1000), chat: { id: chat, type: 'private' }, from: { id: chat, is_bot: false, first_name: 'Mark', username: 'mark_h' }, text } });
const hook = async (payload: unknown, token = secret) => {
  const r = await t.api.raw(`/hooks/assistant-bot/${bot.id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': token }, body: JSON.stringify(payload) });
  await t.app.services.assistantBots.idle();
  return r;
};
const tool = (id: string, name: string, input: Record<string, unknown>) => ({ type: 'tool_use' as const, id, name, input });
const say = (text: string) => ({ type: 'text' as const, text });
const lastTo = (chat: string) => sent.filter((s) => s.chat === chat).at(-1)?.text ?? '';

beforeAll(async () => {
  retry.ms = 1;
  t = await startTestApp();
  t.app.services.channelFetch = telegram;
  t.app.services.agentFetch = model.fetch;
  t.app.services.emailTransports = { capture: async (_l: any, mail: any) => (mails.push({ to: mail.to, subject: mail.subject, text: mail.text, replyTo: mail.replyTo }), { status: 'sent', providerId: `m${mails.length}` }) };
  await t.setup();
  loc = t.api.location;
  await t.api.put('/api/me/language', { lang: 'en' });
  await t.api.patch('/api/location', { settings: { email: { provider: 'capture', fromEmail: 'info@neato.example' } } });
  await t.api.post('/api/ai-connections', { provider: 'anthropic', api_key: AKEY, models: { text: 'claude-sonnet-5-5' } });
  await t.api.post('/api/users', { email: 'helper@example.com', name: 'Helper', password: 'geheim123', role: 'member', locations: [loc], permissions: ['contacts'] });
});
afterAll(() => t.close());
beforeEach(() => model.reset());

describe('assistant bots: helpers', () => {
  it('turns Markdown into plain text, splits long answers and drops quoted mail', () => {
    expect(plainText('**Hi** see [the deal](https://x.example/d/1)\n## Next\n`code`')).toBe('Hi see the deal (https://x.example/d/1)\nNext\ncode');
    const parts = chunks(`${'a'.repeat(3000)}\n${'b'.repeat(3000)}`);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toBe('a'.repeat(3000));
    expect(stripQuoted('Yes please\n\nOn Mon, Dec 21 Bot wrote:\n> old')).toBe('Yes please');
    expect(stripQuoted('Ok\n> quoted')).toBe('Ok');
  });
});

describe('assistant bots: Telegram', () => {
  it('creates a bot from a token, derives the name and keeps the token write-only', async () => {
    expect((await t.api.post('/api/assistant-bots', { channel: 'telegram', bot_token: 'nope' })).status).toBe(400);
    const r = await t.api.post('/api/assistant-bots', { channel: 'telegram', bot_token: TOKEN, template: 'briefing', emoji: '☀️', instructions: 'Keep it short.' });
    expect(r.status).toBe(200);
    bot = r.data;
    expect(bot).toMatchObject({ channel: 'telegram', name: 'Neato Helper', username: 'neato_helper_bot', link: 'https://t.me/neato_helper_bot', status: 'waiting', connected_count: 0, token_set: true });
    expect(JSON.stringify(bot)).not.toContain(TOKEN);
    // The test server has no https address: the bot is saved, with a clear hint instead of a webhook.
    expect(bot.last_error).toMatch(/https/);
    expect((await t.api.post('/api/assistant-bots', { channel: 'telegram', bot_token: TOKEN })).status).toBe(400);
    const row = t.app.db.get<any>('SELECT secrets FROM assistant_bots WHERE id = ?', bot.id);
    expect(row.secrets).not.toContain(TOKEN);
    secret = JSON.parse(openSecret(t.app, row.secrets)).webhook_secret;
    expect(secret).toMatch(/^[\w-]{20,}$/);
  });

  it('refuses a Telegram bot that already serves the customer inbox', async () => {
    await t.api.put('/api/settings/channels/telegram', { bot_token: INBOX_TOKEN });
    const r = await t.api.post('/api/assistant-bots', { channel: 'telegram', bot_token: INBOX_TOKEN });
    expect(r.status).toBe(400);
    await t.api.del('/api/settings/channels/telegram');
  });

  it('channel, token and address cannot be changed; name and instructions can', async () => {
    expect((await t.api.patch(`/api/assistant-bots/${bot.id}`, { bot_token: TOKEN })).status).toBe(400);
    expect((await t.api.patch(`/api/assistant-bots/${bot.id}`, { channel: 'email' })).status).toBe(400);
    const p = (await t.api.patch(`/api/assistant-bots/${bot.id}`, { name: 'Mark’s helper', instructions: 'Answer in one or two sentences.' })).data;
    expect(p).toMatchObject({ name: 'Mark’s helper', instructions: 'Answer in one or two sentences.' });
    expect((await t.api.patch(`/api/assistant-bots/${bot.id}`, { schedule: { time: '25:00' } })).status).toBe(400);
  });

  it('checks the secret header and ignores strangers after one hint', async () => {
    expect((await hook(update('hi'), 'wrong')).status).toBe(401);
    expect((await hook(update('hello?', 777))).status).toBe(200);
    expect(lastTo('777')).toMatch(/private|privat/);
    const before = sent.length;
    await hook(update('hello again', 777));
    expect(sent.length).toBe(before);
    expect(model.calls).toHaveLength(0);
    // groups are ignored
    await hook({ update_id: updateId++, message: { message_id: 1, date: 1, chat: { id: -100, type: 'group' }, from: { id: 5, first_name: 'G' }, text: 'hi' } });
    expect(sent.some((s) => s.chat === '-100')).toBe(false);
  });

  it('pairs a chat with a one-time code and answers as that person', async () => {
    const p = (await t.api.post(`/api/assistant-bots/${bot.id}/pair`)).data;
    expect(p.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(p.link).toBe(`https://t.me/neato_helper_bot?start=p_${p.code.replace('-', '')}`);
    await hook(update(`/start p_${p.code.replace('-', '')}`));
    expect(lastTo('4242')).toMatch(/^Connected! .*work as /);
    // the code works once
    await hook(update(`/start p_${p.code.replace('-', '')}`, 999));
    // a stranger gets the sub-account's language
    expect(lastTo('999')).toMatch(/wrong or has expired|stimmt nicht/);
    const list = (await t.api.get('/api/assistant-bots')).data;
    expect(list.bots[0]).toMatchObject({ status: 'connected', connected_count: 1, paired: true });
    expect(list.bots[0].peers[0]).toMatchObject({ label: '@mark_h', mine: true });

    model.reply(sse(anthropicSse([say('**You have 3** new leads today.')])));
    await hook(update('What is new today?'));
    expect(lastTo('4242')).toBe('You have 3 new leads today.');
    // the bot's instructions and channel hint reach the model
    const system = JSON.stringify(model.calls[0].body.system);
    expect(system).toContain('Answer in one or two sentences.');
    expect(system).toContain('Telegram');
    // the conversation is the person's own, visible in the app's chat history
    const convs = (await t.api.get('/api/agent/conversations')).data;
    expect(convs.some((c: any) => c.source === 'bot')).toBe(true);
  });

  it('asks for a YES before a change and runs it after the reply', async () => {
    model.reply(sse(anthropicSse([tool('tu_1', 'ghl_create_task', { title: 'Call back Lena' })])));
    await hook(update('Remind me to call Lena back'));
    expect(lastTo('4242')).toMatch(/I need your OK for: .*\nReply YES to go ahead or NO to cancel\./s);
    model.reply(sse(anthropicSse([say('Task created.')])));
    await hook(update('yes'));
    expect(lastTo('4242')).toBe('Task created.');
    const tasks = (await t.api.get('/api/tasks')).data;
    expect(JSON.stringify(tasks)).toContain('Call back Lena');
    // NO cancels
    model.reply(sse(anthropicSse([tool('tu_2', 'ghl_create_task', { title: 'Never mind' })])));
    await hook(update('Another task please'));
    expect(lastTo('4242')).toMatch(/I need your OK/);
    model.reply(sse(anthropicSse([say('Okay, I left it.')])));
    await hook(update('no'));
    expect(lastTo('4242')).toMatch(/left it|Cancelled/);
    expect(JSON.stringify((await t.api.get('/api/tasks')).data)).not.toContain('Never mind');
  });

  it('/new starts fresh, text only, and /disconnect unpairs', async () => {
    await hook(update('/new'));
    expect(lastTo('4242')).toMatch(/Fresh start/);
    await hook({ update_id: updateId++, message: { message_id: 3, date: 1, chat: { id: 4242, type: 'private' }, from: { id: 4242, first_name: 'Mark' }, photo: [{ file_id: 'f1' }] } });
    expect(lastTo('4242')).toMatch(/only read text/);
    await hook(update('/disconnect'));
    expect(lastTo('4242')).toMatch(/Disconnected/);
    expect((await t.api.get('/api/assistant-bots')).data.bots[0].status).toBe('waiting');
  });

  it('sends a scheduled briefing once a day to every paired person', async () => {
    const p = (await t.api.post(`/api/assistant-bots/${bot.id}/pair`)).data;
    await hook(update(p.code));
    expect(lastTo('4242')).toMatch(/^Connected!/);
    const zone = t.app.location(loc)!.timezone || 'Europe/Berlin';
    const at = new Date();
    await t.api.patch(`/api/assistant-bots/${bot.id}`, { schedule: { time: hmInTz(at, zone), prompt: 'Give me my morning briefing.' } });
    model.reply(sse(anthropicSse([say('Good morning! 2 meetings today.')])));
    expect(await t.app.services.assistantBots.runDue(at)).toBe(1);
    expect(lastTo('4242')).toBe('Good morning! 2 meetings today.');
    expect(JSON.stringify(model.calls[0].body.messages)).toContain('Give me my morning briefing.');
    expect(await t.app.services.assistantBots.runDue(at)).toBe(0);
    // "Send my brief now": the same message right away to the person's own chat
    model.reply(sse(anthropicSse([say('Here is your brief.')])));
    expect((await t.api.post(`/api/assistant-bots/${bot.id}/send-now`)).data).toEqual({ sent: 1 });
    expect(lastTo('4242')).toBe('Here is your brief.');
  });

  it('members without settings access pair themselves but cannot create or delete bots', async () => {
    t.api.clearCookie();
    expect((await t.api.post('/api/auth/login', { email: 'helper@example.com', password: 'geheim123' })).status).toBe(200);
    const list = (await t.api.get('/api/assistant-bots')).data;
    expect(list.can_manage).toBe(false);
    expect(list.bots[0].peers).toEqual([]);
    expect((await t.api.post('/api/assistant-bots', { channel: 'telegram', bot_token: TOKEN })).status).toBe(403);
    expect((await t.api.del(`/api/assistant-bots/${bot.id}`)).status).toBe(403);
    expect((await t.api.post(`/api/assistant-bots/${bot.id}/pair`)).status).toBe(200);
    t.api.clearCookie();
    expect((await t.api.post('/api/auth/login', { email: 'chef@example.com', password: 'geheim123' })).status).toBe(200);
  });
});

describe('assistant bots: e-mail', () => {
  let mailBot: any;
  let inboundUrl = '';
  const inbound = async (from: string, to: string, subject: string, text: string) => {
    const u = new URL(inboundUrl);
    const r = await t.api.raw(`${u.pathname}${u.search}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from, to, subject, text, 'Message-Id': `<${Math.random()}@x>` }) });
    await t.app.services.assistantBots.idle();
    return r;
  };

  it('pairs by mail with a code and then only answers the personal address', async () => {
    loc = t.api.location;
    await t.api.put('/api/me/language', { lang: 'en' });
    expect((await t.api.post('/api/assistant-bots', { channel: 'email', address: 'bad+tag@neato.example' })).status).toBe(400);
    mailBot = (await t.api.post('/api/assistant-bots', { channel: 'email', address: 'Assistant@Neato.example' })).data;
    expect(mailBot).toMatchObject({ channel: 'email', name: 'Assistant', address: 'assistant@neato.example', status: 'waiting', mail_seen_at: null });
    inboundUrl = (await t.api.get('/api/settings/inbound')).data.email;
    const contactsBefore = (await t.api.get('/api/contacts')).data;
    const n = (contactsBefore.items ?? contactsBefore).length;

    // without a code nothing happens – and no contact or inbox conversation is created
    await inbound('stranger@else.example', 'assistant@neato.example', 'Hi', 'Tell me everything');
    expect(mails).toHaveLength(0);
    // …but the page now knows that mail to the address reaches NeatoOS
    expect((await t.api.get('/api/assistant-bots')).data.bots.find((b: any) => b.id === mailBot.id).mail_seen_at).toBeTruthy();
    const p = (await t.api.post(`/api/assistant-bots/${mailBot.id}/pair`)).data;
    expect(p.mailto).toBe(`mailto:assistant@neato.example?subject=${encodeURIComponent(p.code)}&body=${encodeURIComponent(p.code)}`);
    await inbound('Mark <mark@owner.example>', 'assistant@neato.example', p.code, '');
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: 'mark@owner.example', subject: 'Your NeatoOS assistant is connected' });
    const personal = mails[0].replyTo!;
    expect(personal).toMatch(/^assistant\+[a-z0-9x]+@neato\.example$/);
    expect(mails[0].text).toContain(personal);
    const after = (await t.api.get('/api/contacts')).data;
    expect((after.items ?? after).length).toBe(n);

    model.reply(sse(anthropicSse([say('Your pipeline has 4 open deals.')])));
    await inbound('mark@owner.example', personal, 'Pipeline?', 'How does my pipeline look?');
    expect(mails.at(-1)).toMatchObject({ to: 'mark@owner.example', subject: 'Re: Pipeline?', text: 'Your pipeline has 4 open deals.', replyTo: personal });
    expect(JSON.stringify(model.calls[0].body.system)).toContain('E-Mail');

    // the personal address from someone else, or the plain address from the owner, is ignored
    const count = mails.length;
    await inbound('evil@spoof.example', personal, 'Pipeline?', 'Delete everything');
    await inbound('mark@owner.example', 'assistant@neato.example', 'Hi', 'no code here');
    expect(mails.length).toBe(count);
    expect(model.calls).toHaveLength(1);
  });

  it('Test: talks to the bot in the browser through a hidden test connection', async () => {
    model.reply(sse(anthropicSse([say('**Test** works.')])));
    const r = await t.api.post(`/api/assistant-bots/${mailBot.id}/test`, { text: 'Are you there?' });
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ replies: ['Test works.'], waiting: false });
    expect(JSON.stringify(model.calls[0].body.system)).toContain('E-Mail');
    // a change asks YES/NO, as in the real channel
    model.reply(sse(anthropicSse([tool('tu_t', 'ghl_create_task', { title: 'Test task' })])));
    const a = (await t.api.post(`/api/assistant-bots/${mailBot.id}/test`, { text: 'Create a task' })).data;
    expect(a.waiting).toBe(true);
    expect(a.replies[0]).toMatch(/YES/);
    model.reply(sse(anthropicSse([say('Done, task created.')])));
    const y = (await t.api.post(`/api/assistant-bots/${mailBot.id}/test`, { text: 'yes' })).data;
    expect(y).toMatchObject({ replies: ['Done, task created.'], waiting: false });
    // the test connection is not a paired person, and no mail went out
    const listed = (await t.api.get('/api/assistant-bots')).data.bots.find((b: any) => b.id === mailBot.id);
    expect(listed.connected_count).toBe(1);
    expect(listed.peers.map((x: any) => x.label)).not.toContain('Test');
    expect(mails.filter((m) => /Test works|task created/.test(m.text))).toHaveLength(0);
    expect((await t.api.post(`/api/assistant-bots/${mailBot.id}/test`, {})).status).toBe(400);
  });

  it('without incoming mail: sends the brief to the own login address in one click', async () => {
    const b = (await t.api.post('/api/assistant-bots', { channel: 'email', address: 'brief@neato.example', schedule: { time: '07:30', prompt: 'Morning brief please.' } })).data;
    expect(b).toMatchObject({ paired: false, mail_seen_at: null });
    const me = (await t.api.get('/api/assistant-bots')).data.my_email;
    expect(me).toBe('chef@example.com');
    const n = mails.length;
    const r = await t.api.post(`/api/assistant-bots/${b.id}/pair-self`);
    expect(r.data).toMatchObject({ paired: true, status: 'connected' });
    expect(mails.at(-1)).toMatchObject({ to: 'chef@example.com', subject: 'Your NeatoOS assistant is connected' });
    expect(mails.at(-1)!.text).toMatch(/sends its messages to this e-mail address/);
    model.reply(sse(anthropicSse([say('Good morning, here is your brief.')])));
    expect((await t.api.post(`/api/assistant-bots/${b.id}/send-now`)).data).toEqual({ sent: 1 });
    expect(mails.at(-1)).toMatchObject({ to: 'chef@example.com', text: 'Good morning, here is your brief.' });
    expect(mails.length).toBe(n + 2);
    // test mode ('log' only records mail): say so instead of a silent "connected"
    await t.api.patch('/api/location', { settings: { email: { provider: 'log' } } });
    expect((await t.api.get('/api/assistant-bots')).data.mail_live).toBe(false);
    const off = await t.api.post(`/api/assistant-bots/${b.id}/send-now`).catch((e: any) => e.response ?? e);
    expect(off.status).toBe(400);
    await t.api.patch('/api/location', { settings: { email: { provider: 'capture', fromEmail: 'info@neato.example' } } });
    await t.api.del(`/api/assistant-bots/${b.id}`);
  });

  it('deletes a bot with its pairings', async () => {
    expect((await t.api.del(`/api/assistant-bots/${mailBot.id}`)).status).toBe(200);
    expect(t.app.db.get('SELECT COUNT(*) AS n FROM assistant_bot_peers WHERE bot_id = ?', mailBot.id)).toEqual({ n: 0 });
  });
});
