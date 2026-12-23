/**
 * English wording of contact timeline entries on an English sub-account (docs/telephony.md#call-log-on-the-contact).
 * The entries are stored as the server writes them (German); the contact and company timelines show them through this
 * table. Call entries first – they are what a sales team reads most; an unknown entry stays as written.
 */
const rec = (r?: string) => (r ? ' (recorded)' : '');
const RULES: [RegExp, string | ((...m: string[]) => string)][] = [
  [/^Gesprächsauswertung: /, 'Call summary: '],
  [/\n\nNächster Schritt: /, '\n\nNext step: '],
  [/^Anruf aus dem Browser von (.+?)( \(mit Aufzeichnung\))?$/, (_, who, r) => `Browser call by ${who}${rec(r)}`],
  [/^Anruf gestartet(?: von (.+?))?( \(mit Aufzeichnung\))?$/, (_, who, r) => `Call started${who ? ` by ${who}` : ''}${rec(r)}`],
  [/^Anruf im Browser angenommen von /, 'Call answered in the browser by '],
  [/^Anruf gehalten$/, 'Call put on hold'],
  [/^Eingehender Anruf \(/, 'Incoming call ('],
  [/^Ausgehender Anruf \(/, 'Outgoing call ('],
  [/^Verpasster Anruf \(außerhalb der Geschäftszeiten\)$/, 'Missed call (outside business hours)'],
  [/^Verpasster Anruf$/, 'Missed call'],
  [/^Notiz zum Anruf: /, 'Call note: '],
  [/^Voicemail erhalten \(/, 'Voicemail received ('],
  [/^Voicemail transkribiert: /, 'Voicemail transcribed: '],
  [/^Anruf weitergeleitet an /, 'Call forwarded to '],
  [/^Anruf mit Ansage übergeben an /, 'Call handed over (announced) to '],
  [/^KI-Anruf: /, 'AI call: '],
];

/** A timeline entry in English (only the parts this table knows). */
export function activityEn(summary: string): string {
  if (!summary || !/[äöüß]|Anruf|Voicemail|Gespräch|Notiz|KI-/.test(summary)) return summary;
  let out = summary;
  for (const [re, en] of RULES) out = out.replace(re, en as any);
  return out;
}
