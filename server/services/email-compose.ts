import type { App, LocationRow } from '../core/app.js';
import { bad } from '../core/http.js';
import { escapeHtml, htmlToText } from './email-render.js';

/**
 * The contact composer's e-mail (POST /api/messages, docs/team-inbox.md#send-an-email-or-text-to-a-contact-from-the-contact-page):
 * formatted text from the editor (bold, italic, underline, lists, links), the writer's own signature per sub-account, and attachments.
 * Attachments are kept with the message (`message_attachments`, bytes in the database, served only to signed-in people as a download).
 */

/** Tags the editor may produce; everything else is dropped (its text stays). No attributes except a checked href on links. */
const KEEP = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'p', 'br', 'div', 'ul', 'ol', 'li', 'a', 'blockquote', 'h2', 'h3']);
const ALIAS: Record<string, string> = { strike: 's', del: 's', ins: 'u', h1: 'h2' };
const LINK_SCHEMES = ['http', 'https', 'mailto', 'tel'];

function decode(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_m, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" })[e] ?? '');
}

/** A safe link target, or '' (javascript:, data: and the like never go out). */
export function safeHref(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const v = decode(raw).replace(/[\s\u0000-\u001f]/g, '');
  if (!v) return '';
  const scheme = v.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
  if (scheme) return LINK_SCHEMES.includes(scheme) ? v : '';
  // "www.example.com" typed without a scheme
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(v) ? `https://${v}` : '';
}

/** A picture in a signature (a logo): an https address only – no data: or javascript: – and a width the mail programs keep. */
function signatureImage(attrs: string): string {
  const attr = (n: string) => attrs.match(new RegExp(`\\b${n}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>"']+))`, 'i'))?.slice(2).find((x) => x !== undefined) ?? '';
  // eslint-disable-next-line no-control-regex
  const src = decode(attr('src')).replace(/[\s\u0000-\u001f]/g, '');
  if (!/^https:\/\/[^\s"'<>]+$/i.test(src) || src.length > 1000) return '';
  const w = Math.round(Number(attr('width')));
  const width = Number.isFinite(w) && w >= 16 ? Math.min(w, 600) : 200;
  const alt = decode(attr('alt')).slice(0, 120);
  return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="${width}" style="max-width:100%;height:auto;border:0">`;
}

/** Text or a picture: a signature that is only a logo still counts. */
export const hasContent = (html: string) => !!htmlToText(html).trim() || /<img\b/i.test(html);

/**
 * The editor's HTML reduced to a short allow-list: no scripts, styles, handlers or unknown tags. Images only where
 * `images` is set (the signature's logo), and then only from an https address.
 */
export function cleanComposerHtml(html: string, opts: { images?: boolean } = {}): string {
  const src = String(html ?? '')
    .slice(0, 200_000)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|iframe|object|embed|form|textarea|select|svg|math|head|title|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  let out = '';
  const open: string[] = [];
  let last = 0;
  const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g;
  const text = (s: string) => s.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  for (let m = tag.exec(src); m; m = tag.exec(src)) {
    out += text(src.slice(last, m.index));
    last = tag.lastIndex;
    const closing = !!m[1];
    const name = ALIAS[m[2].toLowerCase()] ?? m[2].toLowerCase();
    if (name === 'img' && opts.images && !closing) {
      out += signatureImage(m[3]);
      continue;
    }
    if (!KEEP.has(name)) continue;
    if (name === 'br') {
      if (!closing) out += '<br>';
      continue;
    }
    if (closing) {
      const at = open.lastIndexOf(name);
      if (at < 0) continue;
      // close what is still open inside it, so the markup stays balanced
      while (open.length > at) out += `</${open.pop()}>`;
      continue;
    }
    if (name === 'a') {
      const href = safeHref(m[3].match(/\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>"']+))/i)?.slice(2).find((x) => x !== undefined) ?? '');
      out += href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">` : '<a>';
    } else out += `<${name}>`;
    open.push(name);
  }
  out += text(src.slice(last));
  while (open.length) out += `</${open.pop()}>`;
  return out.slice(0, 100_000);
}

/** Plain text of editor HTML: each line the editor wrapped in a <div> stays its own line. */
export function composerText(html: string): string {
  return htmlToText(String(html ?? '').replace(/<div>/gi, '<br>').replace(/<\/div>/gi, '')).replace(/^\s+/, '');
}

/** Senders whose API this app does not hand files to: an e-mail with attachments is refused there instead of going out without them. */
const NO_ATTACHMENTS: Record<string, string> = { ses: 'Amazon SES', mailgun: 'Mailgun' };

/** Why attachments cannot go out with this sub-account's sender, or undefined when they can. */
export function attachmentsBlocked(loc: Pick<LocationRow, 'settings'>): string | undefined {
  const provider = String(loc.settings?.email?.provider ?? '');
  const name = NO_ATTACHMENTS[provider];
  return name ? `Anhänge gehen über ${name} hier nicht. Ohne Anhang senden oder einen anderen Anbieter wählen (SMTP, Resend, Postmark, Brevo oder ein verbundenes Postfach).` : undefined;
}

export const SIGNATURE_MAX = 5000;

/** The person's signature in this sub-account (HTML from the editor), '' when none. */
export function getSignature(app: App, locationId: string, userId: string): string {
  return app.db.get<{ html: string }>('SELECT html FROM email_signatures WHERE user_id = ? AND location_id = ?', userId, locationId)?.html ?? '';
}

export function setSignature(app: App, locationId: string, userId: string, html: string): string {
  const clean = cleanComposerHtml(html, { images: true });
  if (clean.length > SIGNATURE_MAX) throw bad('Die Signatur ist zu lang (höchstens 5000 Zeichen)');
  if (!hasContent(clean)) {
    app.db.run('DELETE FROM email_signatures WHERE user_id = ? AND location_id = ?', userId, locationId);
    return '';
  }
  app.db.run(
    `INSERT INTO email_signatures (user_id, location_id, html, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, location_id) DO UPDATE SET html = excluded.html, updated_at = excluded.updated_at`,
    userId,
    locationId,
    clean,
    new Date().toISOString(),
  );
  return clean;
}

/** The body with the signature under it ("-- " line, the mail convention), as HTML or as plain text. */
export function withSignatureHtml(body: string, signatureHtml: string, isHtml: boolean): string {
  if (!signatureHtml || !hasContent(signatureHtml)) return body;
  if (isHtml) return `${body}<br><div class="signature">-- <br>${signatureHtml}</div>`;
  return `${body}\n\n-- \n${composerText(signatureHtml)}`;
}

/** Name, type and size of a message's files, for the message rows (`files`). */
export function filesOf(app: App, messageIds: string[]): Map<string, { id: string; name: string; type: string; size: number }[]> {
  const out = new Map<string, { id: string; name: string; type: string; size: number }[]>();
  if (!messageIds.length) return out;
  for (let i = 0; i < messageIds.length; i += 500) {
    const ids = messageIds.slice(i, i + 500);
    const rows = app.db.all<{ id: string; message_id: string; name: string; mime: string; size: number }>(
      `SELECT id, message_id, name, mime, size FROM message_attachments WHERE message_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at, rowid`,
      ...ids,
    );
    for (const r of rows) out.set(r.message_id, [...(out.get(r.message_id) ?? []), { id: r.id, name: r.name, type: r.mime, size: r.size }]);
  }
  return out;
}

/** Message rows with their files (only rows that have some get the field). */
export function withFiles<T extends { id: string }>(app: App, rows: T[]): (T & { files?: ReturnType<typeof filesOf> extends Map<string, infer V> ? V : never })[] {
  const files = filesOf(app, rows.map((r) => r.id));
  return rows.map((r) => (files.has(r.id) ? { ...r, files: files.get(r.id)! } : r));
}
