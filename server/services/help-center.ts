/**
 * The Help Center (docs/help-center.md): the guides in docs/ as a searchable knowledge base inside the app, grouped by
 * topic. Pure helpers – reading the files and who may see which guide stay in modules/academy.ts. The same ranking
 * answers the assistant's "how do I …" questions (ghl_app_help, docs/agent.md#app-help).
 */

/** Words of a help question worth searching for: no filler, plural "s" dropped ("rooms" finds "room"). */
const HELP_STOP = new Set('how the and for with can what where when does this that are you your get use want need into from have please about which there here then also just some show tell find make wie und der die das ist ein eine mit für wo was kann ich mein meine como para con que una los las por donde puedo'.split(' '));
export function helpWords(q: string): string[] {
  const out = q
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !HELP_STOP.has(w))
    .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
  return [...new Set(out)];
}

/** Pages written for developers and operators: still found, but ranked below the user guides. */
const DEV_DOC = /^(api|architecture|security-review-.*|roadmap|performance|incident-runbook|translating|a2ui|mcp-client|cognee)$/;

/**
 * Rank help sections for a question: rare words weigh more than common ones (IDF), a word in the heading counts
 * extra, sections with every word win, developer pages count a third.
 */
export function rankHelp<T extends { doc: string; head: string; body: string }>(parts: T[], words: string[]): (T & { score: number })[] {
  const n = parts.length || 1;
  const idf = new Map(words.map((w) => [w, Math.log(1 + n / (1 + parts.filter((p) => p.body.includes(w)).length))]));
  const out: (T & { score: number })[] = [];
  for (const p of parts) {
    let score = 0;
    let found = 0;
    for (const w of words) {
      const hits = p.body.split(w).length - 1;
      if (!hits) continue;
      found++;
      score += (Math.min(hits, 6) + (p.head.includes(w) ? 6 : 0)) * (idf.get(w) ?? 1);
    }
    if (!score) continue;
    score *= (found / words.length) ** 2;
    // the words side by side ("video call") beat the same words scattered over a long page
    if (words.length > 1 && p.body.includes(words.join(' '))) score *= 2.5;
    if (DEV_DOC.test(p.doc)) score /= 3;
    out.push({ ...p, score });
  }
  return out;
}

/** A topic of the Help Center. Labels are German message IDs (catalog `help`); `agency` topics are for agency admins only. */
export type HelpCategory = { id: string; label: string; icon: string; blurb: string; docs: string[]; agency?: boolean };

export const HELP_CATEGORIES: HelpCategory[] = [
  { id: 'start', label: 'Erste Schritte', icon: 'academy', blurb: 'Die App kennenlernen, installieren und dein Profil einrichten', docs: ['help-center', 'handbook', 'academy', 'profile', 'app', 'ios-web-app', 'undo'] },
  { id: 'ai', label: 'KI-Assistent & Agenten', icon: 'bot', blurb: 'Der Assistent, Chat- und Telefon-Agenten, KI-Bilder und -Videos', docs: ['ai-assistant', 'voice', 'site-ai', 'workflow-ai', 'genmedia'] },
  { id: 'team', label: 'Team-Chat & Meetings', icon: 'chat', blurb: 'Chatten, Videoanrufe, Meetings planen, Wiki und Whiteboard', docs: ['team-chat', 'wiki', 'canvas', 'living-boards', 'collaboration', 'office'] },
  { id: 'conversations', label: 'Nachrichten & Kanäle', icon: 'inbox', blurb: 'Posteingang, E-Mail, SMS, WhatsApp, Instagram und Telefon', docs: ['team-inbox', 'channels', 'meta-channels', 'mailbox-sync', 'telephony', 'ten-dlc', 'social-comments', 'comment-to-dm'] },
  { id: 'crm', label: 'Kontakte, Verkauf & Termine', icon: 'contacts', blurb: 'Kontakte, Deals, Projekte, Kalender und Buchungen', docs: ['sales', 'objects', 'custom-values', 'projects', 'team-calendars', 'booking', 'reputation'] },
  { id: 'marketing', label: 'Marketing & Websites', icon: 'campaigns', blurb: 'E-Mail-Kampagnen, Websites, Formulare, Social Media und Anzeigen', docs: ['email-marketing', 'email-builder', 'email-tracking', 'deliverability', 'sites', 'forms', 'social-planner', 'ads-manager', 'growth', 'referrals', 'webinars', 'video-studio', 'visibility', 'consent'] },
  { id: 'money', label: 'Rechnungen & Zahlungen', icon: 'invoices', blurb: 'Rechnungen, Zahlungen, Online-Shop und Mahnungen', docs: ['invoicing', 'stripe', 'store', 'payment-plans', 'dunning', 'sepa', 'backoffice'] },
  { id: 'service', label: 'Kundenservice & Kurse', icon: 'service', blurb: 'Tickets, Hilfe-Center für deine Kunden, Kurse, Community und Berichte', docs: ['helpdesk', 'courses', 'quizzes-certificates', 'community', 'reports', 'library'] },
  { id: 'agency', label: 'Agentur & Einrichtung', icon: 'agency', blurb: 'Sub-Accounts verkaufen, Anmeldung, Integrationen, Aussehen und Datensicherung', docs: ['saas', 'auth', 'integrations', 'ai-providers', 'theming', 'apps', 'werkstatt', 'umzug', 'backups'], agency: true },
];

/** Every guide the Help Center lists for customers (sub-account logins), on top of the academy's own pages. */
export const HELP_MEMBER_DOCS = HELP_CATEGORIES.filter((c) => !c.agency).flatMap((c) => c.docs);

/** Title (first `#` heading) and a one-line summary (first real paragraph, Markdown stripped) of a guide. */
export function guideInfo(markdown: string, fallback: string): { title: string; summary: string } {
  const title = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? fallback;
  const body = markdown.split(/^#\s+.+$/m)[1] ?? markdown;
  const para =
    body
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .find((p) => p && !/^(#|<|\||[-*]\s|>|```|\*\*(English|Deutsch|Español)\*\*)/.test(p)) ?? '';
  return { title: plain(title), summary: cut(plain(para).replace(/\s+/g, ' '), 180) };
}

/** Section headings (## and ###) of a guide, for the table of contents. */
export const guideSections = (markdown: string): string[] =>
  [...markdown.replace(/```[\s\S]*?```/g, '').matchAll(/^#{2,3}\s+(.+)$/gm)].map((m) => plain(m[1]!)).filter(Boolean);

/** A guide split at its headings, ready for rankHelp. */
export function guideParts(doc: string, title: string, markdown: string) {
  return markdown
    .replace(/```[\s\S]*?```/g, '')
    .split(/\n(?=#{1,3}\s)/)
    .map((text) => {
      const raw = text.match(/^(#{1,3})\s+(.+)/);
      const heading = raw ? plain(raw[2]!) : title;
      return { doc, title, heading, top: !raw || raw[1] === '#', text, head: heading.toLowerCase(), body: text.toLowerCase() };
    });
}

/** The part of a section around the first word searched for, as plain text. */
export function snippet(text: string, words: string[], max = 220): string {
  const body = plain(text.replace(/^#{1,3}\s+.+$/m, '')).replace(/\s+/g, ' ').trim();
  const low = body.toLowerCase();
  const at = Math.min(...words.map((w) => low.indexOf(w)).filter((i) => i >= 0), body.length);
  const start = at >= body.length || at < 60 ? 0 : body.lastIndexOf(' ', at - 50) + 1;
  const out = body.slice(start, start + max);
  return (start ? '… ' : '') + out + (start + max < body.length ? ' …' : '');
}

/** Markdown as plain text: links keep their words, marks and HTML go. */
export const plain = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]+/g, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .trim();

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, s.lastIndexOf(' ', n - 1) > n / 2 ? s.lastIndexOf(' ', n - 1) : n - 1)} …` : s);
