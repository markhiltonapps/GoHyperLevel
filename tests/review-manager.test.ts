import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { G_CLIENT, createFake } from './oauth-fakes.js';
import { retry } from '../server/services/anthropic.js';
import { cleanDashes, decide, firstNameOf, hasComplaint, healthcareProblems, nextGapMs, qualityProblems } from '../server/services/review-rules.js';
import { requiredPermission } from '../server/core/permissions.js';

/**
 * Google review management (docs/reputation.md#google-review-management) against a fake Google and fake reviews:
 * star limits, no double posts, consent, healthcare mode, pause, Google errors, offboarding and that one customer
 * never sees another's reviews. Nothing here talks to a real listing.
 */

const AKEY = 'sk-ant-api03-testkey-abcdefghijklmnopqrstuvwxyz0123';
const GOOD = 'Hi Anna, thank you for the kind words about the tidy work. We are glad you enjoyed it and hope to see you again soon.';
let aiAnswer = GOOD;
const fakeAi = (async () =>
  new Response(
    JSON.stringify({ id: 'm1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: aiAnswer }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 } }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )) as unknown as typeof fetch;

let t: Awaited<ReturnType<typeof startTestApp>>;
let loc = '';
let other = '';
const fake = createFake();
const mails: { to: string; subject: string }[] = [];
const putReplies = () => fake.reqs.filter((r) => /\/reviews\/[^/]+\/reply$/.test(r.url) && r.method === 'PUT');
const row = (rid: string) => t.app.db.get<any>(`SELECT * FROM google_reviews WHERE review_key = ?`, `accounts/111/locations/222/reviews/${rid}`)!;
const logOf = (l = loc) => t.app.db.all<any>('SELECT action, source, detail FROM review_reply_log WHERE location_id = ? ORDER BY created_at, rowid', l);
const settings = (l = loc) => t.app.db.get<any>('SELECT * FROM review_mgmt_settings WHERE location_id = ?', l)!;
const now = () => new Date(Date.now() + 1000).toISOString();
const gReview = (id: string, stars: 'ONE' | 'TWO' | 'THREE' | 'FOUR' | 'FIVE', comment: string, name = 'Anna Alt') => ({
  name: `accounts/111/locations/222/reviews/${id}`,
  reviewId: id,
  reviewer: { displayName: name },
  starRating: stars,
  comment,
  createTime: now(),
  updateTime: now(),
});
/** New reviews arrive with the daily sync; the event handlers draft and route them. */
const arrive = async (...list: any[]) => {
  fake.g.reviews.push(...list);
  expect((await t.api.post('/api/google-reviews/sync')).status).toBe(200);
  await t.app.events.flush();
  await new Promise((r) => setTimeout(r, 20));
};
/** One pass of the posting job, ignoring the gap between replies. */
const job = async () => {
  t.app.db.run('UPDATE review_mgmt_settings SET next_post_at = NULL');
  await t.app.services.reviewManager.runJob();
};
const login = async (email: string) => {
  t.api.clearCookie();
  expect((await t.api.post('/api/auth/login', { email, password: 'geheim123' })).status).toBe(200);
};
const asAgency = async () => {
  await login('chef@example.com');
  t.api.setLocation(loc);
};
const consent = (auto: boolean) => t.api.post('/api/google-reviews/consent', { agree: true, auto, name: 'Olivia Owner', email: 'owner@example.com', note: 'Service agreement of 1 Dec, section 4' });

beforeAll(async () => {
  retry.ms = 1;
  t = await startTestApp();
  t.app.services.oauthFetch = fake.fetch;
  t.app.services.aiFetch = fakeAi;
  t.app.services.reviewMailer = (_loc: any, m: { to: string; subject: string }) => void mails.push(m);
  t.app.services.mailer = undefined;
  await t.setup();
  loc = t.api.location;
  await t.api.put('/api/ai/settings', { enabled: true, api_key: AKEY });
  await t.api.put('/api/agency/oauth', { google: G_CLIENT });
  const r = await t.api.post('/api/oauth/start', { provider: 'google', purpose: 'business', location_id: loc });
  const f = fake.authorize(r.data.url);
  await t.api.get(`/oauth/google/callback?code=${f.code}&state=${encodeURIComponent(f.state)}`);
  fake.g.reviews = [{ ...gReview('OLD', 'FIVE', 'Lovely'), createTime: new Date(Date.now() - 400 * 864e5).toISOString() }];
  expect((await t.api.put('/api/google-reviews/business', { account: 'accounts/111', location: 'locations/222' })).status).toBe(200);
  other = (await t.api.post('/api/locations', { name: 'Other Customer' })).data.id;
  await t.api.post('/api/users', { email: 'kunde@example.com', name: 'Kim Kunde', password: 'geheim123', role: 'member', locations: [loc], permissions: ['reviews', 'settings'] });
  await t.api.post('/api/users', { email: 'other@example.com', name: 'Otto Other', password: 'geheim123', role: 'member', locations: [other], permissions: ['reviews', 'settings'] });
});
afterAll(() => t.close());
beforeEach(() => {
  aiAnswer = GOOD;
});

describe('rules (pure)', () => {
  const base = { mode: 'auto' as const, rating: 5, text: 'Great job', healthcare: false, consent: { reply: true, auto: true }, hasReply: false };
  it('auto-posts only 4–5 stars without criticism, with consent and outside healthcare mode', () => {
    expect(decide(base)).toEqual({ route: 'auto', reason: 'ok' });
    for (const rating of [1, 2, 3]) expect(decide({ ...base, rating }).route).toBe('approve');
    expect(decide({ ...base, rating: 4, text: 'Nice work but the wait was long' })).toEqual({ route: 'approve', reason: 'complaint' });
    expect(decide({ ...base, healthcare: true }).reason).toBe('healthcare');
    expect(decide({ ...base, consent: { reply: true, auto: false } }).reason).toBe('no_auto_consent');
    expect(decide({ ...base, hasReply: true }).route).toBe('none');
    expect(decide({ ...base, mode: 'approve' }).route).toBe('approve');
    expect(decide({ ...base, mode: 'draft' }).route).toBe('draft');
    expect(decide({ ...base, mode: 'off' }).route).toBe('none');
  });
  it('spots criticism, healthcare words, bad drafts and real first names', () => {
    expect(hasComplaint('Super, aber leider zu spät')).toBe(true);
    expect(hasComplaint('Amazing team, highly recommend')).toBe(false);
    expect(healthcareProblems('Thanks for visiting Dr. Smith for your treatment', 'en').length).toBeGreaterThan(0);
    expect(healthcareProblems('Thank you for your kind words. We appreciate it.', 'en')).toEqual([]);
    expect(qualityProblems('Thanks.', '')).toContain('sentences');
    expect(qualityProblems('Thanks — great. See https://x.example soon.', '')).toEqual(expect.arrayContaining(['dash', 'link']));
    expect(cleanDashes('Thanks — great')).not.toMatch(/[—–]/);
    expect(firstNameOf('Anna Alt')).toBe('Anna');
    expect(firstNameOf('J.')).toBe('');
    const gap = nextGapMs(2, 3, 0.5);
    expect(gap).toBeGreaterThanOrEqual(120_000);
    expect(gap).toBeLessThanOrEqual(180_000);
  });
  it('maps the routes to permission areas', () => {
    expect(requiredPermission('PUT', '/api/google-reviews/management')).toBe('settings');
    expect(requiredPermission('POST', '/api/google-reviews/consent')).toBe('settings');
    expect(requiredPermission('POST', '/api/google-reviews/offboard')).toBe('settings');
    expect(requiredPermission('POST', '/api/google-reviews/abc/approve')).toBe('reviews');
  });
});

describe('review management', () => {
  it('moves existing sub-accounts into their old mode – nothing auto-posts after the update', async () => {
    // The test install started without automatic drafts, so its sub-accounts are "off"; new ones start at "approve".
    expect(t.app.services.reviewManager.settingsOf(other).mode).toBe('approve');
    const m = (await t.api.get('/api/google-reviews/management')).data;
    expect(['off', 'approve']).toContain(m.mode);
    expect(m.consent).toEqual({ reply: false, auto: false });
    expect(m.consent_text.auto).toMatch(/automati/i);
  });

  it('refuses auto mode and agency posts without the owner’s consent', async () => {
    expect((await t.api.put('/api/google-reviews/management', { mode: 'auto' })).status).toBe(409);
    expect((await t.api.put('/api/google-reviews/management', { mode: 'approve' })).status).toBe(200);
    await arrive(gReview('R1', 'FIVE', 'Fantastic painters, very tidy'));
    expect(row('R1')).toMatchObject({ queue_status: 'waiting', reply_draft: GOOD });
    const r = await t.api.post(`/api/google-reviews/${row('R1').id}/approve`, {});
    expect(r.status).toBe(409);
    expect(r.data.error).toMatch(/Zustimmung/);
    expect(putReplies()).toHaveLength(0);
    // Agency staff typing a reply by hand need consent too.
    expect((await t.api.post(`/api/google-reviews/${row('R1').id}/reply`, { comment: 'Thanks a lot. See you soon.' })).status).toBe(409);
    // Written consent needs name, e-mail and where it is kept.
    expect((await t.api.post('/api/google-reviews/consent', { agree: true, name: 'Olivia Owner' })).status).toBe(400);
    expect((await t.api.post('/api/google-reviews/consent', { agree: true, name: 'O', email: 'owner@example.com' })).status).toBe(400);
  });

  it('a customer login records its own consent and approves its own drafts', async () => {
    await login('kunde@example.com');
    t.api.setLocation(loc);
    const c = await t.api.post('/api/google-reviews/consent', { agree: true });
    expect(c.status).toBe(200);
    expect(c.data.consent).toMatchObject({ reply: true, auto: false, method: 'in_app', granted_by_name: 'Kim Kunde' });
    expect(t.app.db.get<any>('SELECT wording FROM review_consents WHERE location_id = ? AND revoked_at IS NULL', loc)!.wording).toMatch(/Testfirma/);
    // A customer may pause but not change the mode.
    expect((await t.api.put('/api/google-reviews/management', { mode: 'auto' })).status).toBe(403);
    const r = await t.api.post(`/api/google-reviews/${row('R1').id}/approve`, { text: 'Thank you, Anna — we loved working with you. Hope to see you again.' });
    expect(r.status).toBe(200);
    expect(r.data.reply_text).toBe('Thank you, Anna, we loved working with you. Hope to see you again.');
    expect(putReplies()).toHaveLength(1);
    expect(row('R1')).toMatchObject({ queue_status: '', post_state: '' });
    expect(logOf().at(-1)).toMatchObject({ action: 'posted', source: 'approved' });
  });

  it('one customer never sees or touches another customer’s reviews', async () => {
    await login('other@example.com');
    t.api.setLocation(other);
    expect((await t.api.get('/api/google-reviews/queue')).data).toEqual([]);
    expect((await t.api.post(`/api/google-reviews/${row('R1').id}/approve`, {})).status).toBe(404);
    expect((await t.api.post(`/api/google-reviews/${row('R1').id}/skip`, {})).status).toBe(404);
    t.api.setLocation(loc);
    expect((await t.api.get('/api/google-reviews/queue')).status).toBe(403);
    expect((await t.api.get('/api/google-reviews/report')).status).toBe(403);
    expect((await t.api.get('/api/agency/review-queue')).status).toBe(403);
    expect((await t.api.get('/api/agency/review-setup')).status).toBe(403);
    expect((await t.api.post(`/api/agency/review-queue/${row('R1').id}/skip`, {})).status).toBe(403);
    await asAgency();
  });

  it('auto-posts 4–5 stars one at a time, never 1–3 stars or criticism, never twice', async () => {
    expect((await consent(true)).data.consent).toMatchObject({ reply: true, auto: true, method: 'written' });
    expect((await t.api.put('/api/google-reviews/management', { mode: 'auto', run_cap: 2 })).status).toBe(200);
    await arrive(
      gReview('A1', 'FIVE', 'Wonderful work on our kitchen', 'Bea Brown'),
      gReview('A2', 'FOUR', 'Good result but they arrived late', 'Carl Cole'),
      gReview('A3', 'TWO', 'Paint on the floor', 'Dora Dunn'),
      gReview('A4', 'FIVE', 'Great!', 'Eve East'),
      gReview('A5', 'FOUR', 'Very friendly crew', 'Finn Fox'),
    );
    expect(row('A1').queue_status).toBe('auto');
    expect(row('A2')).toMatchObject({ queue_status: 'waiting', queue_reason: 'complaint' });
    expect(row('A3')).toMatchObject({ queue_status: 'waiting', queue_reason: 'low_rating' });
    // The low-star review reached the agency.
    expect(mails.some((m) => m.to === 'chef@example.com' && /2★/.test(m.subject))).toBe(true);
    const before = putReplies().length;
    await t.app.services.reviewManager.runJob();
    expect(putReplies().length).toBe(before + 1);
    // The gap: the next run waits.
    await t.app.services.reviewManager.runJob();
    expect(putReplies().length).toBe(before + 1);
    expect(Date.parse(settings().next_post_at)).toBeGreaterThan(Date.now() + 100_000);
    await job();
    expect(putReplies().length).toBe(before + 2);
    // Cap of 2 per run reached.
    await job();
    expect(putReplies().length).toBe(before + 2);
    expect(putReplies().map((r) => r.url)).not.toEqual(expect.arrayContaining([expect.stringMatching(/A2|A3/)]));
    t.app.db.run(`UPDATE review_mgmt_settings SET run_started_at = ?`, new Date(Date.now() - 2 * 864e5).toISOString());
    // Someone answered A5 on Google meanwhile: skipped, not posted again.
    fake.g.reviews.find((x) => x.reviewId === 'A5').reviewReply = { comment: 'Thanks!', updateTime: now() };
    const left = ['A1', 'A4', 'A5'].filter((k) => row(k).queue_status === 'auto');
    for (let i = 0; i < 3; i++) await job();
    expect(putReplies().filter((r) => /A5/.test(r.url))).toHaveLength(0);
    for (const k of ['A1', 'A4', 'A5']) expect(row(k).reply_text).not.toBe('');
    expect(left.length).toBeGreaterThan(0);
    expect(logOf().filter((l) => l.action === 'posted' && l.source === 'auto')).toHaveLength(2);
    await t.api.put('/api/google-reviews/management', { run_cap: 10 });
  });

  it('re-checks the stars on Google right before posting', async () => {
    await arrive(gReview('B1', 'FIVE', 'Spotless job', 'Gil Gray'));
    expect(row('B1').queue_status).toBe('auto');
    fake.g.reviews.find((x) => x.reviewId === 'B1').starRating = 'TWO';
    const before = putReplies().length;
    await job();
    expect(putReplies().length).toBe(before);
    expect(row('B1')).toMatchObject({ queue_status: 'waiting', queue_reason: 'low_rating', rating: 2 });
  });

  it('sends a draft that breaks the quality rules to approval instead', async () => {
    aiAnswer = 'Thanks!';
    await arrive(gReview('Q1', 'FIVE', 'Super crew', 'Hal Hart'));
    const before = putReplies().length;
    await job();
    expect(putReplies().length).toBe(before);
    expect(row('Q1')).toMatchObject({ queue_status: 'waiting', queue_reason: 'quality:sentences' });
  });

  it('pausing one customer or all customers stops automatic posts but not approvals', async () => {
    await arrive(gReview('P1', 'FIVE', 'Excellent', 'Ivy Inge'));
    await login('kunde@example.com');
    t.api.setLocation(loc);
    expect((await t.api.put('/api/google-reviews/management', { paused: true })).data.paused).toBe(true);
    // Only the agency resumes.
    expect((await t.api.put('/api/google-reviews/management', { paused: false })).status).toBe(403);
    await asAgency();
    const before = putReplies().length;
    await job();
    expect(putReplies().length).toBe(before);
    expect((await t.api.put('/api/google-reviews/management', { paused: false })).data.paused).toBe(false);
    expect((await t.api.put('/api/agency/review-setup', { paused_all: true })).data.paused_all).toBe(true);
    await job();
    expect(putReplies().length).toBe(before);
    // Approving by hand still works while paused.
    const q = (await t.api.get('/api/google-reviews/queue')).data;
    expect(q.find((x: any) => x.id === row('B1').id)).toBeTruthy();
    expect((await t.api.post(`/api/google-reviews/${row('B1').id}/approve`, { text: 'Thank you for the feedback, Gil. We would like to hear more, please get in touch with us directly.' })).status).toBe(200);
    expect(putReplies().length).toBe(before + 1);
    await t.api.put('/api/agency/review-setup', { paused_all: false });
    await job();
    expect(putReplies().length).toBe(before + 2);
    expect(row('P1').reply_text).not.toBe('');
  });

  it('stops the customer on a Google error and alerts the agency', async () => {
    await arrive(gReview('E1', 'FIVE', 'Brilliant', 'Jon Jay'));
    fake.g.replyFail.push(429);
    mails.length = 0;
    await job();
    const s = settings();
    expect(s.stopped_reason).toBe('rate_limit');
    expect(row('E1')).toMatchObject({ reply_text: '', post_state: '' });
    expect(mails.some((m) => m.to === 'chef@example.com' && /stopped|gestoppt/.test(m.subject))).toBe(true);
    const before = putReplies().length;
    await job();
    expect(putReplies().length).toBe(before);
    // Only the agency resumes.
    await login('kunde@example.com');
    t.api.setLocation(loc);
    expect((await t.api.put('/api/google-reviews/management', { resume: true })).status).toBe(403);
    await asAgency();
    expect((await t.api.put('/api/google-reviews/management', { resume: true })).data.stopped_reason).toBe('');
    await job();
    expect(row('E1').reply_text).not.toBe('');
  });

  it('after an unclear answer asks Google first and never posts twice', async () => {
    await arrive(gReview('L1', 'FIVE', 'Top service', 'Kai Kim'));
    fake.g.replyFail.push('lost');
    await job();
    expect(settings().stopped_reason).toBe('unclear');
    expect(row('L1')).toMatchObject({ reply_text: '', post_state: 'pending' });
    await t.api.put('/api/google-reviews/management', { resume: true });
    const before = putReplies().length;
    await job();
    // Google already had the reply: counted, not sent again.
    expect(putReplies().length).toBe(before);
    expect(row('L1')).toMatchObject({ post_state: '', queue_status: '' });
    expect(row('L1').reply_text).not.toBe('');
    expect(logOf().at(-1)).toMatchObject({ action: 'posted', detail: 'confirmed_after_check' });
  });

  it('a 500 from Google stops the run; an approval reports the error', async () => {
    await arrive(gReview('S1', 'FIVE', 'Fine work', 'Lia Lee'));
    fake.g.replyFail.push(500);
    await job();
    expect(settings().stopped_reason).toBe('unclear');
    await t.api.put('/api/google-reviews/management', { resume: true, mode: 'approve' });
    expect(row('S1').queue_status).toBe('waiting');
    fake.g.replyFail.push(503);
    const r = await t.api.post(`/api/google-reviews/${row('S1').id}/approve`, {});
    expect(r.status).toBe(502);
    expect(row('S1').reply_text).toBe('');
  });

  it('healthcare mode: no auto-posting, no patient words – also when typed by hand', async () => {
    expect((await t.api.put('/api/google-reviews/management', { healthcare: true, mode: 'auto' })).status).toBe(409);
    expect((await t.api.put('/api/google-reviews/management', { healthcare: true })).data).toMatchObject({ healthcare: true, mode: 'approve' });
    await arrive(gReview('H1', 'FIVE', 'Dr. Lee fixed my tooth, great visit', 'Mo Moss'));
    expect(row('H1').queue_status).toBe('waiting');
    const bad = await t.api.post(`/api/google-reviews/${row('H1').id}/approve`, { text: 'Thank you for your visit, Mo. We are glad the treatment went well.' });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toMatch(/Gesundheitsmodus/);
    expect((await t.api.post(`/api/google-reviews/${row('H1').id}/reply`, { comment: 'Glad your appointment went well.' })).status).toBe(400);
    const ok = await t.api.post(`/api/google-reviews/${row('H1').id}/approve`, { text: 'Thank you for taking the time to share your feedback. We appreciate it and invite you to contact our office directly anytime.' });
    expect(ok.status).toBe(200);
    await t.api.put('/api/google-reviews/management', { healthcare: false });
  });

  it('shows the agency queue, the report and the setup checklist', async () => {
    const q = (await t.api.get('/api/agency/review-queue')).data;
    expect(q.length).toBeGreaterThan(0);
    expect(q[0]).toMatchObject({ location_name: 'Testfirma' });
    // The agency works the queue from any sub-account.
    t.api.setLocation(other);
    const first = q.find((x: any) => x.id === row('A2').id);
    expect((await t.api.post(`/api/agency/review-queue/${first.id}/approve`, { text: 'Thank you for the honest feedback, Carl. We would love to hear more, please contact us directly.' })).status).toBe(200);
    expect(row('A2').reply_text).toMatch(/^Thank you for the honest feedback/);
    expect((await t.api.post(`/api/agency/review-queue/${row('A3').id}/skip`, {})).data).toEqual({ ok: true });
    expect(row('A3').queue_status).toBe('skipped');
    t.api.setLocation(loc);
    const rep = (await t.api.get('/api/google-reviews/report')).data;
    expect(rep).toMatchObject({ days: 30 });
    expect(rep.replies_posted).toBeGreaterThanOrEqual(5);
    expect(rep.low_star_reviews).toBeGreaterThanOrEqual(1);
    expect(rep.errors).toBeGreaterThanOrEqual(2);
    const setup = (await t.api.get('/api/agency/review-setup')).data;
    expect(setup).toMatchObject({ oauth_configured: true, google_notice: 'https://support.google.com/business/answer/7163406' });
    expect(setup.redirect_uris[0]).toMatch(/\/oauth\/google\/callback$/);
    expect(setup.customers.find((c: any) => c.location_id === loc)).toMatchObject({ connected: true, ready: true });
    expect((await t.api.put('/api/agency/review-setup', { notice_url: 'http://x.example' })).status).toBe(400);
    expect((await t.api.put('/api/agency/review-setup', { notice_url: 'https://agency.example/google-notice', consent_screen_published: true })).data).toMatchObject({ notice_url: 'https://agency.example/google-notice', consent_screen_published: true });
  });

  it('detects missing API approval (quota 0)', async () => {
    fake.g.gbpNoQuota = true;
    await t.api.post('/api/google-reviews/sync');
    fake.g.gbpNoQuota = false;
    expect((await t.api.get('/api/agency/review-setup')).data.api_access).toBe('denied');
    await t.api.post('/api/google-reviews/sync');
  });

  it('forgets Business Profile content Google has not refreshed for 30 days', async () => {
    const stale = new Date(Date.now() - 31 * 864e5).toISOString();
    t.app.db.run(`UPDATE google_reviews SET fetched_at = ? WHERE review_key LIKE '%/OLD'`, stale);
    fake.g.reviews = fake.g.reviews.filter((x) => x.reviewId !== 'OLD');
    t.app.services.reviewManager.purge();
    expect(t.app.db.get(`SELECT id FROM google_reviews WHERE review_key LIKE '%/OLD'`)).toBeUndefined();
    expect(row('A1')).toBeTruthy();
  });

  it('disconnecting stops everything, revokes the Google sign-in and forgets the reviews', async () => {
    expect((await t.api.post('/api/google-reviews/offboard', {})).status).toBe(400);
    const r = await t.api.post('/api/google-reviews/offboard', { confirm: true });
    expect(r.data).toMatchObject({ ok: true, had_connection: true, account_email: 'owner@example.com' });
    expect(fake.reqs.some((x) => /revoke/.test(x.url))).toBe(true);
    expect(t.app.db.get(`SELECT id FROM oauth_connections WHERE location_id = ? AND purpose = 'business'`, loc)).toBeUndefined();
    expect(t.app.db.get(`SELECT COUNT(*) n FROM google_reviews WHERE location_id = ?`, loc)).toEqual({ n: 0 });
    expect(settings()).toMatchObject({ mode: 'off', paused: 1 });
    expect((await t.api.get('/api/google-reviews/management')).data.consent.reply).toBe(false);
    expect(logOf().at(-1)).toMatchObject({ action: 'offboarded' });
  });
});
