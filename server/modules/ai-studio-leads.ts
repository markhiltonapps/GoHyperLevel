import type { App, Module } from '../core/app.js';
import { HttpError, type Ctx, type RawResult } from '../core/http.js';
import { id, now } from '../core/util.js';
import { getForm, planSubmission, storeSubmission } from './forms.js';

/**
 * Leads from App Builder apps (docs/ai-studio.md#collecting-leads-from-app-builder-apps). A published app posts a visitor's details to its own address
 * `/apps/<slug>/lead` (the library's `lead.js` does it, as `text/plain` so the sandboxed page needs no preflight); the lead becomes a
 * submission of the app's own form "App: <name>" – created on first use, a normal form under Marketing → Forms – so contact, tags,
 * team notification and every `form.submitted` workflow work as for any form. Public: rate-limited per address, honeypot `_hp`,
 * only name / email / phone / message / details are taken, and the visitor needs an email or a phone number. Answers carry
 * `access-control-allow-origin: *` (the page has an opaque origin), errors too, so the app can show them. In the editor preview
 * (`/studio-preview/<token>/lead`, modules/ai-studio.ts) nothing is saved.
 */

type Lang = 'de' | 'en' | 'es';
const W = (lang: Lang, de: string, en: string, es: string) => (lang === 'es' ? es : lang === 'en' ? en : de);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const recent = new Map<string, number[]>();
/** More than PGHL_APP_LEADS_PER_MINUTE (default 10) leads from one address within a minute. */
function limited(ip: string): boolean {
  const t = Date.now();
  const list = (recent.get(ip) ?? []).filter((x) => t - x < 60_000);
  list.push(t);
  recent.set(ip, list);
  if (recent.size > 5000) for (const [k, v] of recent) if (!v.some((x) => t - x < 60_000)) recent.delete(k);
  return list.length > (Math.max(1, Number(process.env.PGHL_APP_LEADS_PER_MINUTE) || 10));
}

/** A JSON answer the sandboxed app can read. */
export const leadAnswer = (status: number, body: object): RawResult => ({
  __raw: true,
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

const text = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');

/** `details` as lines "Key: value" (an object from the app) or as given (text); at most 40 entries and 8,000 characters. */
export function detailsText(v: unknown): string {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    return Object.entries(v as Record<string, unknown>)
      .slice(0, 40)
      .map(([k, x]) => `${text(k, 80)}: ${Array.isArray(x) ? x.map((y) => text(y, 300)).join(', ') : text(x, 1000)}`)
      .join('\n')
      .slice(0, 8000);
  }
  return text(v, 8000);
}

const langOf = (p: { lang?: string }): Lang => (p.lang === 'en' || p.lang === 'es' ? p.lang : 'de');

/** The project's lead form; created (in the project's language) when it does not exist (any more). */
export function ensureLeadForm(app: App, p: { id: string; location_id: string; name: string; lang?: string; lead_form_id?: string }): string {
  if (p.lead_form_id && app.db.get('SELECT 1 AS x FROM forms WHERE id = ? AND location_id = ?', p.lead_form_id, p.location_id)) return p.lead_form_id;
  const lang = langOf(p);
  const slug = String(p.name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const fields = [
    { id: id(), type: 'text', name: 'name', label: W(lang, 'Name', 'Name', 'Nombre') },
    { id: id(), type: 'email', name: 'email', label: W(lang, 'E-Mail', 'Email', 'Correo electrónico') },
    { id: id(), type: 'phone', name: 'phone', label: W(lang, 'Telefon', 'Phone', 'Teléfono') },
    { id: id(), type: 'textarea', name: 'message', label: W(lang, 'Nachricht', 'Message', 'Mensaje') },
    { id: id(), type: 'hidden', name: 'details', label: W(lang, 'Details aus der App', 'Details from the app', 'Detalles de la app') },
  ];
  const settings = { title: p.name, tags: [`app-${slug || 'builder'}`], notify_team: true, studio_project: p.id };
  const formId = id();
  app.db.insert('forms', { id: formId, location_id: p.location_id, name: `App: ${p.name}`.slice(0, 120), kind: 'form', fields: JSON.stringify(fields), settings: JSON.stringify(settings), created_at: now(), updated_at: now() });
  app.db.run('UPDATE studio_projects SET lead_form_id = ? WHERE id = ?', formId, p.id);
  p.lead_form_id = formId;
  return formId;
}

/** The visitor's input, cleaned; or the error text for the visitor. */
export function leadInput(p: { lang?: string }, body: unknown): { input?: Record<string, string>; error?: string; bot?: boolean } {
  const lang = langOf(p);
  const raw: any = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  if (raw._hp) return { bot: true };
  const input: Record<string, string> = { name: text(raw.name, 200), email: text(raw.email, 320).toLowerCase(), phone: text(raw.phone, 40), message: text(raw.message, 5000), details: detailsText(raw.details) };
  if (!input.email && !input.phone) return { error: W(lang, 'Bitte E-Mail oder Telefonnummer angeben.', 'Please enter your email or phone number.', 'Escribe tu correo o tu teléfono.') };
  if (input.email && !EMAIL.test(input.email)) return { error: W(lang, 'Bitte eine gültige E-Mail-Adresse angeben.', 'Please enter a valid email address.', 'Escribe un correo válido.') };
  if (input.phone && !/^[+()\d\s./-]{5,40}$/.test(input.phone)) return { error: W(lang, 'Bitte eine gültige Telefonnummer angeben.', 'Please enter a valid phone number.', 'Escribe un teléfono válido.') };
  for (const k of Object.keys(input)) if (!input[k]) delete input[k];
  return { input };
}

/** Takes one lead for a project: checks, then stores it as a submission of the project's form. */
export function takeLead(app: App, p: any, ctx: Ctx): RawResult {
  const lang = langOf(p);
  try {
    if (limited(ctx.ip)) return leadAnswer(429, { error: W(lang, 'Zu viele Anfragen – bitte kurz warten.', 'Too many requests – please wait a moment.', 'Demasiadas solicitudes: espera un momento.') });
    const { input, error, bot } = leadInput(p, ctx.body);
    if (bot) return leadAnswer(200, { ok: true });
    if (!input) return leadAnswer(400, { error });
    const form = getForm(app, ensureLeadForm(app, p));
    const res: any = storeSubmission(app, planSubmission(form, input), { ip: ctx.ip });
    return leadAnswer(200, { ok: true, id: res?.id ?? res?.submission_id });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status >= 500) console.error('[ai-studio] lead', (e as Error).message);
    return leadAnswer(status, { error: status >= 500 ? W(lang, 'Das hat nicht geklappt – bitte noch einmal versuchen.', 'That did not work – please try again.', 'No funcionó, inténtalo de nuevo.') : (e as Error).message });
  }
}

export const aiStudioLeadsModule: Module = {
  name: 'ai-studio-leads',
  migrations: [
    [
      '001-library',
      `
      ALTER TABLE studio_projects ADD COLUMN template TEXT NOT NULL DEFAULT '';
      ALTER TABLE studio_projects ADD COLUMN lang TEXT NOT NULL DEFAULT '';
      ALTER TABLE studio_projects ADD COLUMN lead_form_id TEXT NOT NULL DEFAULT '';
      `,
    ],
  ],
  register(app) {
    const { db, router } = app;
    // The published app's lead address (custom domains and PGHL_APPS_ORIGIN reach it through the rewrites of ai-studio-publish).
    router.post('/apps/:slug/lead', 'public', (ctx) => {
      const s = db.get<{ project_id: string }>('SELECT project_id FROM studio_sites WHERE slug = ?', String(ctx.params.slug));
      const p = s ? db.get<any>('SELECT * FROM studio_projects WHERE id = ?', s.project_id) : undefined;
      if (!p) return leadAnswer(404, { error: 'Not found' });
      return takeLead(app, p, ctx);
    });
  },
};
