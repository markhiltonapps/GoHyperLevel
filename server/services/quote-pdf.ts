import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { App } from '../core/app.js';
import { centsToMoney } from '../core/util.js';
import { fmtLocale } from '../i18n/fmt-locale.js';
import type { PdfImage } from './canvas-pdf.js';
import { layoutText } from './canvas-text.js';
import { contactName, getContact } from './contacts.js';
import { A4, Page, fitLine, latin, pdfImageOf, pdfOf, textW } from './creator-pdf.js';
import { deYmd } from './invoice-model.js';
import { dueOnAccept, type QuoteRow } from './quote-engine.js';
import { inkOn, quoteBrand, textTone } from './quote-brand.js';
import { quoteTotals, resolveSelection, type QuoteItem } from './quote-model.js';
import { overviewBlocks, type OvBlock } from './quote-overview.js';
import { discountText, lineAmounts } from './sales-lines.js';

/**
 * The quote as a PDF to attach to an email of one's own: a letterhead in the sub-account's brand (logo, colour stripe, contact
 * details), who it is for, the overview text, the positions as a table over as many pages as needed, the sums with what is
 * due at acceptance, the terms in two columns and signature lines. US Letter on an English install, A4 otherwise. Built with
 * the server's own PDF writer (base fonts, no browser), like the invoices.
 */

const LETTER = { w: 816, h: 1056 };

const CERT_DE = {
  signedEl: 'Elektronisch unterschrieben',
  certTitle: 'UNTERSCHRIFTSNACHWEIS',
  certLead: 'Dieser Nachweis gehört zum oben stehenden Angebot. Er hält fest, wer es wann und von wo elektronisch unterschrieben hat.',
  certDoc: 'Dokument',
  certQuote: 'Angebot',
  certValue: 'Auftragswert',
  certOption: 'Gewählte Variante',
  certRecord: 'Nachweis-Nr.',
  certSigner: 'Unterzeichner',
  certName: 'Name',
  certEmail: 'E-Mail',
  certSignature: 'Unterschrift',
  certHistory: 'Verlauf',
  certCreated: 'Erstellt',
  certSent: 'Gesendet',
  certViewed: 'Geöffnet',
  certSigned: 'Unterschrieben',
  certFrom: 'Unterschrieben von',
  certIp: 'IP-Adresse',
  certDevice: 'Gerät / Browser',
  certConsent: 'Zustimmung',
  certConsentText: 'Vor dem Unterschreiben hat der Unterzeichner angehakt: „Ich habe das Angebot gelesen und nehme es mit meiner elektronischen Unterschrift verbindlich an.“',
  certCheck: 'Prüfsumme',
  certHash: 'SHA-256 des unterschriebenen Textes',
  certVerify: 'Die Online-Kopie zeigt dieselbe Prüfsumme. Weicht sie ab, wurde der Text nach dem Unterschreiben verändert:',
  certBy: 'Erstellt von',
  signedFile: 'unterschrieben',
};
const CERT_EN: typeof CERT_DE = {
  signedEl: 'Signed electronically',
  certTitle: 'CERTIFICATE OF COMPLETION',
  certLead: 'This certificate belongs to the quote above. It records who signed it electronically, when, and from where.',
  certDoc: 'Document',
  certQuote: 'Quote',
  certValue: 'Accepted amount',
  certOption: 'Option chosen',
  certRecord: 'Record ID',
  certSigner: 'Signer',
  certName: 'Name',
  certEmail: 'Email',
  certSignature: 'Signature',
  certHistory: 'History',
  certCreated: 'Created',
  certSent: 'Sent',
  certViewed: 'Opened',
  certSigned: 'Signed',
  certFrom: 'Signed from',
  certIp: 'IP address',
  certDevice: 'Device / browser',
  certConsent: 'Consent',
  certConsentText: 'Before signing, the signer ticked: "I have read the quote and accept it as binding with my electronic signature."',
  certCheck: 'Fingerprint',
  certHash: 'SHA-256 of the signed text',
  certVerify: 'The online copy shows the same fingerprint. If it differs, the text was changed after signing:',
  certBy: 'Issued by',
  signedFile: 'signed',
};

const TXT = {
  de: { title: 'ANGEBOT', no: 'Angebots-Nr.', date: 'Datum', valid: 'Gültig bis', draft: 'Entwurf', for: 'Erstellt für', project: 'Projekt', overview: 'Überblick', desc: 'Beschreibung', qty: 'Menge', unit: 'Einzelpreis', amount: 'Betrag', optional: 'optional', variant: 'Variante', recommended: 'empfohlen', subtotal: 'Zwischensumme', discount: 'Rabatte', tax: 'USt.', total: 'Gesamt', due: 'Bei Annahme fällig', dueFull: 'Mit der Annahme zahlbar', terms: 'Bedingungen', accepted: 'Angenommen von (Unterschrift, Datum)', page: 'Seite', online: 'Online ansehen und unterschreiben:', signedBy: 'Angenommen am', deposit: 'Anzahlung', ...CERT_DE },
  en: { title: 'QUOTE', no: 'Quote no.', date: 'Date', valid: 'Valid until', draft: 'Draft', for: 'Prepared for', project: 'Project', overview: 'Overview', desc: 'Description', qty: 'Qty', unit: 'Unit price', amount: 'Amount', optional: 'optional', variant: 'Option', recommended: 'recommended', subtotal: 'Subtotal', discount: 'Discounts', tax: 'Tax', total: 'Total', due: 'Due on acceptance', dueFull: 'Payable on acceptance', terms: 'Terms', accepted: 'Accepted by (signature & date)', page: 'Page', online: 'View and sign online:', signedBy: 'Accepted on', deposit: 'Deposit', ...CERT_EN },
};

const INK = '#1f1a17';
const MUTED = '#6b625c';
const LINE = '#e6e0d6';
const PLATE = '#f3f1ec';

/** The signed record of an accepted quote (contracts table), for the signature line and the certificate. */
interface SignedRecord {
  id: string;
  public_token: string;
  signer_name: string | null;
  signer_email: string | null;
  signer_ip: string | null;
  signer_ua: string | null;
  signature: string | null;
  content_hash: string | null;
  signed_at: string | null;
}

/** "Chrome 131 on Windows" from a user agent; '' when nothing is recognised. */
export function deviceOf(ua: string): string {
  const u = String(ua ?? '');
  const os = /iPhone|iPad/.test(u) ? (/iPad/.test(u) ? 'iPad' : 'iPhone') : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Mac OS X|Macintosh/.test(u) ? 'Mac' : /Linux/.test(u) ? 'Linux' : '';
  const m = /(Edg|OPR|Firefox|CriOS|FxiOS|Chrome|Version)\/(\d+)/.exec(u);
  const names: Record<string, string> = { Edg: 'Edge', OPR: 'Opera', Firefox: 'Firefox', CriOS: 'Chrome', FxiOS: 'Firefox', Chrome: 'Chrome', Version: 'Safari' };
  const br = m ? `${names[m[1]]} ${m[2]}` : '';
  return [br, os].filter(Boolean).join(os && br ? (fmtLocale() === 'en-US' ? ' on ' : ' unter ') : '');
}

/** A moment in the sub-account's time zone with the zone, e.g. "Dec 28, 2026, 3:14:05 PM CST". */
export function momentIn(iso: string | null | undefined, tz: string, en: boolean): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleString(en ? 'en-US' : 'de-DE', { timeZone: tz, year: 'numeric', month: en ? 'short' : '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
  } catch {
    return d.toISOString();
  }
}

/** The calendar day of a moment in the sub-account's time zone (a signature at 6 pm in Texas is not "tomorrow"). */
export function dayIn(iso: string | null | undefined, tz: string | undefined, en: boolean): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleDateString(en ? 'en-US' : 'de-DE', { timeZone: tz || (en ? 'America/Chicago' : 'Europe/Berlin'), year: 'numeric', month: en ? 'short' : '2-digit', day: '2-digit' });
  } catch {
    return String(iso).slice(0, 10);
  }
}

const sigImage = (dataUrl: string | null | undefined): PdfImage | null => {
  const m = /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl ?? ''));
  return m ? pdfImageOf(Buffer.from(m[1], 'base64')) : null;
};

const t = (s: unknown) => latin(String(s ?? '')).replace(/[  ]/g, ' ').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

/** Markdown-ish text (the editor's intro and terms) as plain paragraphs. */
export function plainParagraphs(text: string): string[] {
  return String(text ?? '')
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .map((p) =>
      p
        .split('\n')
        .map((l) => l.replace(/^#{1,6}\s+/, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/^\s*[-*]\s+/, '• ').trim())
        .filter(Boolean)
        .join('\n'),
    )
    .filter(Boolean);
}

/** Whether a logo is wide enough to carry the company name itself (PNG/JPEG uploads; anything else: no). */
export function logoIsWide(app: App, loc: string, url: string): boolean {
  const buf = url ? uploadBytes(app, loc, url) : null;
  const img = buf ? pdfImageOf(buf) : null;
  return !!img && img.w / img.h >= 1.6;
}

/** A sub-account upload (logo) as bytes – no remote fetch while building a PDF. PNG and JPEG only. */
export function uploadBytes(app: App, loc: string, url: string): Buffer | null {
  const m = /\/uploads\/([A-Za-z0-9._-]+)$/.exec(String(url ?? '').split('?')[0]);
  if (!m) return null;
  const row = app.db.get<{ file: string }>('SELECT file FROM uploads WHERE file = ? AND location_id = ?', m[1], loc);
  const path = row && join(app.config.dataDir, 'uploads', row.file);
  try {
    return path && existsSync(path) ? readFileSync(path) : null;
  } catch {
    return null;
  }
}

const day = (iso: string | null | undefined, en: boolean) => {
  if (!iso) return '';
  return en ? new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : deYmd(String(iso).slice(0, 10));
};

export interface QuotePdf {
  pdf: Buffer;
  filename: string;
}

export function quotePdf(app: App, q: QuoteRow, o: { url?: string } = {}): QuotePdf {
  const en = fmtLocale() === 'en-US';
  const L = en ? TXT.en : TXT.de;
  const size = en ? LETTER : A4;
  const W = size.w;
  const H = size.h;
  const X = 56;
  const R = W - 56;
  const CW = R - X;
  const BOTTOM = H - 70;
  const b = quoteBrand(app, q.location_id);
  const ta = textTone(b.a);
  const tb = textTone(b.b);
  const money = (c: number) => t(centsToMoney(c, q.currency));
  const images = new Map<string, PdfImage>();
  const pages: Page[] = [];
  let p = new Page(W, H);
  pages.push(p);
  let y = 0;

  // --- letterhead ----------------------------------------------------------------------------------------------------------
  const logoBuf = b.logo ? uploadBytes(app, q.location_id, b.logo) : null;
  const logo = logoBuf ? pdfImageOf(logoBuf) : null;
  let leftW = 0;
  if (logo) {
    images.set('logo', logo);
    const h = 56;
    const w = Math.min(220, (logo.w / logo.h) * h);
    p.image(X, 44, w, h, 'logo', 'contain');
    leftW = w;
    // a square mark gets the company name beside it; a wide logo usually carries the name already
    if (logo.w / logo.h < 1.6) {
      const f = fitLine(t(b.name), 20, CW * 0.45, { bold: true, min: 13 });
      p.text(X + w + 14, 60, f.text, f.size, { bold: true, color: INK });
      leftW = w + 14 + textW(f.text, f.size, true);
    }
  } else {
    p.rect(X, 46, 44, 44, { fill: b.a });
    p.text(X + 22, 56, t((b.name.trim()[0] ?? '').toUpperCase()), 22, { bold: true, color: inkOn(b.a), anchor: 'middle' });
    const f = fitLine(t(b.name), 22, CW * 0.5, { bold: true, min: 14 });
    p.text(X + 58, 56, f.text, f.size, { bold: true, color: INK });
    leftW = 58 + textW(f.text, f.size, true);
  }
  const head = [b.address, [b.phone, b.website].filter(Boolean).join(' · '), b.email].filter(Boolean);
  head.forEach((line, i) => {
    const f = fitLine(t(line), 10.5, CW - leftW - 24, { min: 8 });
    p.text(R, 48 + i * 15, f.text, f.size, { anchor: 'end', color: MUTED });
  });
  // the three-colour stripe
  y = 118;
  p.rect(X, y, CW * 0.6, 4, { fill: b.a });
  p.rect(X + CW * 0.6, y, CW * 0.25, 4, { fill: b.b });
  p.rect(X + CW * 0.85, y, CW * 0.15, 4, { fill: b.c });

  // --- title and details -----------------------------------------------------------------------------------------------------
  y = 146;
  p.text(X, y + 4, L.title, 34, { bold: true, color: INK });
  const meta: [string, string][] = [
    [L.no, q.number || L.draft],
    [L.date, dayIn(q.sent_at || (q as any).created_at || new Date().toISOString(), app.location(q.location_id)?.timezone, en)],
    ...(q.valid_until ? ([[L.valid, day(q.valid_until, en)]] as [string, string][]) : []),
  ];
  meta.forEach(([k, v], i) => {
    p.text(R - 120, y + i * 17, t(k), 10.5, { color: MUTED });
    p.text(R, y + i * 17, t(v), 10.5, { anchor: 'end', bold: true, font: i === 0 && q.number ? 'mono' : 'sans' });
  });
  y += Math.max(48, meta.length * 17) + 18;

  // --- who it is for / what it is ---------------------------------------------------------------------------------------------
  const contact = getContact(app, q.location_id, q.contact_id);
  const boxW = (CW - 18) / 2;
  const boxes: [string, string[]][] = [
    [L.for, [contactName(contact), String(contact?.company_name ?? ''), String(contact?.email ?? '')].filter((s) => s && s !== 'Unbekannt')],
    [L.project, [q.title]],
  ];
  const boxLines = boxes.map(([, lines]) => lines.flatMap((l, i) => layoutText(t(l), i === 0 ? 11.5 : 10.5, { maxWidth: boxW - 28, bold: i === 0, maxLines: 3 }).lines));
  const boxH = 30 + Math.max(...boxLines.map((l) => l.length)) * 15 + 10;
  boxes.forEach(([label], i) => {
    const bx = X + i * (boxW + 18);
    p.rect(bx, y, boxW, boxH, { fill: PLATE });
    p.text(bx + 14, y + 12, t(label.toUpperCase()), 8.5, { bold: true, color: ta });
    boxLines[i].forEach((line, j) => p.text(bx + 14, y + 30 + j * 15, line, j === 0 ? 11.5 : 10.5, { bold: j === 0, color: j === 0 ? INK : MUTED }));
  });
  y += boxH + 22;

  const newPage = () => {
    p = new Page(W, H);
    pages.push(p);
    y = 56;
  };
  const room = (h: number) => {
    if (y + h > BOTTOM) newPage();
  };
  const heading = (s: string) => {
    room(40);
    p.text(X, y, t(s.toUpperCase()), 9, { bold: true, color: ta });
    y += 18;
  };
  // --- overview: the same blocks as the page (price cards, facts, number tiles, list, steps) -----------------------------------
  const plain = (s: string) => t(s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/(^|[^*])\*([^*]+)\*/g, '$1$2'));
  const BODY = '#3f3833';
  const tint = (hex: string, k: number) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!m) return PLATE;
    const c = [0, 2, 4].map((i) => Math.round(parseInt(m[1].slice(i, i + 2), 16) * k + 255 * (1 - k)));
    return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  };
  const accents = [b.a, b.b, b.c];
  /** Wrapped text at x, from y on; page breaks between lines. */
  const flow = (x: number, s: string, size: number, width: number, o: { bold?: boolean; color?: string } = {}) => {
    const lay = layoutText(plain(s), size, { maxWidth: width, bold: o.bold, lineHeight: 1.4 });
    lay.lines.forEach((ln) => {
      room(lay.lineHeight);
      p.text(x, y, ln, size, { bold: o.bold, color: o.color ?? BODY });
      y += lay.lineHeight;
    });
  };
  const kick = (label: string) => {
    if (!label) return;
    room(40);
    p.text(X, y, plain(label.toUpperCase()), 8.5, { bold: true, color: ta });
    y += 14;
  };
  /** Equal boxes side by side, as many rows as needed; draw() returns nothing, height() the box height. */
  const grid = <T,>(items: T[], perRow: number, height: (it: T, w: number) => number, draw: (it: T, x: number, top: number, w: number, h: number, i: number) => void) => {
    const gap = 10;
    for (let r = 0; r < items.length; r += perRow) {
      const row = items.slice(r, r + perRow);
      const w = (CW - gap * (perRow - 1)) / perRow;
      const h = Math.max(...row.map((it) => height(it, w)));
      room(h + 4);
      row.forEach((it, i) => draw(it, X + i * (w + gap), y, w, h, r + i));
      y += h + gap;
    }
  };
  const lay = (s: string, size: number, w: number, bold = false) => layoutText(plain(s), size, { maxWidth: w, bold, lineHeight: 1.35 });
  const drawLay = (l: ReturnType<typeof lay>, x: number, top: number, size: number, o: { bold?: boolean; color?: string } = {}) => l.lines.forEach((ln, i) => p.text(x, top + i * l.lineHeight, ln, size, { bold: o.bold, color: o.color ?? BODY }));
  const overview = (blocks: OvBlock[]) => {
    for (const bl of blocks) {
      switch (bl.t) {
        case 'h':
          room(30);
          y += 4;
          flow(X, bl.text, 12, CW, { bold: true, color: INK });
          y += 4;
          break;
        case 'lead':
          flow(X, bl.text, 12, CW, { color: INK });
          y += 8;
          break;
        case 'p':
          for (const ln of bl.lines) flow(X, ln, 10, CW);
          y += 6;
          break;
        case 'labelled':
          kick(bl.label);
          flow(X, bl.text, 10, CW);
          y += 8;
          break;
        case 'facts': {
          let fx = X;
          const fh = 32;
          room(fh + 6);
          for (const f of bl.items) {
            const v = fitLine(plain(f.v), 9.5, CW - 20, { bold: true, min: 7 });
            const w = Math.min(CW, Math.max(textW(v.text, v.size, true), f.k ? textW(plain(f.k.toUpperCase()), 7, true) : 0) + 20);
            if (fx + w > R + 0.5) {
              fx = X;
              y += fh + 6;
              room(fh + 6);
            }
            p.rect(fx, y, w, fh, { fill: PLATE });
            if (f.k) p.text(fx + 10, y + 5, plain(f.k.toUpperCase()), 7, { bold: true, color: MUTED });
            p.text(fx + 10, f.k ? y + 15 : y + 10, v.text, v.size, { bold: true, color: INK });
            fx += w + 6;
          }
          y += fh + 12;
          break;
        }
        case 'stats':
          kick(bl.label);
          grid(
            bl.stats,
            Math.min(bl.stats.length, 3),
            (s, w) => 14 + lay(s.big, 15, w - 20, true).height + 3 + lay(s.text, 8.5, w - 20).height + 10,
            (s, x, top, w, h) => {
              p.rect(x, top, w, h, { fill: tint(b.a, 0.1) });
              const big = lay(s.big, 15, w - 20, true);
              drawLay(big, x + 10, top + 10, 15, { bold: true, color: INK });
              drawLay(lay(s.text, 8.5, w - 20), x + 10, top + 13 + big.height, 8.5, { color: MUTED });
            },
          );
          y += 4;
          break;
        case 'cards': {
          if (bl.title) {
            room(70);
            p.text(X, y, plain(bl.title), 12, { bold: true, color: INK });
            if (bl.note) p.text(X + textW(plain(bl.title), 12, true) + 10, y + 2.5, fitLine(plain(bl.note), 9, CW - textW(plain(bl.title), 12, true) - 10, { min: 7 }).text, 9, { color: MUTED });
            y += 20;
          }
          grid(
            bl.cards,
            Math.min(bl.cards.length, 3),
            (c, w) => 12 + (c.k ? 13 : 0) + (c.big ? lay(c.big, 13, w - 24, true).height + 4 : 0) + (c.rest ? lay(c.rest, 8.5, w - 24).height : 0) + 12,
            (c, x, top, w, h, i) => {
              p.rect(x, top, w, h, { fill: '#ffffff', stroke: LINE, sw: 0.8 });
              p.rect(x, top, 4, h, { fill: accents[i % 3] });
              let cy = top + 12;
              if (c.k) {
                p.text(x + 14, cy, plain(c.k.toUpperCase()), 7.5, { bold: true, color: ta });
                cy += 13;
              }
              if (c.big) {
                const big = lay(c.big, 13, w - 24, true);
                drawLay(big, x + 14, cy, 13, { bold: true, color: INK });
                cy += big.height + 4;
              }
              if (c.rest) drawLay(lay(c.rest, 8.5, w - 24), x + 14, cy, 8.5, { color: MUTED });
            },
          );
          y += 4;
          break;
        }
        case 'defs': {
          kick(bl.label);
          const nameW = Math.min(130, Math.max(...bl.defs.map((d) => textW(plain(d.name), 10, true))) + 18);
          bl.defs.forEach((d, i) => {
            const l = lay(d.text, 9.5, CW - nameW - 20);
            const h = Math.max(l.height, 13) + 12;
            room(h);
            if (i % 2 === 0) p.rect(X, y, CW, h, { fill: '#faf8f3' });
            p.text(X + 10, y + 6, plain(d.name), 10, { bold: true, color: INK });
            drawLay(l, X + 10 + nameW, y + 6.5, 9.5, { color: BODY });
            y += h;
          });
          y += 12;
          break;
        }
        case 'steps':
          kick(bl.label);
          grid(
            bl.steps,
            Math.min(bl.steps.length, 4),
            (s, w) => 12 + 22 + lay(s.name, 10.5, w - 20, true).height + (s.detail ? 3 + lay(s.detail, 8.5, w - 20).height : 0) + 10,
            (s, x, top, w, h, i) => {
              p.rect(x, top, w, h, { fill: '#ffffff', stroke: LINE, sw: 0.8 });
              const col = accents[i % 3];
              p.rect(x + 10, top + 10, 18, 18, { fill: col });
              p.text(x + 19, top + 13, String(i + 1), 10, { bold: true, color: inkOn(col), anchor: 'middle' });
              const nm = lay(s.name, 10.5, w - 20, true);
              drawLay(nm, x + 10, top + 34, 10.5, { bold: true, color: INK });
              if (s.detail) drawLay(lay(s.detail, 8.5, w - 20), x + 10, top + 37 + nm.height, 8.5, { color: MUTED });
            },
          );
          y += 4;
          break;
        case 'list':
          if (bl.title) {
            room(40);
            p.text(X, y, plain(bl.title), 12, { bold: true, color: INK });
            y += 18;
          }
          for (const it of bl.items) {
            room(14);
            p.rect(X + 2, y + 4, 4, 4, { fill: b.a });
            const l = lay(it, 10, CW - 16);
            l.lines.forEach((ln) => {
              room(l.lineHeight);
              p.text(X + 14, y, ln, 10, { color: BODY });
              y += l.lineHeight;
            });
            y += 3;
          }
          y += 6;
          break;
      }
    }
  };
  if (q.intro.trim()) {
    heading(L.overview);
    overview(overviewBlocks(q.intro));
    y += 6;
  }

  // --- positions ---------------------------------------------------------------------------------------------------------------
  const sel = q.selection ?? resolveSelection(q.doc);
  const allItems = [...q.doc.items, ...q.doc.options.flatMap((op) => op.items)];
  const showUnit = allItems.some((it) => Number(it.qty) !== 1);
  const colAmount = R - 10;
  const colUnit = R - 110;
  const colQty = showUnit ? R - 210 : R - 110;
  const descW = colQty - X - 50;
  /** The header goes to the next page together with the first row, never alone at the bottom. */
  const tableHead = (firstRow = 34) => {
    room(26 + firstRow);
    p.rect(X, y, CW, 26, { fill: b.dark });
    p.text(X + 10, y + 8, t(L.desc.toUpperCase()), 8.5, { bold: true, color: '#ffffff' });
    p.text(colQty, y + 8, t(L.qty.toUpperCase()), 8.5, { bold: true, color: '#ffffff', anchor: 'end' });
    if (showUnit) p.text(colUnit, y + 8, t(L.unit.toUpperCase()), 8.5, { bold: true, color: '#ffffff', anchor: 'end' });
    p.text(colAmount, y + 8, t(L.amount.toUpperCase()), 8.5, { bold: true, color: '#ffffff', anchor: 'end' });
    y += 26;
  };
  let zebra = 0;
  const measure = (it: QuoteItem) => {
    const name = layoutText(t(it.name + (it.optional ? ` (${L.optional})` : '')), 11, { maxWidth: descW, bold: true, lineHeight: 1.3 });
    const desc = it.description ? layoutText(t(it.description.replace(/\n+/g, ' · ')), 9.5, { maxWidth: descW, lineHeight: 1.4 }) : null;
    const off = discountText(it, (c) => centsToMoney(c, q.currency));
    return { name, desc, off, h: 12 + name.height + (desc ? desc.height + 3 : 0) + (off ? 13 : 0) + 10 };
  };
  const row = (it: QuoteItem) => {
    const a = lineAmounts(it);
    const { name, desc, off, h } = measure(it);
    if (y + h > BOTTOM) {
      newPage();
      tableHead(h);
    }
    if (zebra++ % 2 === 1) p.rect(X, y, CW, h, { fill: '#faf8f3' });
    let ry = y + 12;
    name.lines.forEach((ln, i) => p.text(X + 10, ry + i * name.lineHeight, ln, 11, { bold: true, color: INK }));
    p.text(colQty, ry, t(en ? String(it.qty) : String(it.qty).replace('.', ',')), 10.5, { anchor: 'end' });
    if (showUnit) p.text(colUnit, ry, money(it.price_cents), 10.5, { anchor: 'end' });
    p.text(colAmount, ry, money(a.net_cents), 10.5, { anchor: 'end', color: it.optional ? MUTED : INK });
    ry += name.height;
    if (desc) {
      ry += 3;
      desc.lines.forEach((ln, i) => p.text(X + 10, ry + i * desc.lineHeight, ln, 9.5, { color: MUTED }));
      ry += desc.height;
    }
    if (off) p.text(X + 10, ry + 1, t(`– ${off}`), 9, { color: '#047857' });
    y += h;
    p.line(X, y, R, y, { stroke: LINE, sw: 0.8 });
  };
  const firstItem = q.doc.items[0] ?? q.doc.options.find((op) => op.items.length)?.items[0];
  tableHead(firstItem ? measure(firstItem).h : 34);
  q.doc.items.forEach(row);
  const many = q.doc.options.length > 1;
  for (const op of q.doc.options) {
    if (!op.items.length) continue;
    if (many) {
      room(70);
      y += 10;
      p.text(X + 10, y, t(`${L.variant}: ${op.name}${op.recommended ? ` (${L.recommended})` : ''}${sel.option_id === op.id ? ' ✓' : ''}`), 10.5, { bold: true, color: ta });
      y += 18;
    }
    op.items.forEach(row);
  }

  // --- sums ------------------------------------------------------------------------------------------------------------------------
  const tot = quoteTotals(q.doc, sel, q.tax_mode);
  let due: ReturnType<typeof dueOnAccept> | null = null;
  try {
    due = dueOnAccept(q, tot);
  } catch {
    due = null;
  }
  const sums: [string, string, 'muted' | 'plain'][] = [];
  if (tot.discount_cents > 0) sums.push([L.discount, `– ${money(tot.discount_cents)}`, 'muted']);
  sums.push([L.subtotal, money(tot.subtotal_cents), 'plain']);
  for (const g of tot.groups) if (g.rate > 0) sums.push([`${L.tax} ${en ? g.rate : String(g.rate).replace('.', ',')} %`, money(g.tax_cents), 'muted']);
  room(sums.length * 20 + 70);
  y += 14;
  const sx = R - 250;
  for (const [k, v, kind] of sums) {
    p.text(sx + 12, y, t(k), 10.5, { color: kind === 'muted' ? MUTED : INK });
    p.text(R - 12, y, v, 10.5, { anchor: 'end', color: kind === 'muted' ? MUTED : INK });
    y += 19;
  }
  y += 4;
  p.rect(sx, y, 250, 36, { fill: b.a });
  p.text(sx + 12, y + 10, t(L.total), 15, { bold: true, color: inkOn(b.a) });
  p.text(R - 12, y + 10, money(tot.total_cents), 15, { bold: true, color: inkOn(b.a), anchor: 'end' });
  y += 46;
  if (due) {
    const label = due.kind === 'full' ? L.dueFull : L.due;
    p.text(sx + 12, y, t(label), 10.5, { bold: true, color: tb });
    p.text(R - 12, y, money(due.total_cents), 10.5, { bold: true, color: tb, anchor: 'end' });
    y += 22;
  }
  if (q.status === 'accepted' && q.accepted_at) {
    p.text(sx + 12, y, t(`${L.signedBy} ${dayIn(q.accepted_at, app.location(q.location_id)?.timezone, en)} – ${q.signer_name}`), 9.5, { color: '#15803d', bold: true });
    y += 18;
  }
  y += 14;

  // --- terms in two columns ---------------------------------------------------------------------------------------------------
  if (q.terms.trim()) {
    heading(L.terms);
    const colW = (CW - 28) / 2;
    const paras = overviewBlocks(q.terms).flatMap((bl) => {
      const label = 'label' in bl ? bl.label : '';
      const text =
        bl.t === 'labelled' ? bl.text
        : bl.t === 'p' ? bl.lines.join(' ')
        : bl.t === 'lead' || bl.t === 'h' ? bl.text
        : bl.t === 'list' || bl.t === 'cards' ? [bl.title, ...(bl.t === 'list' ? bl.items : bl.cards.map((c) => [c.k, c.big, c.rest].filter(Boolean).join(': ')))].filter(Boolean).join(' · ')
        : bl.t === 'defs' ? bl.defs.map((d) => `${d.name} – ${d.text}`).join('. ')
        : bl.t === 'stats' ? bl.stats.map((x) => `${x.big} ${x.text}`).join('; ')
        : bl.t === 'steps' ? bl.steps.map((x) => x.name).join(' → ')
        : bl.items.map((f) => [f.k, f.v].filter(Boolean).join(': ')).join(' · ');
      const body = layoutText(plain(text), 9, { maxWidth: colW, lineHeight: 1.4 });
      return [{ label: label ? plain(label.toUpperCase()) : '', lines: body.lines, lineHeight: body.lineHeight, height: body.height + (label ? 12 : 0) }];
    });
    const total = paras.reduce((n, l) => n + l.height + 7, 0);
    // fill the left column to about half, the rest goes right; a page break starts the columns again
    let col = 0;
    let top = y;
    let cy = y;
    let used = 0;
    for (const lay of paras) {
      if (col === 0 && used > 0 && used + lay.height / 2 > total / 2) {
        col = 1;
        cy = top;
      }
      if (cy + lay.height > BOTTOM) {
        if (col === 0) {
          col = 1;
          cy = top;
        }
        if (cy + lay.height > BOTTOM) {
          newPage();
          top = y;
          cy = y;
          col = 0;
        }
      }
      const cx = X + col * (colW + 28);
      const off = lay.label ? 12 : 0;
      if (lay.label) p.text(cx, cy, lay.label, 7.5, { bold: true, color: ta });
      lay.lines.forEach((ln, i) => p.text(cx, cy + off + i * lay.lineHeight, ln, 9, { color: MUTED }));
      cy += lay.height + 7;
      used += lay.height + 7;
      y = Math.max(y, cy);
    }
    y += 10;
  }

  // --- signature lines and link (an accepted quote carries the drawn signature and a certificate page) ------------------------
  const rec = q.status === 'accepted' && q.contract_id
    ? app.db.get<SignedRecord>('SELECT id, public_token, signer_name, signer_email, signer_ip, signer_ua, signature, content_hash, signed_at FROM contracts WHERE id = ? AND location_id = ?', q.contract_id, q.location_id)
    : undefined;
  const tz = app.location(q.location_id)?.timezone || (en ? 'America/Chicago' : 'Europe/Berlin');
  const sig = rec ? sigImage(rec.signature) : null;
  if (sig) images.set('signature', sig);
  room(rec ? 120 : 80);
  y += rec ? 70 : 30;
  const half = (CW - 28) / 2;
  if (sig) {
    // the drawn signature sits on the line, scaled into a box of the line's width and 60 pt height
    const k = Math.min((half - 10) / sig.w, 60 / sig.h, 1.5);
    p.image(X + 4, y - sig.h * k - 2, sig.w * k, sig.h * k, 'signature', 'contain');
  }
  p.line(X, y, X + half, y, { stroke: INK, sw: 1 });
  p.line(X + half + 28, y, R, y, { stroke: INK, sw: 1 });
  if (rec) {
    p.text(X, y + 6, t(rec.signer_name || q.signer_name), 9.5, { bold: true, color: INK });
    p.text(X, y + 19, t(`${L.signedEl} · ${momentIn(rec.signed_at || q.accepted_at, tz, en)}`), 8.5, { color: MUTED });
  } else p.text(X, y + 6, t(L.accepted), 9, { color: MUTED });
  p.text(X + half + 28, y + 6, t(b.name), 9, { color: MUTED });
  y += rec ? 40 : 30;
  if (o.url && !rec) {
    room(20);
    const f = fitLine(t(`${L.online} ${o.url}`), 9, CW, { min: 7 });
    p.text(X, y, f.text, f.size, { color: ta });
  }

  // --- certificate of completion ------------------------------------------------------------------------------------------------
  if (rec) {
    newPage();
    p.rect(0, 0, W, 8, { fill: b.a });
    p.text(X, y, t(L.certTitle), 20, { bold: true, color: INK });
    y += 30;
    y += p.para(X, y, t(L.certLead), CW, 10, { color: MUTED, gap: 4 }) + 14;
    const LW = 150;
    const section = (title: string) => {
      room(40);
      y += 6;
      p.text(X, y, t(title.toUpperCase()), 8.5, { bold: true, color: ta });
      y += 14;
      p.line(X, y, R, y, { stroke: LINE, sw: 0.8 });
      y += 8;
    };
    const row = (k: string, v: string, o2: { mono?: boolean; size?: number } = {}) => {
      if (!v) return;
      const size = o2.size ?? 10;
      const lay = layoutText(t(v), size, { maxWidth: CW - LW, lineHeight: 1.35, font: o2.mono ? 'mono' : 'sans' });
      room(lay.height + 6);
      p.text(X, y, t(k), 9.5, { color: MUTED });
      lay.lines.forEach((ln, i) => p.text(X + LW, y + i * lay.lineHeight, ln, size, { color: INK, font: o2.mono ? 'mono' : 'sans' }));
      y += Math.max(lay.height, 13) + 6;
    };
    const opt = q.doc.options.length > 1 ? q.doc.options.find((x) => x.id === (q.selection?.option_id ?? sel.option_id)) : undefined;
    section(L.certDoc);
    row(L.certQuote, [q.number, q.title].filter(Boolean).join(' – '));
    if (opt) row(L.certOption, opt.name);
    if (q.accepted_total_cents != null) row(L.certValue, money(q.accepted_total_cents));
    row(L.certRecord, rec.id, { mono: true, size: 9.5 });
    section(L.certSigner);
    row(L.certName, rec.signer_name || q.signer_name || '');
    row(L.certEmail, rec.signer_email || '');
    if (sig) {
      const k = Math.min(220 / sig.w, 70 / sig.h, 1.5);
      const h = sig.h * k + 16;
      room(h + 6);
      p.text(X, y, t(L.certSignature), 9.5, { color: MUTED });
      p.rect(X + LW, y - 4, sig.w * k + 20, h, { fill: '#fbfaf7', stroke: LINE, sw: 0.8 });
      p.image(X + LW + 10, y + 4, sig.w * k, sig.h * k, 'signature', 'contain');
      y += h + 8;
    }
    section(L.certHistory);
    row(L.certCreated, momentIn(q.created_at, tz, en));
    row(L.certSent, momentIn(q.sent_at, tz, en));
    row(L.certViewed, momentIn(q.viewed_at, tz, en));
    row(L.certSigned, `${momentIn(rec.signed_at || q.accepted_at, tz, en)}  (${String(rec.signed_at || q.accepted_at || '').replace('T', ' ').slice(0, 19)} UTC)`);
    section(L.certFrom);
    row(L.certIp, rec.signer_ip || '');
    row(L.certDevice, [deviceOf(rec.signer_ua || ''), rec.signer_ua || ''].filter(Boolean).join('\n'), { size: 8.5 });
    row(L.certConsent, L.certConsentText, { size: 9.5 });
    section(L.certCheck);
    row(L.certHash, rec.content_hash || '', { mono: true, size: 8.5 });
    row('', `${L.certVerify}\n${app.baseUrl()}/s/${rec.public_token}`, { size: 8.5 });
    section(L.certBy);
    row('', [b.name, b.website, b.email].filter(Boolean).join(' · '), { size: 9.5 });
  }

  // --- page footers -------------------------------------------------------------------------------------------------------------
  pages.forEach((pg, i) => {
    pg.line(X, H - 46, R, H - 46, { stroke: LINE, sw: 0.8 });
    pg.text(X, H - 38, t([b.name, q.number].filter(Boolean).join(' · ')), 8.5, { color: MUTED });
    pg.text(R, H - 38, t(`${L.page} ${i + 1}/${pages.length}`), 8.5, { color: MUTED, anchor: 'end' });
  });

  const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  const filename = `${en ? 'Quote' : 'Angebot'}-${safe(q.number || q.title || 'draft').slice(0, 60) || 'draft'}${rec ? `-${L.signedFile}` : ''}.pdf`;
  return { pdf: pdfOf(pages, { images, title: `${en ? 'Quote' : 'Angebot'} ${q.number || q.title}` }), filename };
}
