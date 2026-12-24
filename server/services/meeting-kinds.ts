/**
 * The kinds of meeting a recording's AI summary can be written for (docs/team-chat.md#meeting-types): a job interview gets
 * strengths, concerns and a recommendation, a sales call needs, objections and next steps, and so on. Besides the common
 * summary, decisions and action items, each kind asks for its own sections, in the sub-account's language.
 * The browser shows the same list (web/src/meet/kinds.ts – the keys must match).
 */

export const MEETING_KINDS = ['general', 'internal', 'one_on_one', 'standup', 'sales', 'client', 'interview', 'kickoff', 'brainstorm', 'training', 'support', 'board'] as const;
export type MeetingKind = (typeof MEETING_KINDS)[number];
export const isMeetingKind = (v: unknown): v is MeetingKind => typeof v === 'string' && (MEETING_KINDS as readonly string[]).includes(v);

type Lang = 'en' | 'de' | 'es';
type KindDef = {
  /** what kind of conversation it is, for the AI */
  about: string;
  /** what the summary paragraph should focus on */
  focus: string;
  /** the extra sections, in each language */
  sections: Record<Lang, string[]>;
};

export const KIND_DEFS: Record<MeetingKind, KindDef> = {
  general: {
    about: 'a meeting',
    focus: 'what was discussed and the outcome',
    sections: { en: [], de: [], es: [] },
  },
  internal: {
    about: 'an internal team meeting',
    focus: 'the updates shared, problems raised and what the team agreed',
    sections: { en: ['Updates', 'Blockers and risks'], de: ['Neuigkeiten', 'Hindernisse und Risiken'], es: ['Novedades', 'Bloqueos y riesgos'] },
  },
  one_on_one: {
    about: 'a one-on-one between a manager and a team member',
    focus: 'how the person is doing, what is going well, what is hard and what was agreed',
    sections: { en: ['Wins', 'Challenges', 'Feedback given', 'Goals and development'], de: ['Erfolge', 'Herausforderungen', 'Gegebenes Feedback', 'Ziele und Entwicklung'], es: ['Logros', 'Retos', 'Comentarios dados', 'Objetivos y desarrollo'] },
  },
  standup: {
    about: 'a short daily stand-up',
    focus: 'progress since the last stand-up, the plan and anything blocking people – keep it short',
    sections: { en: ['Done since last time', 'Planned next', 'Blockers'], de: ['Seit dem letzten Mal erledigt', 'Als Nächstes geplant', 'Hindernisse'], es: ['Hecho desde la última vez', 'Lo siguiente', 'Bloqueos'] },
  },
  sales: {
    about: 'a sales call with a prospect or customer',
    focus: 'what the prospect needs, how they reacted and where the deal stands',
    sections: { en: ['Needs and pain points', 'Objections and concerns', 'Budget and timeline', 'Decision makers', 'Next steps', 'Deal outlook'], de: ['Bedarf und Probleme', 'Einwände und Bedenken', 'Budget und Zeitplan', 'Entscheider', 'Nächste Schritte', 'Einschätzung'], es: ['Necesidades y problemas', 'Objeciones y dudas', 'Presupuesto y plazos', 'Quién decide', 'Próximos pasos', 'Perspectiva de la venta'] },
  },
  client: {
    about: 'a check-in with an existing client',
    focus: 'how the client feels about the work, what they asked for and what happens next',
    sections: { en: ['Client feedback', 'Requests and changes', 'Risks to the relationship', 'Next steps'], de: ['Rückmeldung des Kunden', 'Wünsche und Änderungen', 'Risiken für die Zusammenarbeit', 'Nächste Schritte'], es: ['Opinión del cliente', 'Peticiones y cambios', 'Riesgos para la relación', 'Próximos pasos'] },
  },
  interview: {
    about: 'a job interview',
    focus: 'the candidate’s background and how they came across – fair and factual, only from what was said',
    sections: { en: ['Background and experience', 'Strengths', 'Concerns', 'Questions the candidate asked', 'Recommendation'], de: ['Werdegang und Erfahrung', 'Stärken', 'Bedenken', 'Fragen des Bewerbers', 'Empfehlung'], es: ['Trayectoria y experiencia', 'Puntos fuertes', 'Dudas', 'Preguntas del candidato', 'Recomendación'] },
  },
  kickoff: {
    about: 'a project kickoff',
    focus: 'what the project is for, what is in and out of scope, and how the work starts',
    sections: { en: ['Goals', 'Scope', 'Roles and owners', 'Timeline and milestones', 'Risks and open questions'], de: ['Ziele', 'Umfang', 'Rollen und Verantwortliche', 'Zeitplan und Meilensteine', 'Risiken und offene Fragen'], es: ['Objetivos', 'Alcance', 'Roles y responsables', 'Plazos e hitos', 'Riesgos y preguntas abiertas'] },
  },
  brainstorm: {
    about: 'a brainstorming session',
    focus: 'the ideas that came up and which ones the group liked best',
    sections: { en: ['Ideas', 'Favorites', 'Open questions'], de: ['Ideen', 'Favoriten', 'Offene Fragen'], es: ['Ideas', 'Favoritas', 'Preguntas abiertas'] },
  },
  training: {
    about: 'a training session or workshop',
    focus: 'what was taught and the key things to remember',
    sections: { en: ['Key lessons', 'Examples and tips', 'Questions asked', 'Materials and follow-up'], de: ['Wichtigste Inhalte', 'Beispiele und Tipps', 'Gestellte Fragen', 'Unterlagen und Nacharbeit'], es: ['Lecciones clave', 'Ejemplos y consejos', 'Preguntas planteadas', 'Materiales y seguimiento'] },
  },
  support: {
    about: 'a customer support or troubleshooting call',
    focus: 'the problem, what was tried and whether it was solved',
    sections: { en: ['The problem', 'Steps tried', 'Resolution', 'Follow-up'], de: ['Das Problem', 'Versuchte Schritte', 'Lösung', 'Nachfassen'], es: ['El problema', 'Pasos probados', 'Solución', 'Seguimiento'] },
  },
  board: {
    about: 'a board or investor update',
    focus: 'the state of the business, the numbers shared and what was asked of the board or investors',
    sections: { en: ['Highlights', 'Key numbers', 'Challenges', 'Asks', 'Board feedback'], de: ['Höhepunkte', 'Wichtige Zahlen', 'Herausforderungen', 'Bitten', 'Rückmeldung des Gremiums'], es: ['Lo más destacado', 'Cifras clave', 'Retos', 'Peticiones', 'Opinión del consejo'] },
  },
};

const lang3 = (lang: string): Lang => (lang === 'de' || lang === 'es' ? lang : 'en');
export const kindSections = (kind: MeetingKind, lang: string) => KIND_DEFS[kind].sections[lang3(lang)];

/** The instruction for the AI: what kind of meeting it was and which sections to fill. */
export function kindInstructions(kind: MeetingKind, lang: string): string {
  const d = KIND_DEFS[kind];
  const sections = kindSections(kind, lang);
  return [
    `This is the transcript of ${d.about} (with time marks). In the summary (3–6 sentences) focus on ${d.focus}.`,
    sections.length
      ? `Also fill "sections" with exactly these sections, in this order and with these titles: ${sections.map((s) => `"${s}"`).join(', ')}. Each holds a list of short points; leave a list empty when the transcript says nothing about it.`
      : 'Leave "sections" empty.',
  ].join(' ');
}
