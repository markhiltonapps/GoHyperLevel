/**
 * Pure rules of the review management (modules/review-manager.ts): which review may be answered automatically, what a
 * reply must not contain, the consent wording. No database, no network – everything here is enforced in code, not
 * only asked of the AI in its prompt.
 */

export type ReplyMode = 'off' | 'draft' | 'approve' | 'auto';
export const REPLY_MODES: ReplyMode[] = ['off', 'draft', 'approve', 'auto'];

/** Only these star ratings are ever answered without a person approving the reply. */
export const AUTO_MIN_RATING = 4;

const COMPLAINT_WORDS = [
  // English
  'but', 'however', 'unfortunately', 'although', 'though', 'except', 'only issue', 'only problem', 'wish', 'could be better', 'could have been',
  'slow', 'late', 'wait', 'waited', 'waiting', 'rude', 'unfriendly', 'dirty', 'expensive', 'overpriced', 'pricey', 'disappoint', 'problem', 'issue',
  'complain', 'mistake', 'wrong', 'broken', 'cold', 'noisy', 'loud', 'never', 'not ', "n't", 'poor', 'bad', 'worse', 'worst', 'missing', 'forgot',
  'refund', 'charged', 'billing', 'manager', 'improve', 'needs work', 'meh', 'okay', 'ok ', 'average', 'mediocre',
  // German
  'aber', 'jedoch', 'leider', 'allerdings', 'obwohl', 'nur schade', 'schade', 'lange', 'warten', 'wartezeit', 'unfreundlich', 'teuer', 'dreckig',
  'schmutzig', 'enttäusch', 'problem', 'fehler', 'falsch', 'kaputt', 'kalt', 'laut', 'nie ', 'nicht', 'kein', 'schlecht', 'verbesser', 'beschwer',
  // Spanish
  'pero', 'sin embargo', 'lamentablemente', 'aunque', 'lento', 'tarde', 'espera', 'grosero', 'sucio', 'caro', 'decepcion', 'decepción', 'problema',
  'error', 'roto', 'frío', 'ruidoso', 'nunca', 'no ', 'malo', 'peor', 'mejorar', 'queja',
];

/**
 * Does the review text criticise anything? Deliberately cautious: a false alarm only means a person looks at the
 * reply first; a missed complaint would mean a cheerful automatic reply to criticism.
 */
export function hasComplaint(text: string): boolean {
  const t = ` ${String(text ?? '').toLowerCase().replace(/\s+/g, ' ')} `;
  if (!t.trim()) return false;
  return COMPLAINT_WORDS.some((w) => (w.endsWith(' ') || w.includes("'") || w.length > 6 ? t.includes(w) : new RegExp(`[^\\p{L}]${escapeRe(w)}[^\\p{L}]`, 'u').test(t)));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Words a healthcare reply must never contain: they would confirm someone was a patient or touch care, staff or money. */
const HEALTHCARE_WORDS: Record<'en' | 'de' | 'es', string[]> = {
  en: [
    'patient', 'visit', 'appointment', 'treatment', 'treated', 'procedure', 'surgery', 'therapy', 'diagnos', 'prescri', 'medication', 'exam ', 'exams',
    'examination', 'checkup', 'check-up', 'doctor', 'dr.', 'dentist', 'hygienist', 'nurse', 'physician', 'therapist', 'staff', 'billing', 'bill ',
    'bills', 'invoice', 'insurance', 'copay', 'co-pay', 'claim', 'care team', 'your care', 'your health', 'symptom', 'injury', 'came in', 'your stay',
  ],
  de: [
    'patient', 'besuch', 'termin', 'behandlung', 'behandelt', 'eingriff', 'operation', 'therapie', 'diagnose', 'rezept', 'medikament', 'untersuchung',
    'arzt', 'ärztin', 'zahnarzt', 'praxisteam', 'personal', 'mitarbeiter', 'rechnung', 'abrechnung', 'versicherung', 'krankenkasse', 'beschwerden',
  ],
  es: [
    'paciente', 'visita', 'cita', 'tratamiento', 'tratado', 'cirugía', 'terapia', 'diagnóstico', 'receta', 'medicamento', 'examen', 'médico', 'doctor',
    'dentista', 'enfermer', 'personal', 'factura', 'facturación', 'seguro', 'síntoma',
  ],
};

/** The healthcare words found in a reply (empty = fine). `lang`: the reply's language; unknown = all lists. */
export function healthcareProblems(reply: string, lang = ''): string[] {
  const t = ` ${String(reply ?? '').toLowerCase()} `;
  const key = lang.slice(0, 2) as 'en' | 'de' | 'es';
  const words = HEALTHCARE_WORDS[key] ?? [...HEALTHCARE_WORDS.en, ...HEALTHCARE_WORDS.de, ...HEALTHCARE_WORDS.es];
  const found = new Set<string>();
  for (const w of words) if (new RegExp(`(^|[^\\p{L}])${escapeRe(w)}`, 'u').test(t)) found.add(w.trim());
  return [...found];
}

/** Em and en dashes become a comma or a plain hyphen: replies never use them. */
export function cleanDashes(text: string): string {
  return String(text ?? '')
    .replace(/\s*[—–]\s*(?=\S)/g, ', ')
    .replace(/[—–]/g, '-')
    .replace(/,\s*,/g, ',')
    .replace(/ ,/g, ',');
}

const sentencesOf = (text: string) =>
  String(text ?? '')
    .split(/\n{2,}/)[0]
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => /\p{L}/u.test(s));

/**
 * What keeps a reply from being posted without a person: em dashes, length, links, placeholders. `signature` is
 * left out of the sentence count. A person approving a reply may override length, not the healthcare rules.
 */
export function qualityProblems(reply: string, signature = ''): string[] {
  const out: string[] = [];
  const body = signature.trim() ? String(reply).replace(signature.trim(), '').trim() : String(reply).trim();
  if (!body) return ['empty'];
  if (/[—–]/.test(body)) out.push('dash');
  const n = sentencesOf(body).length;
  if (n < 2 || n > 3) out.push('sentences');
  if (body.length > 600) out.push('length');
  if (/https?:\/\/|www\./i.test(body)) out.push('link');
  if (/\[[^\]]*\]|\{\{|<[a-z]/i.test(body)) out.push('placeholder');
  return out;
}

/**
 * The first name to greet with, if the Google name looks like a real person's name; otherwise ''. Never the last name
 * (Google's policy on personal information).
 */
export function firstNameOf(author: string): string {
  const a = String(author ?? '').trim();
  if (!a || /google|user|nutzer|usuario|anonym|customer|guest|^a\s|\d|@|\.(com|de|net)/i.test(a)) return '';
  const first = a.split(/\s+/)[0].replace(/[^\p{L}'-]/gu, '');
  if (first.length < 2 || first.length > 20) return '';
  if (first === first.toUpperCase() && first.length > 3) return '';
  if (first[0] !== first[0].toUpperCase()) return '';
  return first;
}

export interface Consent {
  reply: boolean;
  auto: boolean;
}

export interface Decision {
  /** auto = may be posted by the job; approve = waits for a person; draft = draft only on the review; none = nothing automatic. */
  route: 'auto' | 'approve' | 'draft' | 'none';
  reason: string;
}

/**
 * Where a new review goes. `hasReply`: Google already shows a reply. Called when the review arrives and again
 * (with the review as Google has it then) right before an automatic post.
 */
export function decide(o: { mode: ReplyMode; rating: number; text: string; healthcare: boolean; consent: Consent; hasReply: boolean }): Decision {
  if (o.hasReply) return { route: 'none', reason: 'already_replied' };
  if (o.mode === 'off') return { route: 'none', reason: 'mode_off' };
  if (o.mode === 'draft') return { route: 'draft', reason: 'mode_draft' };
  if (o.mode === 'approve') return { route: 'approve', reason: 'mode_approve' };
  // mode auto: every reason to let a person decide first
  if (!(o.rating >= AUTO_MIN_RATING)) return { route: 'approve', reason: 'low_rating' };
  if (o.healthcare) return { route: 'approve', reason: 'healthcare' };
  if (!o.consent.reply || !o.consent.auto) return { route: 'approve', reason: 'no_auto_consent' };
  if (hasComplaint(o.text)) return { route: 'approve', reason: 'complaint' };
  return { route: 'auto', reason: 'ok' };
}

export const CONSENT_VERSION = '2026-12-1';

/** The exact text the business owner agrees to; stored verbatim with the consent. */
export function consentText(lang: string, o: { business: string; agency: string; auto: boolean }): string {
  const b = o.business || 'the business';
  const a = o.agency || 'our agency';
  if (lang === 'de')
    return `Ich bin Inhaber oder berechtigter Vertreter von ${b} und erlaube ${a}, in unserem Namen öffentlich auf Google-Rezensionen zu antworten. Antworten auf 1 bis 3 Sterne werden mir vorher zur Freigabe gezeigt.${o.auto ? ` Zusätzlich erlaube ich, dass Antworten auf 4- und 5-Sterne-Rezensionen ohne Kritik automatisch veröffentlicht werden.` : ''} Ich kann diese Erlaubnis jederzeit widerrufen.`;
  if (lang === 'es')
    return `Soy propietario o representante autorizado de ${b} y autorizo a ${a} a responder públicamente a las reseñas de Google en nuestro nombre. Las respuestas a reseñas de 1 a 3 estrellas se me mostrarán antes para que las apruebe.${o.auto ? ` Además, autorizo que las respuestas a reseñas de 4 y 5 estrellas sin críticas se publiquen automáticamente.` : ''} Puedo retirar este permiso en cualquier momento.`;
  return `I am the owner or an authorized representative of ${b}, and I allow ${a} to reply publicly to Google reviews on our behalf. Replies to 1 to 3 star reviews are shown to me for approval first.${o.auto ? ` I also allow replies to 4 and 5 star reviews without criticism to be posted automatically.` : ''} I can withdraw this permission at any time.`;
}

/** Minutes until the next automatic reply: a random gap between min and max (whole seconds). */
export function nextGapMs(minMinutes: number, maxMinutes: number, rnd = Math.random()): number {
  const lo = Math.max(1, Math.min(minMinutes, maxMinutes));
  const hi = Math.max(lo, maxMinutes);
  return Math.round((lo + (hi - lo) * rnd) * 60) * 1000;
}
