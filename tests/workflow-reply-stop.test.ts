import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newApp, readRun, runWorkflow, type T } from './wfx-helpers.js';

/** "Stop when the contact replies" (docs/workflows.md): settings.stop_on_reply ends older active/waiting runs on an inbound message. */

let t: T;
beforeAll(async () => {
  t = await newApp();
});
afterAll(() => t.close());

const wait = { type: 'wait', amount: 2, unit: 'days' };
const tag = (name: string) => ({ type: 'add_tag', tags: [name] });
const backdate = (runId: string) => t.app.db.run('UPDATE workflow_runs SET created_at = ? WHERE id = ?', new Date(Date.now() - 60_000).toISOString(), runId);
const reply = async (contactId: string, channel = 'email') => {
  t.app.events.emit(t.api.location, 'message.inbound', { contactId, message: { id: `m-${Math.random()}`, channel, created_at: new Date().toISOString() } });
  await t.app.events.flush();
};

describe('stop when the contact replies', () => {
  it('a reply stops the waiting run with a log line; without the switch the run keeps waiting', async () => {
    const on = await runWorkflow(t, [wait, tag('nachfass')], { settings: { stop_on_reply: true } });
    expect(on.run.status).toBe('waiting');
    expect(t.app.db.get('SELECT settings FROM workflows WHERE id = ?', on.wf.id).settings).toContain('"stop_on_reply":true');
    const off = await runWorkflow(t, [wait, tag('nachfass')], { contact: { email: on.contact.email.replace('@', '+b@') } });
    backdate(on.run.id);
    backdate(off.run.id);
    await reply(on.contact.id);
    await reply(off.contact.id);
    const a = readRun(t, on.wf.id);
    expect(a.run.status).toBe('stopped');
    expect(a.run.next_run_at).toBeNull();
    expect(a.log.at(-1)).toMatchObject({ type: 'reply_stop', channel: 'email' });
    expect(readRun(t, off.wf.id).run.status).toBe('waiting');
  });

  it('a phone call is no reply, and a run the reply itself started goes on', async () => {
    const wf = await runWorkflow(t, [wait, tag('x')], { settings: { stop_on_reply: 'true' } });
    backdate(wf.run.id);
    await reply(wf.contact.id, 'call');
    expect(readRun(t, wf.wf.id).run.status).toBe('waiting');
    // A "Message received" workflow with the switch on: the run this reply starts keeps going.
    const inbound = (await t.api.post('/api/workflows', { name: 'Antwort', trigger: { type: 'message.inbound', config: {} }, steps: [wait, tag('y')], settings: { stop_on_reply: true } })).data;
    await t.api.patch(`/api/workflows/${inbound.id}`, { status: 'active' });
    await reply(wf.contact.id, 'sms');
    await t.app.events.flush();
    expect(readRun(t, wf.wf.id).run.status).toBe('stopped');
    const started = readRun(t, inbound.id, wf.contact.id).run;
    expect(started?.status).toBe('waiting');
    // Turning the switch off is saved as false.
    expect((await t.api.patch(`/api/workflows/${inbound.id}`, { settings: { stop_on_reply: false } })).data.settings.stop_on_reply).toBe(false);
  });
});
