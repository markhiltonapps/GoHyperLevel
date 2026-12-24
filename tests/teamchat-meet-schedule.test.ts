import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** Planned meetings in Team chat (docs/team-chat.md#schedule-a-meeting). */
let t: Awaited<ReturnType<typeof startTestApp>>;
let ch: any;
const mails: any[] = [];
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

beforeAll(async () => {
  process.env.PGHL_CONTENT_LANGUAGE = 'en';
  t = await startTestApp();
  t.app.services.emailTransports = { capture: async (_l: any, mail: any) => (mails.push(mail), { status: 'sent', providerId: `m${mails.length}` }) };
  await t.setup();
  await t.api.put('/api/me/language', { lang: 'en' });
  await t.api.patch('/api/location', { settings: { email: { provider: 'capture', fromEmail: 'info@neato.example' } } });
  ch = (await t.api.post('/api/team-chat/channels', { name: 'clients', kind: 'public' })).data;
});
afterAll(async () => {
  delete process.env.PGHL_CONTENT_LANGUAGE;
  await t.close();
});

describe('scheduled meetings', () => {
  it('checks the time, length and guest addresses', async () => {
    const s = (b: any) => t.api.post(`/api/team-chat/channels/${ch.id}/meetings/schedule`, b);
    expect((await s({ at: inHours(-2) })).status).toBe(400);
    expect((await s({ at: inHours(24 * 400) })).status).toBe(400);
    expect((await s({ at: inHours(2), duration_min: 2 })).status).toBe(400);
    const bad = await s({ at: inHours(2), invite: 'dana@example.com, not-an-email' });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toContain('not-an-email');
  });

  it('posts a card with the time, e-mails the guests with a calendar file, and waits for its time', async () => {
    const at = inHours(26);
    const r = await t.api.post(`/api/team-chat/channels/${ch.id}/meetings/schedule`, { title: 'Kickoff with Dana', at, duration_min: 45, invite: 'Dana@Example.com; sam@example.com' });
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ title: 'Kickoff with Dana', scheduled_at: at, duration_min: 45, opened: false, guests: true, invitees: ['dana@example.com', 'sam@example.com'] });
    const card = (await t.api.get(`/api/team-chat/channels/${ch.id}/messages`)).data.messages.at(-1);
    expect(card.meta.meeting).toMatchObject({ id: r.data.id, scheduled_at: at, duration_min: 45, ended_at: null });
    expect(mails.map((m) => m.to).sort()).toEqual(['dana@example.com', 'sam@example.com']);
    // the answer says whether the invitations really went out (the scheduling dialog warns when e-mail is not set up)
    expect(r.data.mail.sent + r.data.mail.logged).toBe(2);
    expect(r.data.mail.failed).toBe(0);
    const mail = mails[0];
    expect(mail.subject).toMatch(/^Invitation: Kickoff with Dana – /);
    expect(mail.text).toContain('/app/join/');
    expect(mail.attachments[0]).toMatchObject({ filename: 'meeting.ics' });
    expect(mail.attachments[0].content).toContain('METHOD:REQUEST');
    expect(mail.attachments[0].content).toContain('SUMMARY:Kickoff with Dana');
    // calendar files for the team and for guests
    const ics = await t.api.get(`/api/team-chat/meetings/${r.data.id}/ics`);
    expect(String(ics.data)).toContain('BEGIN:VEVENT');
    const token = mail.text.match(/\/app\/join\/([\w-]+)/)[1];
    expect((await t.api.get(`/api/public/meet/${token}`)).data).toMatchObject({ title: 'Kickoff with Dana', scheduled_at: at, ended: false });
    expect(String((await t.api.get(`/api/public/meet/${token}/ics`)).data)).toContain('DTSTART:');
    // "Meeting" now starts a new meeting: the planned one is a day away
    const now_ = await t.api.post(`/api/team-chat/channels/${ch.id}/meetings`, {});
    expect(now_.data.id).not.toBe(r.data.id);
    await t.api.post(`/api/team-chat/meetings/${now_.data.id}/end`, {});
    // a tick does not end it while it waits
    await t.app.tick();
    expect((await t.api.get(`/api/team-chat/meetings/${r.data.id}`)).data.ended_at).toBeNull();
  });

  it('reminds the team 10 minutes before, and "Meeting" then joins the planned one', async () => {
    const r = await t.api.post(`/api/team-chat/channels/${ch.id}/meetings/schedule`, { title: 'Standup', at: inHours(1) });
    t.app.db.run('UPDATE teamchat_meetings SET started_at = ?, scheduled_at = ? WHERE id = ?', inHours(0.1), inHours(0.1), r.data.id);
    await t.app.tick();
    const bell = t.app.db.all<any>("SELECT * FROM pm_notifications WHERE kind = 'meeting' AND ref = ?", `meet:${r.data.id}`);
    expect(bell).toHaveLength(1);
    expect(bell[0]).toMatchObject({ title: '📹 Standup', link: `/app/team-chat/meet/${r.data.id}` });
    await t.app.tick();
    expect(t.app.db.all("SELECT * FROM pm_notifications WHERE ref = ?", `meet:${r.data.id}`)).toHaveLength(1);
    expect((await t.api.post(`/api/team-chat/channels/${ch.id}/meetings`, {})).data.id).toBe(r.data.id);
  });

  it('cancels a planned meeting and tells the guests', async () => {
    const r = await t.api.post(`/api/team-chat/channels/${ch.id}/meetings/schedule`, { title: 'Review', at: inHours(48), invite: 'lee@example.com' });
    mails.length = 0;
    const c = await t.api.post(`/api/team-chat/meetings/${r.data.id}/cancel`, {});
    expect(c.status).toBe(200);
    expect(c.data.ended_at).toBeTruthy();
    expect(mails[0]).toMatchObject({ to: 'lee@example.com' });
    expect(mails[0].subject).toMatch(/^Cancelled: Review/);
    expect(mails[0].attachments[0].content).toContain('METHOD:CANCEL');
    const card = (await t.api.get(`/api/team-chat/channels/${ch.id}/messages`)).data.messages.find((m: any) => m.meta?.meeting?.id === r.data.id);
    expect(card.meta.meeting).toMatchObject({ cancelled: true, not_held: true });
    expect((await t.api.post(`/api/team-chat/meetings/${r.data.id}/cancel`, {})).status).toBe(409);
  });

  it('ends a planned meeting nobody joined half an hour after its end', async () => {
    const r = await t.api.post(`/api/team-chat/channels/${ch.id}/meetings/schedule`, { title: 'Nobody came', at: inHours(3), duration_min: 30 });
    t.app.db.run('UPDATE teamchat_meetings SET started_at = ?, scheduled_at = ?, reminded_at = ? WHERE id = ?', inHours(-1.1), inHours(-1.1), inHours(-1.2), r.data.id);
    await t.app.tick();
    const m = (await t.api.get(`/api/team-chat/meetings/${r.data.id}`)).data;
    expect(m.ended_at).toBeTruthy();
    const card = (await t.api.get(`/api/team-chat/channels/${ch.id}/messages`)).data.messages.find((x: any) => x.meta?.meeting?.id === r.data.id);
    expect(card.meta.meeting.not_held).toBe(true);
  });
  it('an agency-wide chat sends the invitation through the sub-account the host works in', async () => {
    const team = (await t.api.post('/api/team-chat/channels', { name: 'agency-team', kind: 'public', scope: 'agency' })).data;
    expect(team.scope).toBe('agency');
    const before = mails.length;
    const r = await t.api.post(`/api/team-chat/channels/${team.id}/meetings/schedule`, { title: 'Agency sync', at: inHours(30), invite: 'marcus@example.com' });
    expect(r.status).toBe(200);
    expect(r.data.mail).toEqual({ sent: 1, logged: 0, failed: 0 });
    expect(mails.length).toBe(before + 1);
    expect(mails.at(-1).to).toBe('marcus@example.com');
  });
  it('carries the agenda into the card, the designed e-mail and the calendar file; the preview shows that e-mail', async () => {
    const body = { title: 'Roadmap review', at: inHours(50), duration_min: 60, invite: 'priya@example.com', agenda: '- Welcome\n2. Q1 results\n\n• Next steps <b>now</b>' };
    const pv = await t.api.post(`/api/team-chat/channels/${ch.id}/meetings/preview`, body);
    expect(pv.status).toBe(200);
    expect(pv.data.to).toEqual(['priya@example.com']);
    expect(pv.data.subject).toMatch(/^Invitation: Roadmap review – /);
    expect(pv.data.html).toContain('/email/meeting-invite.jpg');
    expect(pv.data.html).toContain('Join the meeting');
    expect(pv.data.html).toContain('Q1 results');
    expect(pv.data.html).toContain('Next steps &lt;b&gt;now&lt;/b&gt;');
    expect(pv.data.html).not.toContain('<b>now</b>');
    const before = mails.length;
    // the preview saves and sends nothing
    expect((await t.api.get(`/api/team-chat/channels/${ch.id}/messages`)).data.messages.some((m: any) => m.meta?.meeting?.title === 'Roadmap review')).toBe(false);
    const r = await t.api.post(`/api/team-chat/channels/${ch.id}/meetings/schedule`, body);
    expect(r.status).toBe(200);
    expect(r.data.agenda).toEqual(['Welcome', 'Q1 results', 'Next steps <b>now</b>']);
    const card = (await t.api.get(`/api/team-chat/channels/${ch.id}/messages`)).data.messages.at(-1);
    expect(card.meta.meeting.agenda).toEqual(['Welcome', 'Q1 results', 'Next steps <b>now</b>']);
    const mail = mails.at(-1);
    expect(mails.length).toBe(before + 1);
    expect(mail.html).toContain('Roadmap review');
    expect(mail.html).toContain('/app/join/');
    expect(mail.text).toContain('1. Welcome');
    expect(mail.text).toContain('3. Next steps <b>now</b>');
    expect(mail.attachments[0].content).toContain('Q1 results');
    // no company logo uploaded: the e-mail shows the company name, and the logo address answers 404
    const token = mail.text.match(/\/app\/join\/([\w-]+)/)[1];
    expect((await t.api.get(`/api/public/meet/${token}/host-logo`)).status).toBe(404);
  });
});
