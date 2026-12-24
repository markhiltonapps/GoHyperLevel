/**
 * The invitation and cancellation e-mails for planned Team-chat meetings (docs/team-chat.md#schedule-a-meeting): a designed
 * HTML e-mail – header picture, the host's company logo or name, the time, the agenda and a large "Join" button – plus the
 * same content as plain text. Table layout and inline styles only, so Gmail, Outlook and Apple Mail show it the same way;
 * no scripts, no web fonts. The scheduling dialog shows this exact e-mail as its preview.
 */

export type MeetingMail = {
  lang: string;
  host: string;
  company: string;
  title: string;
  /** e.g. "Thu, Dec 24, 7:00 PM CST" */
  when: string;
  durationMin: number;
  /** one agenda point per entry */
  agenda: string[];
  joinUrl: string;
  /** absolute URL of the host's company logo, or null (then the company name is shown) */
  logoUrl: string | null;
  /** absolute URL of the header picture */
  heroUrl: string;
  cancelled?: boolean;
};

type Words = {
  invite: string;
  cancelled: string;
  hello: string;
  invites: (host: string, company: string) => string;
  cancelledBy: (host: string, company: string) => string;
  when: string;
  length: (min: number) => string;
  agenda: string;
  join: string;
  noApp: string;
  calendar: string;
  orCopy: string;
  sentFor: (company: string) => string;
};

const WORDS: Record<string, Words> = {
  en: {
    invite: 'Invitation',
    cancelled: 'Cancelled',
    hello: 'Hello,',
    invites: (h, c) => `${h} from ${c} invites you to a video meeting.`,
    cancelledBy: (h, c) => `${h} from ${c} has cancelled this video meeting.`,
    when: 'When',
    length: (m) => (m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} minutes`),
    agenda: 'Agenda',
    join: 'Join the meeting',
    noApp: 'No account or app needed – it opens in your browser.',
    calendar: 'The attached file adds the meeting to your calendar (Google, Outlook or Apple).',
    orCopy: 'Button not working? Copy this link into your browser:',
    sentFor: (c) => `Sent on behalf of ${c}`,
  },
  de: {
    invite: 'Einladung',
    cancelled: 'Abgesagt',
    hello: 'Hallo,',
    invites: (h, c) => `${h} von ${c} lädt dich zu einer Videobesprechung ein.`,
    cancelledBy: (h, c) => `${h} von ${c} hat diese Videobesprechung abgesagt.`,
    when: 'Wann',
    length: (m) => (m % 60 === 0 ? `${m / 60} Stunde${m === 60 ? '' : 'n'}` : `${m} Minuten`),
    agenda: 'Agenda',
    join: 'An der Besprechung teilnehmen',
    noApp: 'Ohne Konto oder App – öffnet sich im Browser.',
    calendar: 'Mit der angehängten Datei landet der Termin in deinem Kalender (Google, Outlook oder Apple).',
    orCopy: 'Der Knopf geht nicht? Kopiere diesen Link in den Browser:',
    sentFor: (c) => `Gesendet im Auftrag von ${c}`,
  },
  es: {
    invite: 'Invitación',
    cancelled: 'Cancelada',
    hello: 'Hola:',
    invites: (h, c) => `${h} de ${c} te invita a una videollamada.`,
    cancelledBy: (h, c) => `${h} de ${c} ha cancelado esta videollamada.`,
    when: 'Cuándo',
    length: (m) => (m % 60 === 0 ? `${m / 60} hora${m === 60 ? '' : 's'}` : `${m} minutos`),
    agenda: 'Agenda',
    join: 'Unirse a la reunión',
    noApp: 'Sin cuenta ni app: se abre en el navegador.',
    calendar: 'El archivo adjunto añade la reunión a tu calendario (Google, Outlook o Apple).',
    orCopy: '¿El botón no funciona? Copia este enlace en el navegador:',
    sentFor: (c) => `Enviado en nombre de ${c}`,
  },
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The agenda as typed in the dialog: one point per line, list marks ("-", "1.", "•") removed, at most 15 points. */
export function agendaLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*•–]|\d{1,2}[.)])\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 15)
    .map((l) => l.slice(0, 200));
}

export function meetingMail(m: MeetingMail): { subject: string; html: string; text: string } {
  const W = WORDS[m.lang] ?? WORDS.en;
  const subject = `${m.cancelled ? W.cancelled : W.invite}: ${m.title} – ${m.when}`.slice(0, 200);
  const lead = m.cancelled ? W.cancelledBy(m.host, m.company) : W.invites(m.host, m.company);

  const text = [
    W.hello,
    '',
    lead,
    '',
    m.title,
    `${W.when}: ${m.when} (${W.length(m.durationMin)})`,
    ...(m.agenda.length && !m.cancelled ? ['', `${W.agenda}:`, ...m.agenda.map((a, i) => `${i + 1}. ${a}`)] : []),
    ...(m.cancelled ? [] : ['', `${W.join}: ${m.joinUrl}`, W.noApp, '', W.calendar]),
  ].join('\n');

  const accent = m.cancelled ? '#b91c1c' : '#2563eb';
  const brand = m.logoUrl
    ? `<img src="${esc(m.logoUrl)}" alt="${esc(m.company)}" height="36" style="display:block;height:36px;max-width:180px;border:0;outline:none;">`
    : `<span style="font-size:17px;font-weight:700;color:#0f172a;">${esc(m.company)}</span>`;
  const agenda =
    m.agenda.length && !m.cancelled
      ? `<tr><td style="padding:22px 32px 0;">
          <div style="font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#64748b;margin:0 0 10px;">${esc(W.agenda)}</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
            ${m.agenda
              .map(
                (a, i) => `<tr>
              <td width="34" valign="top" style="padding:0 0 10px;"><div style="width:24px;height:24px;line-height:24px;border-radius:12px;background:#eff6ff;color:${accent};font-size:12px;font-weight:700;text-align:center;">${i + 1}</div></td>
              <td valign="top" style="padding:2px 0 10px;font-size:15px;line-height:21px;color:#1e293b;">${esc(a)}</td>
            </tr>`,
              )
              .join('')}
          </table>
        </td></tr>`
      : '';
  const join = m.cancelled
    ? ''
    : `<tr><td align="center" style="padding:26px 32px 6px;">
        <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:separate;"><tr>
          <td align="center" bgcolor="${accent}" style="border-radius:10px;background:${accent};">
            <a href="${esc(m.joinUrl)}" target="_blank" style="display:inline-block;padding:15px 34px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">&#9654;&nbsp; ${esc(W.join)}</a>
          </td>
        </tr></table>
        <div style="font-size:13px;color:#64748b;margin-top:10px;">${esc(W.noApp)}</div>
      </td></tr>
      <tr><td style="padding:18px 32px 0;">
        <div style="font-size:13px;line-height:19px;color:#64748b;">&#128197;&nbsp; ${esc(W.calendar)}</div>
        <div style="font-size:12px;line-height:18px;color:#94a3b8;margin-top:12px;">${esc(W.orCopy)}<br><a href="${esc(m.joinUrl)}" style="color:${accent};word-break:break-all;">${esc(m.joinUrl)}</a></div>
      </td></tr>`;

  const html = `<!DOCTYPE html>
<html lang="${esc(m.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(`${m.title} – ${m.when}`)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;border-collapse:collapse;">
  <tr><td align="center" style="padding:28px 12px;">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;border-collapse:separate;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;box-shadow:0 6px 24px rgba(15,23,42,.08);">
      <tr><td style="padding:20px 32px;border-bottom:1px solid #e2e8f0;">${brand}</td></tr>
      <tr><td style="padding:0;line-height:0;"><img src="${esc(m.heroUrl)}" width="600" alt="" style="display:block;width:100%;max-width:600px;height:auto;border:0;${m.cancelled ? 'filter:grayscale(1);opacity:.6;' : ''}"></td></tr>
      <tr><td style="padding:28px 32px 0;">
        <div style="display:inline-block;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${accent};background:${m.cancelled ? '#fef2f2' : '#eff6ff'};border-radius:999px;padding:5px 12px;">${esc(m.cancelled ? W.cancelled : W.invite)}</div>
        <h1 style="margin:14px 0 8px;font-size:26px;line-height:32px;font-weight:800;color:#0f172a;${m.cancelled ? 'text-decoration:line-through;' : ''}">${esc(m.title)}</h1>
        <p style="margin:0;font-size:15px;line-height:22px;color:#475569;">${esc(W.hello)} ${esc(lead)}</p>
      </td></tr>
      <tr><td style="padding:20px 32px 0;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;border-collapse:separate;">
          <tr>
            <td width="56" align="center" valign="middle" style="padding:16px 0 16px 16px;"><div style="width:40px;height:40px;line-height:40px;border-radius:10px;background:${accent};color:#ffffff;font-size:20px;text-align:center;">&#128339;</div></td>
            <td valign="middle" style="padding:16px;">
              <div style="font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#64748b;">${esc(W.when)}</div>
              <div style="font-size:16px;font-weight:700;color:#0f172a;margin-top:2px;">${esc(m.when)}</div>
              <div style="font-size:14px;color:#475569;margin-top:2px;">${esc(W.length(m.durationMin))} · ${esc(m.host)}</div>
            </td>
          </tr>
        </table>
      </td></tr>
      ${agenda}
      ${join}
      <tr><td style="padding:28px 32px;"><div style="border-top:1px solid #e2e8f0;padding-top:16px;font-size:12px;color:#94a3b8;">${esc(W.sentFor(m.company))}</div></td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
  return { subject, html, text };
}
