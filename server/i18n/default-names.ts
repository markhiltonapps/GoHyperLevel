import type { App } from '../core/app.js';
import { dataLang } from './data.js';
import { installContentLang } from './content-lang.js';

/**
 * Names and texts NeatoOS stores when it creates things by itself – the first project, ticket categories, task statuses,
 * role templates, the built-in assistant, telephone greetings, the first pipeline – shown to the web app in English or
 * Spanish (header x-pghl-lang). Only a value that is exactly one of these built-in German texts is replaced, so whatever
 * people typed stays as it is; saving the form stores the shown (translated) text from then on.
 *
 * Short names are only replaced in fields that hold names (NAME_KEYS) and in lists of category names; the long texts
 * below are unmistakable and replaced in any field.
 */
const NAMES: Record<string, [en: string, es: string]> = {
  Allgemein: ['General', 'General'],
  'Aufgaben ohne eigenes Projekt': ['Tasks without their own project', 'Tareas sin proyecto propio'],
  Technik: ['Technical', 'Técnico'],
  Rechnung: ['Billing', 'Facturación'],
  Reklamation: ['Complaint', 'Reclamación'],
  Offen: ['Open', 'Abierto'],
  'In Arbeit': ['In progress', 'En curso'],
  'In Prüfung': ['In review', 'En revisión'],
  Erledigt: ['Done', 'Hecho'],
  'Zu erledigen': ['To do', 'Pendiente'],
  Vertrieb: ['Sales', 'Ventas'],
  Kundenservice: ['Customer service', 'Atención al cliente'],
  Buchhaltung: ['Accounting', 'Contabilidad'],
  'Assistenz (nur lesen)': ['Assistant (read only)', 'Asistente (solo lectura)'],
  'KI-Assistent': ['AI Assistant', 'Asistente de IA'],
  'Projekt (Planung)': ['Project (planning)', 'Proyecto (planificación)'],
  Hauptmenü: ['Main menu', 'Menú principal'],
  'Neuer Lead': ['New lead', 'Nuevo lead'],
  Kontaktiert: ['Contacted', 'Contactado'],
  'Termin gebucht': ['Appointment booked', 'Cita reservada'],
  Angebot: ['Proposal sent', 'Propuesta enviada'],
  Gewonnen: ['Won', 'Ganado'],
  Neu: ['New', 'Nuevo'],
  allgemein: ['general', 'general'],
};
const TEXTS: Record<string, [en: string, es: string]> = {
  'Kontakte, Deals, Kalender und Gespräche – ohne Einstellungen.': ['Contacts, deals, calendar and conversations – no settings.', 'Contactos, oportunidades, calendario y conversaciones, sin ajustes.'],
  'Kampagnen, Websites, Formulare, Social Media, Bewertungen.': ['Campaigns, websites, forms, social media, reviews.', 'Campañas, sitios web, formularios, redes sociales, reseñas.'],
  'Posteingang, Tickets und Kontakte.': ['Inbox, tickets and contacts.', 'Bandeja de entrada, tickets y contactos.'],
  'Rechnungen und Buchhaltung, Kontakte nur lesen.': ['Invoices and accounting, contacts read only.', 'Facturas y contabilidad, contactos solo lectura.'],
  'Sieht Kontakte, Kalender und Deals, ändert nichts.': ['Sees contacts, calendar and deals, changes nothing.', 'Ve contactos, calendario y oportunidades, no cambia nada.'],
  'Alles fürs Team': ['Everything for the team', 'Todo para el equipo'],
  'Hallo, Sie haben {{location.name}} erreicht. Gerade ist leider niemand erreichbar. Bitte hinterlassen Sie nach dem Signalton Ihren Namen und Ihre Nummer – wir rufen zurück.': [
    'Hello, you have reached {{location.name}}. Unfortunately no one is available right now. Please leave your name and number after the tone and we will call you back.',
    'Hola, ha llamado a {{location.name}}. En este momento no hay nadie disponible. Deje su nombre y su número después de la señal y le devolveremos la llamada.',
  ],
  'Dieses Gespräch wird zur Qualitätssicherung aufgezeichnet. Wenn Sie damit nicht einverstanden sind, beenden Sie bitte jetzt das Gespräch.': [
    'This call is recorded for quality purposes. If you do not agree, please hang up now.',
    'Esta llamada se graba por motivos de calidad. Si no está de acuerdo, cuelgue ahora.',
  ],
  'Willkommen. Für den Vertrieb drücken Sie die 1, für den Support die 2.': ['Welcome. For sales, press 1. For support, press 2.', 'Bienvenido. Para ventas, pulse 1. Para soporte, pulse 2.'],
};
// Not 'category'/'categories': ticket categories are matched by their text (rules, filters) – they are created in the
// content language instead (services/helpdesk.ts).
const NAME_KEYS = new Set(['name', 'label', 'title', 'topic', 'description', 'status_name', 'stage_name', 'project_name', 'pipeline_name', 'role_name']);
const LIST_KEYS = new Set<string>([]);

/** One response with the built-in German names in the given language (unchanged objects are returned as they are). */
export function localizeDefaults(value: unknown, lang: 'en' | 'es'): unknown {
  const i = lang === 'en' ? 0 : 1;
  let budget = 50_000;
  const walk = (v: unknown, key: string, depth: number): unknown => {
    if (--budget < 0 || depth > 8) return v;
    if (typeof v === 'string') {
      const long = TEXTS[v];
      if (long) return long[i];
      return NAME_KEYS.has(key) && NAMES[v] ? NAMES[v][i] : v;
    }
    if (!v || typeof v !== 'object') return v;
    if (Array.isArray(v)) {
      let changed = false;
      const out = v.map((x) => {
        const y = LIST_KEYS.has(key) && typeof x === 'string' && NAMES[x] ? NAMES[x][i] : walk(x, '', depth + 1);
        if (y !== x) changed = true;
        return y;
      });
      return changed ? out : v;
    }
    let out: Record<string, unknown> | null = null;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const y = walk(x, k, depth + 1);
      if (y !== x) (out ??= { ...(v as Record<string, unknown>) })[k] = y;
    }
    return out ?? v;
  };
  return walk(value, '', 0);
}

/** Registers the filter on every signed-in answer of the web app in English or Spanish. */
export function registerDefaultNames(app: App) {
  app.resultFilters.push((ctx, _route, result) => {
    // only on an English install: a German install keeps its data German and translates chosen widgets (data.ts)
    if (installContentLang() !== 'en') return result;
    const lang = dataLang(ctx.req);
    if (!lang || ctx.method !== 'GET' || !result || typeof result !== 'object' || (result as { __raw?: boolean }).__raw) return result;
    return localizeDefaults(result, lang);
  });
}
