import type { App, Module } from '../core/app.js';
import { parseJson, parseRows } from '../core/db.js';
import { HttpError, bad, notFound, redirect, str, type Ctx } from '../core/http.js';
import { escapeHtml } from '../core/template.js';
import { id, now, slugify, token } from '../core/util.js';
import { contentLang, inLang, type ContentLang } from '../i18n/content-lang.js';
import { cleanFormSettings } from '../services/form-fields.js';
import { walkBlocks } from '../services/site-layout.js';
import { pageUrl } from '../services/site-url.js';
import type { Block } from '../services/site-blocks.js';
import type { Tool } from './mcp.js';

/**
 * Funnel builder (docs/sites.md#funnel-builder): a funnel is a short row of pages with one goal – opt-in → thank you,
 * sales page → upsell → downsell → thank you. "Create a funnel" writes the stub pages of a type (lead magnet, call booking,
 * webinar, tripwire, video sales letter, blank) into a new funnel site or into an existing website, and the steps editor sets
 * where each page leads: `next` for ordinary pages, `accepted`/`declined` for upsell and downsell pages.
 *
 * Stored in the site's own settings (`funnels.settings.flows`, no table of its own):
 *   { id, name, archetype, status: 'draft'|'live', test_key, steps: [{ page_id, type, next?, accepted?, declined? }] }
 *
 * - A new funnel is a DRAFT: its pages answer with the site's 404 for visitors until it is published, so nobody can pay or sign up
 *   by accident. The test link (`?ftest=<test_key>`) walks the draft: forms save real entries, purchases are only simulated.
 * - Publishing checks the placeholders first (form, product, calendar not chosen yet, a step leading nowhere) and refuses while one is open.
 * - Links in pages: `#flow-next`, `#flow-accept`, `#flow-decline` become the address of the step they point to when the page is served;
 *   a form on a step without its own redirect goes to the next step, and a purchase made on a step goes on to its `accepted` step.
 * - Existing funnels and websites without a flow are not touched: none of the hooks does anything for a page outside a flow.
 */

export const STEP_TYPES = ['landing', 'optin', 'sales', 'upsell', 'downsell', 'booking', 'webinar', 'thankyou'] as const;
export type StepType = (typeof STEP_TYPES)[number];
export const ARCHETYPES = ['leadmagnet', 'booking', 'webinar', 'tripwire', 'vsl', 'blank'] as const;
export type Archetype = (typeof ARCHETYPES)[number];

export interface FlowStep {
  page_id: string;
  type: StepType;
  next?: string;
  accepted?: string;
  declined?: string;
}
export interface Flow {
  id: string;
  name: string;
  archetype: Archetype;
  status: 'draft' | 'live';
  test_key: string;
  steps: FlowStep[];
  created_at: string;
  published_at?: string;
}
export interface FlowCheck {
  level: 'error' | 'warning';
  code: string;
  page_id?: string;
  message: string;
}

const MAX_FLOWS = 20;
const MAX_STEPS = 15;
const PURCHASE: StepType[] = ['sales', 'upsell', 'downsell'];
const OFFER: StepType[] = ['upsell', 'downsell'];
const FORM_STEPS: StepType[] = ['optin', 'webinar'];

/** The pages a funnel type starts with. */
export const ARCHETYPE_STEPS: Record<Archetype, StepType[]> = {
  leadmagnet: ['optin', 'thankyou'],
  booking: ['landing', 'booking', 'thankyou'],
  webinar: ['webinar', 'thankyou'],
  tripwire: ['sales', 'upsell', 'downsell', 'thankyou'],
  vsl: ['sales', 'thankyou'],
  blank: ['landing', 'thankyou'],
};

const isType = (v: unknown): v is StepType => STEP_TYPES.includes(v as StepType);
const isArchetype = (v: unknown): v is Archetype => ARCHETYPES.includes(v as Archetype);

/** Default routing: each page leads to the one after it; offers go to the thank-you page on yes and to the next page on no. */
export function defaultRouting(steps: { page_id: string; type: StepType }[]): FlowStep[] {
  return steps.map((s, i) => {
    const after = steps[i + 1]?.page_id;
    if (s.type === 'thankyou') return { page_id: s.page_id, type: s.type };
    if (OFFER.includes(s.type)) {
      const thanks = steps.slice(i + 1).find((x) => x.type === 'thankyou')?.page_id ?? after;
      return { page_id: s.page_id, type: s.type, accepted: thanks, declined: after };
    }
    return { page_id: s.page_id, type: s.type, next: after };
  });
}

/** Default name of a step's page in the content language. */
export function stepName(type: StepType, lang: ContentLang): string {
  const names: Record<StepType, [string, string]> = {
    landing: ['Landingpage', 'Landing page'],
    optin: ['Eintragung', 'Opt-in'],
    sales: ['Verkaufsseite', 'Sales page'],
    upsell: ['Zusatzangebot', 'Upsell'],
    downsell: ['Alternativangebot', 'Downsell'],
    booking: ['Termin buchen', 'Book a call'],
    webinar: ['Webinar-Anmeldung', 'Webinar registration'],
    thankyou: ['Danke', 'Thank you'],
  };
  return inLang(lang, ...names[type]);
}

/** The blocks a new step page starts with: one goal, one main button, no menu, no countdown. */
export function stubBlocks(type: StepType, lang: ContentLang, o: { product_id?: string; form_id?: string; calendar_slug?: string; video?: boolean } = {}): Omit<Block, 'id'>[] {
  const L = (de: string, en: string) => inLang(lang, de, en);
  const decline = (de: string, en: string): Omit<Block, 'id'> => ({ type: 'text', text: `[${L(de, en)}](#flow-decline)`, align: 'center' });
  const three = (title: (n: number) => string, text: string) => [1, 2, 3].map((n) => ({ icon: '✓', title: title(n), text }));
  switch (type) {
    case 'landing':
      return [
        { type: 'hero', heading: L('Deine Überschrift: das eine Ergebnis, das du versprichst', 'Your headline: the one result you promise'), subheading: L('Ein Satz, für wen das ist und was sich für sie ändert.', 'One sentence on who this is for and what changes for them.'), button_text: L('Ja, das will ich →', 'Yes, I want this →'), button_url: '#flow-next', align: 'center' },
        { type: 'features', heading: L('Das bekommst du', 'What you get'), items: three((n) => L(`Vorteil ${n}`, `Benefit ${n}`), L('Kurz und konkret.', 'Short and specific.')) },
        { type: 'button', text: L('Weiter →', 'Continue →'), url: '#flow-next', align: 'center' },
      ];
    case 'optin':
      return [
        { type: 'hero', heading: L('Hol dir den kostenlosen Leitfaden', 'Get the free guide'), subheading: L('Trag dich ein – er kommt sofort per E-Mail.', 'Sign up and it arrives in your inbox right away.'), align: 'center' },
        { type: 'form', form_id: o.form_id ?? '', heading: L('Wohin dürfen wir ihn schicken?', 'Where should we send it?') },
        { type: 'features', heading: L('Darin steht', 'Inside'), items: three((n) => L(`Punkt ${n}`, `Point ${n}`), L('Was sie lernen.', 'What they will learn.')) },
      ];
    case 'webinar':
      return [
        { type: 'hero', heading: L('Kostenloses Live-Training: dein Thema', 'Free live training: your topic'), subheading: L('Datum · Uhrzeit · online', 'Date · time · online'), align: 'center' },
        { type: 'form', form_id: o.form_id ?? '', heading: L('Platz sichern', 'Save my seat') },
        { type: 'features', heading: L('Das lernst du', "What you'll learn"), items: three((n) => L(`Teil ${n}`, `Part ${n}`), '') },
      ];
    case 'booking':
      return [
        { type: 'hero', heading: L('Such dir einen Termin aus', 'Pick a time for your call'), subheading: L('Kostenlos und unverbindlich, etwa 30 Minuten.', 'Free, no obligation, about 30 minutes.'), align: 'center' },
        { type: 'calendar', calendar_slug: o.calendar_slug ?? '' },
      ];
    case 'sales':
      return [
        { type: 'hero', heading: L('Der Name deines Angebots', 'The name of your offer'), subheading: L('Das Ergebnis in einem Satz – und für wen es gemacht ist.', 'The result in one sentence – and who it is for.'), align: 'center' },
        ...(o.video ? [{ type: 'video', url: '', title: L('Video zum Angebot', 'Offer video') } as Omit<Block, 'id'>] : []),
        { type: 'features', heading: L('Was drin ist', "What's inside"), items: three((n) => L(`Teil ${n}`, `Part ${n}`), '') },
        { type: 'product', product_id: o.product_id ?? '', highlight: true },
        { type: 'faq', heading: L('Häufige Fragen', 'Questions'), items: [{ q: L('Für wen ist das?', 'Who is this for?'), a: L('Deine Antwort.', 'Your answer.') }, { q: L('Wie bekomme ich Zugang?', 'How do I get access?'), a: L('Deine Antwort.', 'Your answer.') }] },
      ];
    case 'upsell':
      return [
        { type: 'hero', heading: L('Moment! Willst du das noch dazunehmen?', 'Wait! Add this to your order?'), subheading: L('Passt genau zu dem, was du gerade gekauft hast.', 'It goes right with what you just bought.'), align: 'center' },
        { type: 'product', product_id: o.product_id ?? '', highlight: true, show_bump: false },
        decline('Nein danke, das brauche ich nicht', "No thanks, I'll skip this"),
      ];
    case 'downsell':
      return [
        { type: 'hero', heading: L('Gerade nicht? Hier die kleinere Version', 'Not right now? Try the smaller version'), subheading: L('Der Kern des Angebots zum kleineren Preis.', 'The core of the offer at a smaller price.'), align: 'center' },
        { type: 'product', product_id: o.product_id ?? '', highlight: true, show_bump: false },
        decline('Nein danke', 'No thanks'),
      ];
    case 'thankyou':
      return [{ type: 'hero', heading: L('Danke! 🎉', 'Thank you! 🎉'), subheading: L('Schau in dein Postfach – dort steht, wie es weitergeht.', 'Check your inbox – it tells you what happens next.'), align: 'center' }];
  }
}

/** What a step's page holds: the first form, product and calendar block, and whether a link leads to the next step. */
function pageParts(blocks: unknown) {
  const out: { form?: Block; product?: Block; calendar?: Block; nextLink: boolean } = { nextLink: false };
  walkBlocks(blocks, (b) => {
    if (b.type === 'form' && !out.form) out.form = b;
    if (b.type === 'product' && !out.product) out.product = b;
    if (b.type === 'calendar' && !out.calendar) out.calendar = b;
  });
  out.nextLink = JSON.stringify(blocks ?? []).includes('#flow-next');
  return out;
}

export const funnelFlowsModule: Module = {
  name: 'funnel-flows',
  register(app: App) {
    const { db, router } = app;
    const L = (lang: ContentLang, de: string, en: string) => inLang(lang, de, en);

    const siteOf = (locationId: string, fid: string) => parseJson(db.get<any>('SELECT * FROM funnels WHERE id = ? AND location_id = ?', fid, locationId), ['settings']);
    const siteOr404 = (ctx: Ctx, fid: string) => {
      const f = siteOf(ctx.locationId, fid);
      if (!f) throw notFound('Website nicht gefunden');
      if (f.kind === 'static') throw bad('Kopierte Websites haben keine Funnel-Schritte');
      return f;
    };
    const flowsOf = (f: any): Flow[] => (Array.isArray(f?.settings?.flows) ? f.settings.flows : []);
    const saveFlows = (f: any, flows: Flow[]) => {
      const fresh = parseJson(db.get<any>('SELECT settings FROM funnels WHERE id = ?', f.id), ['settings']);
      db.update('funnels', f.id, { settings: { ...(fresh?.settings ?? {}), flows }, updated_at: now() });
    };
    const flowOr404 = (f: any, flowId: string) => {
      const flow = flowsOf(f).find((x) => x.id === flowId);
      if (!flow) throw notFound('Funnel nicht gefunden');
      return flow;
    };
    const writable = (ctx: Ctx) => {
      if (ctx.scope === 'read') throw new HttpError(403, 'Dieser Schlüssel darf nur lesen');
    };
    const pagesOf = (fid: string) => parseRows(db.all<any>('SELECT id, name, slug, position, blocks FROM funnel_pages WHERE funnel_id = ? ORDER BY position, created_at', fid), ['blocks']);
    const uniquePageSlug = (fid: string, base: string) => {
      const root = slugify(base) || 'seite';
      let slug = root;
      for (let i = 2; db.get('SELECT id FROM funnel_pages WHERE funnel_id = ? AND slug = ?', fid, slug); i++) slug = `${root}-${i}`;
      return slug;
    };
    const productOk = (locationId: string, pid: unknown) => !!pid && !!db.get('SELECT id FROM products WHERE id = ? AND location_id = ?', String(pid), locationId);
    const formOk = (locationId: string, fid: unknown) => !!fid && !!db.get('SELECT id FROM forms WHERE id = ? AND location_id = ?', String(fid), locationId);
    const calendarOk = (locationId: string, slug: unknown) => !!slug && !!db.get('SELECT id FROM calendars WHERE slug = ? AND location_id = ?', String(slug), locationId);

    /** Adds a page to the site (at the end) and returns it. */
    const addPage = (locationId: string, f: any, type: StepType, lang: ContentLang, name: string, slugBase: string, o: Parameters<typeof stubBlocks>[2] = {}) => {
      const pos = Number(db.get<{ n: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM funnel_pages WHERE funnel_id = ?', f.id)?.n ?? 0);
      const page = {
        id: id(),
        location_id: locationId,
        funnel_id: f.id,
        name: name.slice(0, 120),
        slug: uniquePageSlug(f.id, slugBase),
        position: pos,
        blocks: stubBlocks(type, lang, o).map((b) => ({ ...b, id: id(8) })),
        seo: { title: name.slice(0, 120) },
        // One goal per page: no menu on funnel steps (the footer with the legal links stays).
        layout: { header: false },
        created_at: now(),
        updated_at: now(),
      };
      db.insert('funnel_pages', page);
      return page;
    };

    /** A simple opt-in form (first name, e-mail, consent) for a funnel that needs one. */
    const newForm = (locationId: string, name: string, lang: ContentLang, tag: string) => {
      const fields = [
        { id: 'f1', type: 'text', label: L(lang, 'Vorname', 'First name'), name: 'first_name', required: true },
        { id: 'f2', type: 'email', label: L(lang, 'E-Mail', 'Email'), name: 'email', required: true },
        { id: 'f3', type: 'consent', label: L(lang, 'Ich stimme der Verarbeitung meiner Daten gemäß Datenschutzerklärung zu.', 'I agree to the processing of my data as described in the privacy policy.'), name: 'consent', required: true },
      ] as any[];
      const settings = cleanFormSettings({ submit_text: L(lang, 'Jetzt eintragen', 'Sign me up'), thank_you: L(lang, 'Danke! Schau in dein Postfach.', 'Thank you! Check your inbox.'), tags: [tag], notify_team: true }, fields);
      const row = { id: id(), location_id: locationId, name: name.slice(0, 120), kind: 'form', fields, settings, created_at: now(), updated_at: now() };
      db.insert('forms', row);
      return row.id;
    };

    /** The checks of a flow: errors block publishing, warnings don't. */
    const checksOf = (locationId: string, flow: Flow, pages: any[], lang: ContentLang): FlowCheck[] => {
      const out: FlowCheck[] = [];
      const byId = new Map(pages.map((p) => [p.id, p]));
      const inFlow = new Set(flow.steps.map((s) => s.page_id));
      const named = (pid: string) => `„${byId.get(pid)?.name ?? '?'}“`;
      if (!flow.steps.length) out.push({ level: 'error', code: 'empty', message: L(lang, 'Der Funnel hat noch keine Seite.', 'The funnel has no page yet.') });
      for (const s of flow.steps) {
        const p = byId.get(s.page_id);
        if (!p) {
          out.push({ level: 'error', code: 'page_missing', page_id: s.page_id, message: L(lang, 'Eine Seite des Funnels wurde gelöscht – entferne den Schritt.', 'A page of the funnel was deleted – remove the step.') });
          continue;
        }
        const parts = pageParts(p.blocks);
        if (FORM_STEPS.includes(s.type) && !formOk(locationId, parts.form?.form_id))
          out.push({ level: 'error', code: 'form', page_id: s.page_id, message: L(lang, `${named(s.page_id)}: Formular wählen.`, `${named(s.page_id)}: choose a form.`) });
        if (PURCHASE.includes(s.type) && !productOk(locationId, parts.product?.product_id))
          out.push({ level: 'error', code: 'product', page_id: s.page_id, message: L(lang, `${named(s.page_id)}: Produkt wählen.`, `${named(s.page_id)}: choose a product.`) });
        if (s.type === 'booking' && !calendarOk(locationId, parts.calendar?.calendar_slug))
          out.push({ level: 'error', code: 'calendar', page_id: s.page_id, message: L(lang, `${named(s.page_id)}: Kalender wählen.`, `${named(s.page_id)}: choose a calendar.`) });
        if (OFFER.includes(s.type)) {
          if (!s.accepted || !inFlow.has(s.accepted)) out.push({ level: 'error', code: 'route_yes', page_id: s.page_id, message: L(lang, `${named(s.page_id)}: wohin nach „Ja“?`, `${named(s.page_id)}: where to after “yes”?`) });
          if (!s.declined || !inFlow.has(s.declined)) out.push({ level: 'error', code: 'route_no', page_id: s.page_id, message: L(lang, `${named(s.page_id)}: wohin nach „Nein danke“?`, `${named(s.page_id)}: where to after “no thanks”?`) });
        } else if (s.type !== 'thankyou' && (!s.next || !inFlow.has(s.next))) {
          out.push({ level: 'error', code: 'route', page_id: s.page_id, message: L(lang, `${named(s.page_id)}: wohin danach?`, `${named(s.page_id)}: where does it lead?`) });
        }
        if (s.type === 'landing' && s.next && !parts.nextLink && !parts.form)
          out.push({ level: 'warning', code: 'no_button', page_id: s.page_id, message: L(lang, `${named(s.page_id)}: kein Button führt zum nächsten Schritt (Link „#flow-next“).`, `${named(s.page_id)}: no button leads to the next step (link “#flow-next”).`) });
      }
      // Pages nothing points to (the first one is the entry).
      const reached = new Set<string>([flow.steps[0]?.page_id ?? '']);
      for (const s of flow.steps) for (const t of [s.next, s.accepted, s.declined]) if (t) reached.add(t);
      for (const s of flow.steps.slice(1)) if (!reached.has(s.page_id) && byId.has(s.page_id)) out.push({ level: 'warning', code: 'unreached', page_id: s.page_id, message: L(lang, `${named(s.page_id)}: kein Schritt führt hierher.`, `${named(s.page_id)}: no step leads here.`) });
      if (flow.steps.length && !flow.steps.some((s) => s.type === 'thankyou')) out.push({ level: 'warning', code: 'no_thanks', message: L(lang, 'Keine Danke-Seite: Besucher wissen am Ende nicht, wie es weitergeht.', 'No thank-you page: visitors won’t know what happens next.') });
      return out;
    };

    const view = (ctx: Ctx, f: any, flow: Flow) => {
      const all = pagesOf(f.id);
      const first = all[0]?.id;
      const lang = contentLang(app, ctx.locationId, ctx.req);
      const checks = checksOf(ctx.locationId, flow, all, lang);
      const byId = new Map(all.map((p) => [p.id, p]));
      const steps = flow.steps.map((s) => {
        const p = byId.get(s.page_id);
        const parts = p ? pageParts(p.blocks) : undefined;
        return {
          ...s,
          page: p ? { id: p.id, name: p.name, slug: p.slug, url: pageUrl(app, f, p, p.id === first) } : null,
          form_id: parts?.form?.form_id || '',
          product_id: parts?.product?.product_id || '',
          calendar_slug: parts?.calendar?.calendar_slug || '',
        };
      });
      const entry = steps[0]?.page?.url;
      return {
        ...flow,
        funnel_id: f.id,
        steps,
        checks,
        can_publish: !checks.some((c) => c.level === 'error'),
        url: entry ?? null,
        test_url: entry ? `${entry}${entry.includes('?') ? '&' : '?'}ftest=${flow.test_key}` : null,
      };
    };

    /** Cleans the steps a client sends: pages of this site, each once, known types, routing only to pages of the flow. */
    const cleanSteps = (f: any, input: unknown): FlowStep[] => {
      if (!Array.isArray(input) || !input.length) throw bad('Bitte mindestens einen Schritt angeben');
      if (input.length > MAX_STEPS) throw bad(`Höchstens ${MAX_STEPS} Schritte`);
      const have = new Set(db.all<{ id: string }>('SELECT id FROM funnel_pages WHERE funnel_id = ?', f.id).map((r) => r.id));
      const ids = input.map((s: any) => String(s?.page_id ?? ''));
      if (ids.some((x) => !have.has(x))) throw bad('Seite nicht gefunden');
      if (new Set(ids).size !== ids.length) throw bad('Jede Seite darf nur einmal im Funnel stehen');
      const inFlow = new Set(ids);
      const to = (v: unknown) => (v && inFlow.has(String(v)) ? String(v) : undefined);
      return input.map((s: any) => {
        if (!isType(s.type)) throw bad('Unbekannte Art von Seite');
        const step: FlowStep = { page_id: String(s.page_id), type: s.type };
        if (OFFER.includes(s.type)) {
          const a = to(s.accepted);
          const d = to(s.declined);
          if (a) step.accepted = a;
          if (d) step.declined = d;
        } else if (s.type !== 'thankyou') {
          const n = to(s.next);
          if (n) step.next = n;
        }
        return step;
      });
    };

    router.get('/api/funnels/:id/flows', 'location', (ctx) => {
      const f = siteOr404(ctx, ctx.params.id);
      return flowsOf(f).map((fl) => view(ctx, f, fl));
    });

    router.get('/api/funnels/:id/flows/:flow', 'location', (ctx) => {
      const f = siteOr404(ctx, ctx.params.id);
      return view(ctx, f, flowOr404(f, ctx.params.flow));
    });

    /**
     * Create a funnel: `{ name, archetype, site_id? (an existing website; empty = a new funnel site), folder_id?, product_id?,
     * upsell_product_id?, downsell_product_id?, form_id? ('new' or empty = a simple opt-in form), calendar_slug? }`. Always a draft.
     */
    router.post('/api/funnel-flows', 'location', (ctx) => {
      writable(ctx);
      const b = ctx.body ?? {};
      const name = str(b.name, 'Name', { required: true, max: 120 });
      const archetype: Archetype = isArchetype(b.archetype) ? b.archetype : 'blank';
      const lang = contentLang(app, ctx.locationId, ctx.req);
      for (const v of [b.product_id, b.upsell_product_id, b.downsell_product_id]) if (v && !productOk(ctx.locationId, v)) throw bad('Produkt nicht gefunden');
      if (b.form_id && b.form_id !== 'new' && !formOk(ctx.locationId, b.form_id)) throw bad('Formular nicht gefunden');
      if (b.calendar_slug && !calendarOk(ctx.locationId, b.calendar_slug)) throw bad('Kalender nicht gefunden');

      return db.tx(() => {
        let f: any;
        const existing = !!b.site_id;
        if (existing) {
          f = siteOr404(ctx, String(b.site_id));
          if (flowsOf(f).length >= MAX_FLOWS) throw bad(`Höchstens ${MAX_FLOWS} Funnels pro Website`);
        } else {
          const folder = b.folder_id ? (app.services.siteFolderOf?.(ctx, b.folder_id) ?? null) : null;
          f = { id: id(), location_id: ctx.locationId, name, slug: app.services.siteUniqueSlug(name), kind: 'funnel', folder_id: folder, settings: { color: '#2563eb', flows: [] }, created_at: now(), updated_at: now() };
          db.insert('funnels', f);
        }
        const types = ARCHETYPE_STEPS[archetype];
        const needsForm = types.some((t) => FORM_STEPS.includes(t));
        const formId = needsForm ? (b.form_id && b.form_id !== 'new' ? String(b.form_id) : newForm(ctx.locationId, `${name} – ${L(lang, 'Formular', 'form')}`, lang, slugify(name).slice(0, 40) || 'funnel')) : undefined;
        const made = types.map((type) => {
          const product = type === 'sales' ? b.product_id : type === 'upsell' ? b.upsell_product_id : type === 'downsell' ? b.downsell_product_id : undefined;
          const label = stepName(type, lang);
          const page = addPage(ctx.locationId, f, type, lang, label, existing ? `${slugify(name)}-${slugify(label)}` : label, {
            product_id: product ? String(product) : undefined,
            form_id: formId,
            calendar_slug: type === 'booking' && b.calendar_slug ? String(b.calendar_slug) : undefined,
            video: archetype === 'vsl' && type === 'sales',
          });
          return { page_id: page.id, type };
        });
        const flow: Flow = { id: id(12), name, archetype, status: 'draft', test_key: token(12), steps: defaultRouting(made), created_at: now() };
        saveFlows(f, [...flowsOf(f), flow]);
        const fresh = siteOf(ctx.locationId, f.id);
        return { funnel_id: f.id, new_site: !existing, flow: view(ctx, fresh, flow) };
      });
    });

    /** Rename, change the order of steps or where they lead: `{ name?, steps? }`. */
    router.patch('/api/funnels/:id/flows/:flow', 'location', (ctx) => {
      writable(ctx);
      const f = siteOr404(ctx, ctx.params.id);
      const flow = flowOr404(f, ctx.params.flow);
      const next: Flow = { ...flow };
      if (ctx.body?.name !== undefined) next.name = str(ctx.body.name, 'Name', { required: true, max: 120 });
      if (ctx.body?.steps !== undefined) {
        next.steps = cleanSteps(f, ctx.body.steps);
        // A page belongs to one funnel of the site.
        const others = new Set(flowsOf(f).filter((x) => x.id !== flow.id).flatMap((x) => x.steps.map((s) => s.page_id)));
        if (next.steps.some((s) => others.has(s.page_id))) throw bad('Diese Seite gehört schon zu einem anderen Funnel');
      }
      saveFlows(f, flowsOf(f).map((x) => (x.id === flow.id ? next : x)));
      return view(ctx, siteOf(ctx.locationId, f.id), next);
    });

    /** A new step page: `{ type, name?, after? (page id; default: before the thank-you page) }`. */
    router.post('/api/funnels/:id/flows/:flow/steps', 'location', (ctx) => {
      writable(ctx);
      const f = siteOr404(ctx, ctx.params.id);
      const flow = flowOr404(f, ctx.params.flow);
      const type = ctx.body?.type;
      if (!isType(type)) throw bad('Unbekannte Art von Seite');
      if (flow.steps.length >= MAX_STEPS) throw bad(`Höchstens ${MAX_STEPS} Schritte`);
      const lang = contentLang(app, ctx.locationId, ctx.req);
      const name = str(ctx.body?.name, 'Name', { max: 120 }) || stepName(type, lang);
      return db.tx(() => {
        const page = addPage(ctx.locationId, f, type, lang, name, f.kind === 'funnel' ? name : `${slugify(flow.name)}-${slugify(name)}`);
        const after = flow.steps.findIndex((s) => s.page_id === ctx.body?.after);
        const thanks = flow.steps.findIndex((s) => s.type === 'thankyou');
        const at = after >= 0 ? after + 1 : thanks >= 0 ? thanks : flow.steps.length;
        const steps = flow.steps.map((s) => ({ ...s }));
        const prev = steps[at - 1];
        const follow = steps[at]?.page_id;
        const step: FlowStep =
          type === 'thankyou' ? { page_id: page.id, type }
          : OFFER.includes(type) ? { page_id: page.id, type, accepted: steps.find((s) => s.type === 'thankyou')?.page_id ?? follow, declined: follow }
          : { page_id: page.id, type, next: follow };
        // The page before now leads here (where it led to the page that follows).
        if (prev && follow && prev.next === follow) prev.next = page.id;
        if (prev && follow && prev.declined === follow) prev.declined = page.id;
        steps.splice(at, 0, step);
        const next = { ...flow, steps };
        saveFlows(f, flowsOf(f).map((x) => (x.id === flow.id ? next : x)));
        return view(ctx, siteOf(ctx.locationId, f.id), next);
      });
    });

    /** Take a step out of the funnel (`?delete_page=1` also deletes its page); links to it go to the step it led to. */
    router.delete('/api/funnels/:id/flows/:flow/steps/:page', 'location', (ctx) => {
      writable(ctx);
      const f = siteOr404(ctx, ctx.params.id);
      const flow = flowOr404(f, ctx.params.flow);
      const gone = flow.steps.find((s) => s.page_id === ctx.params.page);
      if (!gone) throw notFound('Schritt nicht gefunden');
      if (flow.steps.length <= 1) throw bad('Ein Funnel braucht mindestens eine Seite');
      const onward = gone.next ?? gone.accepted;
      const steps = flow.steps
        .filter((s) => s !== gone)
        .map((s) => {
          const c = { ...s };
          for (const k of ['next', 'accepted', 'declined'] as const) if (c[k] === gone.page_id) c[k] = onward && onward !== c.page_id ? onward : undefined;
          return c;
        });
      const next = { ...flow, steps };
      db.tx(() => {
        saveFlows(f, flowsOf(f).map((x) => (x.id === flow.id ? next : x)));
        const del = ctx.query?.get('delete_page') === '1';
        if (del && db.get<{ n: number }>('SELECT COUNT(*) AS n FROM funnel_pages WHERE funnel_id = ?', f.id)!.n > 1) db.run('DELETE FROM funnel_pages WHERE id = ? AND funnel_id = ?', gone.page_id, f.id);
      });
      return view(ctx, siteOf(ctx.locationId, f.id), next);
    });

    /** Choose the form, product or calendar of a step's page: `{ form_id? | product_id? | calendar_slug? }` (sets its first such block, or adds one). */
    router.put('/api/funnels/:id/flows/:flow/steps/:page/connect', 'location', (ctx) => {
      writable(ctx);
      const f = siteOr404(ctx, ctx.params.id);
      const flow = flowOr404(f, ctx.params.flow);
      const step = flow.steps.find((s) => s.page_id === ctx.params.page);
      if (!step) throw notFound('Schritt nicht gefunden');
      const p = parseJson(db.get<any>('SELECT * FROM funnel_pages WHERE id = ? AND funnel_id = ?', step.page_id, f.id), ['blocks']);
      if (!p) throw notFound('Seite nicht gefunden');
      const b = ctx.body ?? {};
      const [type, key, value] =
        b.product_id !== undefined ? (['product', 'product_id', String(b.product_id ?? '')] as const)
        : b.form_id !== undefined ? (['form', 'form_id', String(b.form_id ?? '')] as const)
        : b.calendar_slug !== undefined ? (['calendar', 'calendar_slug', String(b.calendar_slug ?? '')] as const)
        : (['', '', ''] as const);
      if (!type) throw bad('Bitte Formular, Produkt oder Kalender angeben');
      if (value && type === 'product' && !productOk(ctx.locationId, value)) throw bad('Produkt nicht gefunden');
      if (value && type === 'form' && !formOk(ctx.locationId, value)) throw bad('Formular nicht gefunden');
      if (value && type === 'calendar' && !calendarOk(ctx.locationId, value)) throw bad('Kalender nicht gefunden');
      const blocks: Block[] = Array.isArray(p.blocks) ? p.blocks : [];
      let found = false;
      walkBlocks(blocks, (blk) => {
        if (!found && blk.type === type) {
          (blk as any)[key] = value;
          found = true;
        }
      });
      if (!found) blocks.push({ id: id(8), type, [key]: value } as Block);
      db.update('funnel_pages', p.id, { blocks, updated_at: now() });
      return view(ctx, siteOf(ctx.locationId, f.id), flow);
    });

    /** `{ live: true }` publishes (refused while a check says "error"), `{ live: false }` takes the funnel back to draft. */
    router.post('/api/funnels/:id/flows/:flow/publish', 'location', (ctx) => {
      writable(ctx);
      const f = siteOr404(ctx, ctx.params.id);
      const flow = flowOr404(f, ctx.params.flow);
      const live = ctx.body?.live !== false;
      if (live) {
        const lang = contentLang(app, ctx.locationId, ctx.req);
        const errors = checksOf(ctx.locationId, flow, pagesOf(f.id), lang).filter((c) => c.level === 'error');
        if (errors.length) throw new HttpError(400, 'Der Funnel ist noch nicht fertig – die Prüfung meldet offene Punkte', { checks: errors });
      }
      const next: Flow = { ...flow, status: live ? 'live' : 'draft', ...(live ? { published_at: now() } : {}) };
      saveFlows(f, flowsOf(f).map((x) => (x.id === flow.id ? next : x)));
      return view(ctx, siteOf(ctx.locationId, f.id), next);
    });

    /** Remove the funnel; `?delete_pages=1` deletes its pages too (otherwise they stay as ordinary, visible pages of the site). */
    router.delete('/api/funnels/:id/flows/:flow', 'location', (ctx) => {
      writable(ctx);
      const f = siteOr404(ctx, ctx.params.id);
      const flow = flowOr404(f, ctx.params.flow);
      db.tx(() => {
        saveFlows(f, flowsOf(f).filter((x) => x.id !== flow.id));
        if (ctx.query?.get('delete_pages') === '1') {
          const total = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM funnel_pages WHERE funnel_id = ?', f.id)!.n;
          const ids = flow.steps.map((s) => s.page_id);
          // A site keeps at least one page.
          for (const pid of total > ids.length ? ids : ids.slice(1)) db.run('DELETE FROM funnel_pages WHERE id = ? AND funnel_id = ?', pid, f.id);
        }
      });
      return { ok: true };
    });

    // ---- Serving the pages ----

    /** The flow and step a page belongs to (undefined for pages outside a flow – nothing changes for them). */
    const stepOf = (f: any, pageId: string): { flow: Flow; step: FlowStep } | undefined => {
      for (const flow of flowsOf(f)) {
        const step = flow.steps.find((s) => s.page_id === pageId);
        if (step) return { flow, step };
      }
      return undefined;
    };
    const testing = (ctx: Ctx | undefined, flow: Flow) => {
      const k = ctx?.query?.get('ftest');
      return !!k && k === flow.test_key;
    };
    const urlOfPage = (f: any, pageId: string | undefined, test: string) => {
      if (!pageId) return '';
      const pages = db.all<{ id: string; slug: string }>('SELECT id, slug FROM funnel_pages WHERE funnel_id = ? ORDER BY position, created_at', f.id);
      const p = pages.find((x) => x.id === pageId);
      if (!p) return '';
      const u = pageUrl(app, f, p, p.id === pages[0]?.id);
      return test ? `${u}?ftest=${test}` : u;
    };

    // A form on a step goes on to the next step (unless the form has its own redirect) – the form block in site-blocks.ts asks this.
    app.services.funnelFlowFormNext = (f: any, pageId: string) => !!(f?.settings?.flows && stepOf(f, pageId)?.step.next);

    // Draft funnels: their pages answer with the site's 404 except on the test link.
    const previous = app.services.siteRedirect as ((ctx: Ctx, f: any, segments: string[]) => unknown) | undefined;
    app.services.siteRedirect = (ctx: Ctx, f: any, segments: string[]) => {
      if (flowsOf(f).some((x) => x.status !== 'live') && segments.length <= 1) {
        const pages = db.all<{ id: string; slug: string }>('SELECT id, slug FROM funnel_pages WHERE funnel_id = ? ORDER BY position, created_at', f.id);
        const page = segments.length ? pages.find((p) => p.slug === segments[0]) : pages[0];
        const hit = page ? stepOf(f, page.id) : undefined;
        if (hit && hit.flow.status !== 'live' && !testing(ctx, hit.flow)) {
          const r = app.services.siteNotFound?.(ctx, f);
          if (r) {
            r.headers['cache-control'] = 'no-store';
            return r;
          }
        }
      }
      return previous?.(ctx, f, segments);
    };

    // Step links in the page, the test banner and simulated purchases on the test link.
    app.services.pageServe = [
      ...(app.services.pageServe ?? []),
      (ctx: Ctx, f: any, page: any) => {
        if (!f?.settings?.flows) return undefined;
        const hit = stepOf(f, page?.page_id ?? page?.id);
        if (!hit) return undefined;
        const { flow, step } = hit;
        const test = testing(ctx, flow) ? flow.test_key : '';
        const links = { next: urlOfPage(f, step.next, test), accept: urlOfPage(f, step.accepted ?? step.next, test), decline: urlOfPage(f, step.declined ?? step.next, test) };
        const lang = contentLang(app, f.location_id);
        return {
          headers: test || flow.status !== 'live' ? { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } : {},
          transform: (html: string) => {
            let out = html.replace(/#flow-(next|accept|decline)\b/g, (_m, k: 'next' | 'accept' | 'decline') => links[k] || '#');
            if (test) {
              // A purchase is only simulated on the test link: the buy button leads straight on, nothing is charged.
              const buyAt = PURCHASE.includes(step.type) && links.accept;
              if (buyAt) out = out.replace(/href="[^"]*\/buy\/[^"]+"/g, `href="${escapeHtml(links.accept)}"`);
              const sim = buyAt ? ` <a href="${escapeHtml(links.accept)}" style="color:inherit;font-weight:700">${escapeHtml(L(lang, 'Kauf simulieren →', 'Simulate purchase →'))}</a>` : '';
              const note =
                flow.status === 'live' ? L(lang, 'Testlink: Käufe werden nur simuliert.', 'Test link: purchases are only simulated.')
                : L(lang, 'Entwurf – nur über den Testlink sichtbar. Käufe werden nur simuliert, Formulare speichern echte Einträge.', 'Draft – only visible through the test link. Purchases are only simulated; forms save real entries.');
              const banner = `<div role="status" style="position:sticky;top:0;z-index:9999;background:#fef3c7;color:#713f12;font:600 14px/1.4 system-ui,sans-serif;padding:8px 14px;text-align:center;border-bottom:1px solid #fcd34d">${escapeHtml(note)}${sim}</div>`;
              out = out.replace(/<body([^>]*)>/i, (m) => `${m}${banner}`);
            }
            return out;
          },
        };
      },
    ];

    // After a purchase made on a live funnel step: on to its "yes" step (a product's own one-click upsell comes first, buy-offers.ts).
    app.services.buyAfterPaid = [
      ...(app.services.buyAfterPaid ?? []),
      (_ctx: Ctx, { checkout }: { checkout: any }) => {
        const fp = checkout?.meta?.fp;
        if (!fp || !/^[A-Za-z0-9]{1,40}$/.test(String(fp))) return undefined;
        const page = db.get<{ funnel_id: string }>('SELECT funnel_id FROM funnel_pages WHERE id = ? AND location_id = ?', String(fp), checkout.location_id);
        if (!page) return undefined;
        const f = siteOf(checkout.location_id, page.funnel_id);
        const hit = f ? stepOf(f, String(fp)) : undefined;
        if (!hit || hit.flow.status !== 'live') return undefined;
        const to = urlOfPage(f, hit.step.accepted ?? hit.step.next, '');
        return to ? redirect(to, 303) : undefined;
      },
    ];

    const TOOLS: Tool[] = [
      {
        name: 'ghl_funnel_flow_create',
        title: 'Funnel anlegen (Entwurf)',
        description:
          'Legt einen Funnel als Entwurf an: Seiten einer Art (leadmagnet, booking, webinar, tripwire, vsl, blank) in einer neuen Funnel-Website oder in einer bestehenden Website (site_id), mit Weiterleitung von Seite zu Seite. Bleibt Entwurf (für Besucher unsichtbar), bis er veröffentlicht wird.',
        inputSchema: {
          type: 'object',
          properties: {
            location_id: { type: 'string' },
            name: { type: 'string' },
            archetype: { type: 'string', enum: [...ARCHETYPES] },
            site_id: { type: 'string', description: 'Bestehende Website; leer = neue Funnel-Website' },
            product_id: { type: 'string' },
            upsell_product_id: { type: 'string' },
            downsell_product_id: { type: 'string' },
            form_id: { type: 'string', description: "Formular-ID oder 'new'" },
            calendar_slug: { type: 'string' },
          },
          required: ['location_id', 'name', 'archetype'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        run: (call, a) => {
          const { location_id, ...body } = a;
          return call.api('POST', '/api/funnel-flows', { location: location_id, body });
        },
      },
      {
        name: 'ghl_funnel_flows',
        title: 'Funnels einer Website mit Prüfung',
        description: 'Listet die Funnels einer Website: Schritte, wohin jede Seite führt, Status (Entwurf/live), Testlink und die Prüfung (was vor dem Veröffentlichen fehlt).',
        inputSchema: { type: 'object', properties: { location_id: { type: 'string' }, funnel_id: { type: 'string' } }, required: ['location_id', 'funnel_id'], additionalProperties: false },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        run: (call, a) => call.api('GET', `/api/funnels/${encodeURIComponent(a.funnel_id)}/flows`, { location: a.location_id }),
      },
      {
        name: 'ghl_funnel_flow_update',
        title: 'Funnel-Schritte ändern',
        description: 'Ändert Name, Reihenfolge der Schritte oder wohin sie führen (next; accepted/declined bei upsell und downsell). steps: [{ page_id, type, next?, accepted?, declined? }].',
        inputSchema: {
          type: 'object',
          properties: { location_id: { type: 'string' }, funnel_id: { type: 'string' }, flow_id: { type: 'string' }, name: { type: 'string' }, steps: { type: 'array', items: { type: 'object' } } },
          required: ['location_id', 'funnel_id', 'flow_id'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        run: (call, a) => call.api('PATCH', `/api/funnels/${encodeURIComponent(a.funnel_id)}/flows/${encodeURIComponent(a.flow_id)}`, { location: a.location_id, body: { name: a.name, steps: a.steps } }),
      },
      {
        name: 'ghl_funnel_flow_publish',
        title: 'Funnel veröffentlichen oder zurück auf Entwurf',
        description: 'live=true veröffentlicht den Funnel (abgelehnt, solange die Prüfung Fehler meldet), live=false nimmt ihn zurück auf Entwurf (Seiten für Besucher wieder unsichtbar).',
        inputSchema: { type: 'object', properties: { location_id: { type: 'string' }, funnel_id: { type: 'string' }, flow_id: { type: 'string' }, live: { type: 'boolean' } }, required: ['location_id', 'funnel_id', 'flow_id', 'live'], additionalProperties: false },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        run: (call, a) => call.api('POST', `/api/funnels/${encodeURIComponent(a.funnel_id)}/flows/${encodeURIComponent(a.flow_id)}/publish`, { location: a.location_id, body: { live: a.live } }),
      },
    ];
    app.services.mcpTools = [...(app.services.mcpTools ?? []), ...TOOLS];
  },
};
