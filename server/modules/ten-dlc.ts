import type { Module } from '../core/app.js';
import { HttpError, bad, str } from '../core/http.js';
import { id, now } from '../core/util.js';
import { parseJson } from '../core/db.js';
import { telephonyConfig, twilioRequest } from './telephony.js';
import {
  type TenDlcData,
  EMPTY_DATA,
  businessAttributes,
  campaignParams,
  checkData,
  cleanData,
  isTenDlcNumber,
  messagingAttributes,
  repAttributes,
  suggestTexts,
} from '../services/ten-dlc.js';

/**
 * 10DLC texting registration per sub-account (Anrufe → SMS-Registrierung). Without it, US carriers block or filter texts from
 * local (10-digit) numbers. The form, its checks and ready-made texts are in services/ten-dlc.ts; this module keeps one
 * registration per sub-account and walks Twilio's ISV steps with the sub-account's own Twilio credentials:
 *   brand:    Secondary Customer Profile (business, representative, address) → assign the agency's Primary Customer Profile →
 *             evaluate → submit; TrustProduct (A2P messaging profile) → evaluate → submit; BrandRegistration (TCR, Twilio fee).
 *   campaign: Messaging Service → UsAppToPerson campaign (Twilio fee) → the sub-account's US numbers join the service.
 * Each step stores the SID it made, so a failed step resumes where it stopped instead of creating everything again. Nothing is
 * sent to Twilio without `confirm: true` (the fee warning in the app); status is read from Twilio on "Status prüfen".
 * A business that registered in the Twilio Console itself enters its Messaging Service (and brand) SID instead and still gets
 * status and number linking here. Docs: docs/ten-dlc.md.
 */

const CUSTOMER_PROFILE_POLICY = 'RNdfbf3fae0e1107f8aded0e7cead80bf5';
const A2P_TRUST_POLICY = 'RNb0d4771c2c98518d916a3d4cd70a8f8b';
const ACCOUNT_SID = /^AC[0-9a-f]{32}$/;
const BU_SID = /^BU[0-9a-f]{32}$/;
const BN_SID = /^BN[0-9a-f]{32}$/;
const MG_SID = /^MG[0-9a-f]{32}$/;
const QE_SID = /^QE[0-9a-f]{32}$/;
const AGENCY_KEY = 'ten_dlc';
const TH = 'https://trusthub.twilio.com/v1';
const MS = 'https://messaging.twilio.com/v1';

export const CAMPAIGN_FIELDS: (keyof TenDlcData)[] = ['usecase', 'description', 'message_flow', 'samples', 'has_links', 'has_phone', 'opt_in_keywords', 'opt_in_message', 'opt_out_keywords', 'opt_out_message', 'help_keywords', 'help_message', 'privacy_url', 'terms_url'];

/** The steps of the two submissions, in order; the stored SIDs (sids[step]) say which ones are done. */
export const BRAND_STEPS = ['profile', 'business', 'business_link', 'rep', 'rep_link', 'address', 'document', 'document_link', 'primary_link', 'profile_eval', 'profile_submit', 'trust', 'messaging', 'messaging_link', 'trust_profile_link', 'trust_eval', 'trust_submit', 'brand'] as const;
export const CAMPAIGN_STEPS = ['service', 'campaign', 'numbers'] as const;

export type TenDlcStatus = 'draft' | 'error' | 'brand_pending' | 'brand_failed' | 'brand_approved' | 'campaign_pending' | 'campaign_failed' | 'approved';

interface Row {
  id: string;
  location_id: string;
  data: TenDlcData;
  status: TenDlcStatus;
  sids: Record<string, any>;
  brand_status: string;
  campaign_status: string;
  error: string;
  failure: string;
  log: { at: string; code: string; detail?: string }[];
  submitted_at: string | null;
  checked_at: string | null;
  linked_existing: number;
}

interface AgencyTenDlc {
  primary_profile_sid: string;
  email: string;
}

export const tenDlcModule: Module = {
  name: 'ten-dlc',
  migrations: [
    [
      '001-init',
      `
      CREATE TABLE ten_dlc_registrations (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL UNIQUE REFERENCES locations(id) ON DELETE CASCADE,
        data TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'draft', sids TEXT NOT NULL DEFAULT '{}',
        brand_status TEXT NOT NULL DEFAULT '', campaign_status TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
        failure TEXT NOT NULL DEFAULT '', log TEXT NOT NULL DEFAULT '[]', linked_existing INTEGER NOT NULL DEFAULT 0,
        submitted_at TEXT, checked_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      `,
    ],
  ],
  register(app) {
    const { db, router } = app;
    const running = new Set<string>();

    const agency = (): AgencyTenDlc => {
      let v: any = {};
      try {
        v = JSON.parse(db.get<{ value: string }>('SELECT value FROM agency_settings WHERE key = ?', AGENCY_KEY)?.value ?? '{}');
      } catch {
        v = {};
      }
      return { primary_profile_sid: String(v.primary_profile_sid ?? ''), email: String(v.email ?? '') };
    };

    /** The sub-account's registration; a new one starts from the company settings (name, website). */
    const load = (loc: string): Row => {
      const r = parseJson(db.get<any>('SELECT * FROM ten_dlc_registrations WHERE location_id = ?', loc), ['data', 'sids', 'log']);
      if (r) return { ...r, data: cleanData(r.data) };
      const l = db.get<{ name: string; website: string | null }>('SELECT name, website FROM locations WHERE id = ?', loc);
      const website = (l?.website ?? '').trim();
      const data = cleanData({ business_name: l?.name ?? '', website_url: website && !/^https?:\/\//.test(website) ? `https://${website}` : website });
      const row: Row = { id: id(), location_id: loc, data, status: 'draft', sids: {}, brand_status: '', campaign_status: '', error: '', failure: '', log: [], submitted_at: null, checked_at: null, linked_existing: 0 };
      db.insert('ten_dlc_registrations', { ...row, created_at: now(), updated_at: now() });
      return row;
    };
    const save = (r: Row, patch: Partial<Row>) => {
      Object.assign(r, patch);
      const cols = Object.keys(patch);
      const val = (k: string) => {
        const v = (r as any)[k];
        return typeof v === 'object' && v !== null ? JSON.stringify(v) : v;
      };
      db.run(`UPDATE ten_dlc_registrations SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...cols.map(val), now(), r.id);
    };
    /** An entry of the activity list; the web app words each code (LOG in web/src/pages/TenDlc.tsx), `detail` is Twilio's text or a number. */
    const note = (r: Row, code: string, detail = '') => save(r, { log: [...r.log, { at: now(), code, ...(detail ? { detail } : {}) }].slice(-60) });

    /** Twilio's v1 APIs (Trust Hub, Messaging): the same fetch as the rest of the telephony, swappable in tests. */
    const v1 = async (loc: string, method: string, url: string, params?: [string, string][]) => {
      const cfg = telephonyConfig(app, loc);
      if (!ACCOUNT_SID.test(cfg.accountSid) || !cfg.token) throw bad('Twilio-Zugangsdaten fehlen (Einstellungen → Telefonie)');
      const fetcher: typeof fetch = app.services.twilioFetch ?? fetch;
      const r = await fetcher(url, {
        method,
        headers: {
          authorization: `Basic ${Buffer.from(`${cfg.accountSid}:${cfg.token}`).toString('base64')}`,
          ...(params ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
        },
        body: params ? new URLSearchParams(params).toString() : undefined,
        signal: AbortSignal.timeout(20_000),
      });
      const j: any = r.status === 204 ? {} : await r.json().catch(() => ({}));
      if (!r.ok) throw new HttpError(502, `Twilio: ${j.message || `Fehler ${r.status}`}`, { twilio_code: j.code ?? null });
      return j;
    };

    /** The sub-account's numbers and whether each can join a campaign (US/Canadian local numbers), from the settings and Anrufe → Nummern. */
    const numbersOf = (loc: string) => {
      const out = new Map<string, string>();
      for (const n of telephonyConfig(app, loc).numbers) out.set(n, '');
      try {
        for (const r of db.all<{ number: string; sid: string }>(`SELECT number, sid FROM phone_numbers WHERE location_id = ? AND status = 'active'`, loc)) out.set(r.number, r.sid || out.get(r.number) || '');
      } catch {
        /* the numbers module is not loaded */
      }
      return [...out].map(([number, sid]) => ({ number, sid, eligible: isTenDlcNumber(number) }));
    };

    /** What Twilio's evaluation found missing, in one line. */
    const failText = (j: any) =>
      (Array.isArray(j?.results) ? j.results : [])
        .flatMap((x: any) =>
          [...(Array.isArray(x.fields) ? x.fields : []), ...(Array.isArray(x.invalid) ? x.invalid : [])]
            .filter((f: any) => f && f.passed !== true)
            .map((f: any) => `${x.friendly_name ?? x.object_type ?? ''}: ${f.friendly_name ?? f.object_field ?? ''} ${f.failure_reason ?? ''}`.trim()),
        )
        .slice(0, 6)
        .join('; ');

    /** Puts every eligible number of the sub-account into the Messaging Service (numbers already in it are kept). */
    const linkNumbers = async (r: Row): Promise<string[]> => {
      const loc = r.location_id;
      const cfg = telephonyConfig(app, loc);
      const done: string[] = Array.isArray(r.sids.numbers) ? [...r.sids.numbers] : [];
      for (const n of numbersOf(loc).filter((x) => x.eligible && !done.includes(x.number))) {
        let sid = n.sid;
        if (!sid) sid = (await twilioRequest(app, cfg, 'GET', `/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(n.number)}`)).incoming_phone_numbers?.[0]?.sid ?? '';
        if (!sid) {
          note(r, 'number_missing', n.number);
          continue;
        }
        try {
          await v1(loc, 'POST', `${MS}/Services/${r.sids.service}/PhoneNumbers`, [['PhoneNumberSid', sid]]);
        } catch (e: any) {
          // 21710: the number is already in this service; anything else (in another service, not SMS-capable) is noted and skipped.
          if (e?.data?.twilio_code !== 21710) {
            note(r, 'number_failed', `${n.number}: ${e.message}`);
            continue;
          }
        }
        done.push(n.number);
      }
      return done;
    };

    /** One brand or campaign step: makes the Twilio resource and returns what to store under sids[step]. */
    const runStep = async (r: Row, step: string): Promise<any> => {
      const d = r.data;
      const loc = r.location_id;
      const s = r.sids;
      const ag = agency();
      const name = d.business_name;
      switch (step) {
        case 'profile':
          return (await v1(loc, 'POST', `${TH}/CustomerProfiles`, [['FriendlyName', `${name} - Secondary Customer Profile`], ['Email', ag.email], ['PolicySid', CUSTOMER_PROFILE_POLICY]])).sid;
        case 'business':
          return (await v1(loc, 'POST', `${TH}/EndUsers`, [['FriendlyName', `${name} - Business Information`], ['Type', 'customer_profile_business_information'], ['Attributes', JSON.stringify(businessAttributes(d))]])).sid;
        case 'rep':
          return (await v1(loc, 'POST', `${TH}/EndUsers`, [['FriendlyName', `${name} - Authorized Representative 1`], ['Type', 'authorized_representative_1'], ['Attributes', JSON.stringify(repAttributes(d))]])).sid;
        case 'address': {
          const p: [string, string][] = [['FriendlyName', `${name} - Address`], ['CustomerName', name], ['Street', d.street], ['City', d.city], ['Region', d.region], ['PostalCode', d.postal_code], ['IsoCountry', d.iso_country || 'US']];
          if (d.street_secondary) p.push(['StreetSecondary', d.street_secondary]);
          return (await twilioRequest(app, telephonyConfig(app, loc), 'POST', '/Addresses.json', p)).sid;
        }
        case 'document':
          return (await v1(loc, 'POST', `${TH}/SupportingDocuments`, [['FriendlyName', `${name} - Address`], ['Type', 'customer_profile_address'], ['Attributes', JSON.stringify({ address_sids: s.address })]])).sid;
        case 'business_link':
        case 'rep_link':
        case 'document_link':
        case 'primary_link': {
          const obj = step === 'primary_link' ? ag.primary_profile_sid : s[step.replace('_link', '')];
          return (await v1(loc, 'POST', `${TH}/CustomerProfiles/${s.profile}/EntityAssignments`, [['ObjectSid', obj]])).sid;
        }
        case 'profile_eval': {
          const j = await v1(loc, 'POST', `${TH}/CustomerProfiles/${s.profile}/Evaluations`, [['PolicySid', CUSTOMER_PROFILE_POLICY]]);
          if (j.status !== 'compliant') throw new HttpError(422, `Twilio hat das Kundenprofil geprüft und Angaben bemängelt: ${failText(j) || j.status}`);
          return j.sid || 'compliant';
        }
        case 'profile_submit':
          return (await v1(loc, 'POST', `${TH}/CustomerProfiles/${s.profile}`, [['Status', 'pending-review']])).status || 'pending-review';
        case 'trust':
          return (await v1(loc, 'POST', `${TH}/TrustProducts`, [['FriendlyName', `${name} - A2P Trust Product`], ['Email', ag.email], ['PolicySid', A2P_TRUST_POLICY]])).sid;
        case 'messaging':
          return (await v1(loc, 'POST', `${TH}/EndUsers`, [['FriendlyName', `${name} - Messaging Profile`], ['Type', 'us_a2p_messaging_profile_information'], ['Attributes', JSON.stringify(messagingAttributes(d))]])).sid;
        case 'messaging_link':
        case 'trust_profile_link':
          return (await v1(loc, 'POST', `${TH}/TrustProducts/${s.trust}/EntityAssignments`, [['ObjectSid', step === 'messaging_link' ? s.messaging : s.profile]])).sid;
        case 'trust_eval': {
          const j = await v1(loc, 'POST', `${TH}/TrustProducts/${s.trust}/Evaluations`, [['PolicySid', A2P_TRUST_POLICY]]);
          if (j.status !== 'compliant') throw new HttpError(422, `Twilio hat das A2P-Profil geprüft und Angaben bemängelt: ${failText(j) || j.status}`);
          return j.sid || 'compliant';
        }
        case 'trust_submit':
          return (await v1(loc, 'POST', `${TH}/TrustProducts/${s.trust}`, [['Status', 'pending-review']])).status || 'pending-review';
        case 'brand': {
          const p: [string, string][] = [['CustomerProfileBundleSid', s.profile], ['A2PProfileBundleSid', s.trust]];
          if (d.low_volume) p.push(['SkipAutomaticSecVet', 'true']);
          const j = await v1(loc, 'POST', `${MS}/a2p/BrandRegistrations`, p);
          save(r, { brand_status: String(j.status ?? 'PENDING') });
          return j.sid;
        }
        case 'service':
          return (
            await v1(loc, 'POST', `${MS}/Services`, [
              ['FriendlyName', `${name} - A2P 10DLC`.slice(0, 64)],
              // Keeps each number's own SMS webhook (inbox, AI agent) after it joins the service.
              ['UseInboundWebhookOnNumber', 'true'],
            ])
          ).sid;
        case 'campaign': {
          const j = await v1(loc, 'POST', `${MS}/Services/${s.service}/Compliance/Usa2p`, campaignParams(d, s.brand));
          save(r, { campaign_status: String(j.campaign_status ?? 'IN_PROGRESS') });
          return j.sid;
        }
        case 'numbers':
          return linkNumbers(r);
      }
      throw new Error(`unknown step ${step}`);
    };

    const run = async (r: Row, steps: readonly string[]) => {
      if (running.has(r.location_id)) throw new HttpError(409, 'Die Registrierung läuft gerade');
      running.add(r.location_id);
      try {
        for (const step of steps) {
          if (step !== 'numbers' && r.sids[step]) continue;
          const value = await runStep(r, step);
          save(r, { sids: { ...r.sids, [step]: value } });
        }
        save(r, { error: '' });
      } catch (e: any) {
        save(r, { status: 'error', error: String(e?.message ?? e) });
        note(r, 'error', String(e?.message ?? e));
        throw e;
      } finally {
        running.delete(r.location_id);
      }
    };

    /** Reads brand and campaign status from Twilio and moves the registration on. */
    const refresh = async (r: Row) => {
      const loc = r.location_id;
      const patch: Partial<Row> = { checked_at: now() };
      if (BN_SID.test(r.sids.brand ?? '')) {
        const b = await v1(loc, 'GET', `${MS}/a2p/BrandRegistrations/${r.sids.brand}`);
        patch.brand_status = String(b.status ?? '');
        patch.failure = String(b.failure_reason ?? '');
        if (!r.sids.campaign && !r.linked_existing) {
          if (b.status === 'APPROVED') patch.status = 'brand_approved';
          else if (b.status === 'FAILED') patch.status = 'brand_failed';
          else if (r.status !== 'error') patch.status = 'brand_pending';
        }
      }
      if (MG_SID.test(r.sids.service ?? '') && QE_SID.test(r.sids.campaign ?? '')) {
        const c = await v1(loc, 'GET', `${MS}/Services/${r.sids.service}/Compliance/Usa2p/${r.sids.campaign}`);
        patch.campaign_status = String(c.campaign_status ?? '');
        if (c.campaign_status === 'VERIFIED') patch.status = 'approved';
        else if (c.campaign_status === 'FAILED') {
          patch.status = 'campaign_failed';
          patch.failure = (Array.isArray(c.errors) ? c.errors : []).map((x: any) => x.description || x.error_code).filter(Boolean).join('; ') || '';
        } else patch.status = 'campaign_pending';
      } else if (MG_SID.test(r.sids.service ?? '') && r.linked_existing) {
        // Registered in the Console: the service's campaign tells the status.
        const c = (await v1(loc, 'GET', `${MS}/Services/${r.sids.service}/Compliance/Usa2p`)).compliance?.[0];
        if (c) {
          patch.campaign_status = String(c.campaign_status ?? '');
          patch.status = c.campaign_status === 'VERIFIED' ? 'approved' : c.campaign_status === 'FAILED' ? 'campaign_failed' : 'campaign_pending';
        }
      }
      if (patch.status && patch.status !== r.status) note(r, 'status', patch.status);
      save(r, patch);
    };

    const out = (r: Row, ctx: { user?: { role?: string } }) => {
      const ag = agency();
      const cfg = telephonyConfig(app, r.location_id);
      return {
        data: r.data,
        status: r.status,
        brand_status: r.brand_status,
        campaign_status: r.campaign_status,
        error: r.error,
        failure: r.failure,
        issues: checkData(r.data),
        submitted_at: r.submitted_at,
        checked_at: r.checked_at,
        linked_existing: !!r.linked_existing,
        locked: { brand: !!r.sids.brand || !!r.linked_existing, campaign: !!r.sids.campaign || !!r.linked_existing },
        log: r.log.slice(-20).reverse(),
        sids: { profile: r.sids.profile ?? '', trust: r.sids.trust ?? '', brand: r.sids.brand ?? '', service: r.sids.service ?? '', campaign: r.sids.campaign ?? '', numbers: Array.isArray(r.sids.numbers) ? r.sids.numbers : [] },
        progress: { brand: { done: BRAND_STEPS.filter((s) => r.sids[s]).length, total: BRAND_STEPS.length }, campaign: { done: CAMPAIGN_STEPS.filter((s) => r.sids[s]).length, total: CAMPAIGN_STEPS.length } },
        numbers: numbersOf(r.location_id).map(({ number, eligible }) => ({ number, eligible })),
        ready: { twilio: ACCOUNT_SID.test(cfg.accountSid) && !!cfg.token, reseller: BU_SID.test(ag.primary_profile_sid) && !!ag.email },
        ...(ctx.user?.role === 'admin' ? { agency: ag } : {}),
      };
    };

    router.get('/api/ten-dlc', 'location', (ctx) => out(load(ctx.locationId), ctx));

    router.put('/api/ten-dlc', 'location', (ctx) => {
      const r = load(ctx.locationId);
      if (running.has(ctx.locationId)) throw new HttpError(409, 'Die Registrierung läuft gerade');
      if (r.sids.campaign || r.linked_existing) throw bad('Die Kampagne ist bei Twilio eingereicht; Änderungen gehen nur in der Twilio-Konsole');
      const next = cleanData(ctx.body?.data ?? {}, r.data);
      // After the brand went to Twilio, its details live there; only the campaign can still change here.
      if (r.sids.brand) for (const k of Object.keys(EMPTY_DATA) as (keyof TenDlcData)[]) if (!CAMPAIGN_FIELDS.includes(k)) (next as any)[k] = r.data[k];
      save(r, { data: next });
      return out(r, ctx);
    });

    router.post('/api/ten-dlc/suggest', 'location', (ctx) => {
      const r = load(ctx.locationId);
      const d = cleanData(ctx.body?.data ?? {}, r.data);
      return { data: { ...d, ...suggestTexts(d) } };
    });

    router.post('/api/ten-dlc/submit', 'location', async (ctx) => {
      if (ctx.body?.confirm !== true) throw bad('Bitte bestätige die Twilio-Gebühren');
      const r = load(ctx.locationId);
      if (r.linked_existing) throw bad('Diese Registrierung wurde in der Twilio-Konsole angelegt');
      if (r.sids.brand) throw bad('Die Marke ist schon bei Twilio eingereicht');
      const ag = agency();
      if (!BU_SID.test(ag.primary_profile_sid) || !ag.email) throw bad('Die Agentur hat noch kein Twilio-Primärprofil (ISV) hinterlegt');
      const blocking = checkData(r.data).filter((i) => i.level === 'error' && !CAMPAIGN_FIELDS.includes(i.field));
      if (blocking.length) throw new HttpError(400, 'Bitte zuerst die markierten Angaben korrigieren', { issues: blocking });
      if (!r.submitted_at) save(r, { submitted_at: now() });
      note(r, 'brand_sent');
      await run(r, BRAND_STEPS);
      save(r, { status: 'brand_pending' });
      return out(r, ctx);
    });

    router.post('/api/ten-dlc/campaign', 'location', async (ctx) => {
      if (ctx.body?.confirm !== true) throw bad('Bitte bestätige die Twilio-Gebühren');
      const r = load(ctx.locationId);
      if (!BN_SID.test(r.sids.brand ?? '')) throw bad('Zuerst die Marke registrieren');
      if (r.sids.campaign) throw bad('Die Kampagne ist schon eingereicht');
      if (r.brand_status !== 'APPROVED') await refresh(r);
      if (r.brand_status !== 'APPROVED') throw bad('Die Marke ist noch nicht freigegeben');
      const blocking = checkData(r.data).filter((i) => i.level === 'error' && CAMPAIGN_FIELDS.includes(i.field));
      if (blocking.length) throw new HttpError(400, 'Bitte zuerst die markierten Angaben korrigieren', { issues: blocking });
      note(r, 'campaign_sent');
      await run(r, CAMPAIGN_STEPS);
      save(r, { status: 'campaign_pending' });
      return out(r, ctx);
    });

    router.post('/api/ten-dlc/refresh', 'location', async (ctx) => {
      const r = load(ctx.locationId);
      if (!r.sids.brand && !r.sids.service) throw bad('Noch nichts bei Twilio eingereicht');
      await refresh(r);
      return out(r, ctx);
    });

    router.post('/api/ten-dlc/link-numbers', 'location', async (ctx) => {
      const r = load(ctx.locationId);
      if (!MG_SID.test(r.sids.service ?? '')) throw bad('Noch kein Messaging-Service');
      const before = r.status;
      await run(r, ['numbers']);
      save(r, { status: before === 'error' ? 'campaign_pending' : before });
      return out(r, ctx);
    });

    /** Registered in the Twilio Console already: the SIDs to follow here (status, number linking). */
    router.post('/api/ten-dlc/link-existing', 'location', async (ctx) => {
      const r = load(ctx.locationId);
      if (r.submitted_at && !r.linked_existing) throw bad('Die Registrierung läuft schon über NeatoOS');
      const service = str(ctx.body?.messaging_service_sid, 'Messaging Service SID', { max: 34 });
      if (!MG_SID.test(service)) throw bad('Die Messaging Service SID beginnt mit MG');
      const brand = String(ctx.body?.brand_sid ?? '').trim();
      if (brand && !BN_SID.test(brand)) throw bad('Die Brand SID beginnt mit BN');
      save(r, { linked_existing: 1, sids: { service, ...(brand ? { brand } : {}) }, status: 'campaign_pending', error: '', failure: '' });
      note(r, 'linked');
      await refresh(r);
      return out(r, ctx);
    });

    /** Starts again from the form (the Twilio resources made so far stay in the Twilio account). */
    router.post('/api/ten-dlc/reset', 'location', (ctx) => {
      const r = load(ctx.locationId);
      if (running.has(ctx.locationId)) throw new HttpError(409, 'Die Registrierung läuft gerade');
      if (r.sids.campaign && r.status !== 'campaign_failed') throw bad('Eine eingereichte Kampagne lässt sich nur in der Twilio-Konsole löschen');
      save(r, { status: 'draft', sids: {}, brand_status: '', campaign_status: '', error: '', failure: '', submitted_at: null, checked_at: null, linked_existing: 0 });
      note(r, 'reset');
      return out(r, ctx);
    });

    router.get('/api/agency/ten-dlc', 'admin', () => agency());
    router.put('/api/agency/ten-dlc', 'admin', (ctx) => {
      const b = ctx.body ?? {};
      const sid = String(b.primary_profile_sid ?? '').trim();
      const email = String(b.email ?? '').trim();
      if (sid && !BU_SID.test(sid)) throw bad('Die Primary Customer Profile SID beginnt mit BU');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw bad('E-Mail-Adresse ungültig');
      const next: AgencyTenDlc = { primary_profile_sid: sid, email };
      db.run('INSERT INTO agency_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', AGENCY_KEY, JSON.stringify(next));
      return next;
    });
  },
};
