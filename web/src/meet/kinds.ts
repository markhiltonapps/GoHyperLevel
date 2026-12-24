// The meeting types a recording's AI summary is written for (docs/team-chat.md#meeting-types). The keys match
// server/services/meeting-kinds.ts, which holds what the AI is asked for each one.
import { useT } from '../i18n';

export const MEETING_KINDS = ['general', 'internal', 'one_on_one', 'standup', 'sales', 'client', 'interview', 'kickoff', 'brainstorm', 'training', 'support', 'board'] as const;
export type MeetingKind = (typeof MEETING_KINDS)[number];
export const isMeetingKind = (v: unknown): v is MeetingKind => typeof v === 'string' && (MEETING_KINDS as readonly string[]).includes(v);

const LAST = 'pghl.meet.kind';
/** The type picked last time a recording started (most teams record the same kind of meeting again). */
export const lastKind = (): MeetingKind => {
  try {
    const v = localStorage.getItem(LAST);
    return isMeetingKind(v) ? v : 'general';
  } catch {
    return 'general';
  }
};
export const rememberKind = (k: MeetingKind) => {
  try {
    localStorage.setItem(LAST, k);
  } catch {
    /* private mode */
  }
};

/** Name and what the summary then looks at, for each type, in the person's language. */
export function useMeetingKinds() {
  const t = useT('meet');
  // prettier-ignore
  const names: Record<MeetingKind, [string, string]> = {
    general: [t('Allgemein'), t('Zusammenfassung, Entscheidungen und Aufgaben')],
    internal: [t('Internes Teammeeting'), t('Neuigkeiten, Hindernisse und Risiken')],
    one_on_one: [t('Einzelgespräch'), t('Erfolge, Herausforderungen, Feedback und Ziele')],
    standup: [t('Stand-up'), t('Erledigt, als Nächstes geplant, Hindernisse')],
    sales: [t('Verkaufsgespräch'), t('Bedarf, Einwände, Budget, Entscheider und nächste Schritte')],
    client: [t('Kundentermin'), t('Rückmeldung, Wünsche, Risiken und nächste Schritte')],
    interview: [t('Vorstellungsgespräch'), t('Werdegang, Stärken, Bedenken und Empfehlung')],
    kickoff: [t('Projektstart'), t('Ziele, Umfang, Rollen, Zeitplan und Risiken')],
    brainstorm: [t('Brainstorming'), t('Ideen, Favoriten und offene Fragen')],
    training: [t('Schulung oder Workshop'), t('Wichtigste Inhalte, Tipps, Fragen und Unterlagen')],
    support: [t('Support-Gespräch'), t('Problem, versuchte Schritte, Lösung und Nachfassen')],
    board: [t('Vorstand oder Investoren'), t('Höhepunkte, Zahlen, Herausforderungen und Bitten')],
  };
  const list = MEETING_KINDS.map((id) => ({ id, label: names[id][0], hint: names[id][1] }));
  return { list, name: (k: string) => (isMeetingKind(k) ? names[k][0] : names.general[0]) };
}
