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
import { discountText, lineAmounts } from './sales-lines.js';

/**
 * The quote as a PDF to attach to an email of one's own: a letterhead in the sub-account's brand (logo, colour stripe, contact
 * details), who it is for, the overview text, the positions as a table over as many pages as needed, the sums with what is
 * due at acceptance, the terms in two columns and signature lines. US Letter on an English install, A4 otherwise. Built with
 * the server's own PDF writer (base fonts, no browser), like the invoices.
 */

const LETTER = { w: 816, h: 1056 };

const TXT = {
  de: { title: 'ANGEBOT', no: 'Angebots-Nr.', date: 'Datum', valid: 'Gültig bis', draft: 'Entwurf', for: 'Erstellt für', project: 'Projekt', overview: 'Überblick', desc: 'Beschreibung', qty: 'Menge', unit: 'Einzelpreis', amount: 'Betrag', optional: 'optional', variant: 'Variante', recommended: 'empfohlen', subtotal: 'Zwischensumme', discount: 'Rabatte', tax: 'USt.', total: 'Gesamt', due: 'Bei Annahme fällig', dueFull: 'Mit der Annahme zahlbar', terms: 'Bedingungen', accepted: 'Angenommen von (Unterschrift, Datum)', page: 'Seite', online: 'Online ansehen und unterschreiben:', signedBy: 'Angenommen am', deposit: 'Anzahlung' },
  en: { title: 'QUOTE', no: 'Quote no.', date: 'Date', valid: 'Valid until', draft: 'Draft', for: 'Prepared for', project: 'Project', overview: 'Overview', desc: 'Description', qty: 'Qty', unit: 'Unit price', amount: 'Amount', optional: 'optional', variant: 'Option', recommended: 'recommended', subtotal: 'Subtotal', discount: 'Discounts', tax: 'Tax', total: 'Total', due: 'Due on acceptance', dueFull: 'Payable on acceptance', terms: 'Terms', accepted: 'Accepted by (signature & date)', page: 'Page', online: 'View and sign online:', signedBy: 'Accepted on', deposit: 'Deposit' },
};

const INK = '#1f1a17';
const MUTED = '#6b625c';
const LINE = '#e6e0d6';
const PLATE = '#f3f1ec';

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
    [L.date, day(q.sent_at || (q as any).created_at || new Date().toISOString(), en)],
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
  const paragraphs = (text: string, fontSize: number, width = CW, x = X) => {
    for (const para of plainParagraphs(text)) {
      for (const line of para.split('\n')) {
        const lay = layoutText(t(line), fontSize, { maxWidth: width, lineHeight: 1.4 });
        lay.lines.forEach((ln) => {
          room(lay.lineHeight);
          p.text(x, y, ln, fontSize, { color: '#3f3833' });
          y += lay.lineHeight;
        });
      }
      y += 6;
    }
  };

  // --- overview ---------------------------------------------------------------------------------------------------------------
  if (q.intro.trim()) {
    heading(L.overview);
    paragraphs(q.intro, 10);
    y += 8;
  }

  // --- positions ---------------------------------------------------------------------------------------------------------------
  const sel = q.selection ?? resolveSelection(q.doc);
  const allItems = [...q.doc.items, ...q.doc.options.flatMap((op) => op.items)];
  const showUnit = allItems.some((it) => Number(it.qty) !== 1);
  const colAmount = R - 10;
  const colUnit = R - 110;
  const colQty = showUnit ? R - 210 : R - 110;
  const descW = colQty - X - 50;
  const tableHead = () => {
    room(60);
    p.rect(X, y, CW, 26, { fill: b.dark });
    p.text(X + 10, y + 8, t(L.desc.toUpperCase()), 8.5, { bold: true, color: '#ffffff' });
    p.text(colQty, y + 8, t(L.qty.toUpperCase()), 8.5, { bold: true, color: '#ffffff', anchor: 'end' });
    if (showUnit) p.text(colUnit, y + 8, t(L.unit.toUpperCase()), 8.5, { bold: true, color: '#ffffff', anchor: 'end' });
    p.text(colAmount, y + 8, t(L.amount.toUpperCase()), 8.5, { bold: true, color: '#ffffff', anchor: 'end' });
    y += 26;
  };
  let zebra = 0;
  const row = (it: QuoteItem) => {
    const a = lineAmounts(it);
    const name = layoutText(t(it.name + (it.optional ? ` (${L.optional})` : '')), 11, { maxWidth: descW, bold: true, lineHeight: 1.3 });
    const desc = it.description ? layoutText(t(it.description.replace(/\n+/g, ' · ')), 9.5, { maxWidth: descW, lineHeight: 1.4 }) : null;
    const off = discountText(it, (c) => centsToMoney(c, q.currency));
    const h = 12 + name.height + (desc ? desc.height + 3 : 0) + (off ? 13 : 0) + 10;
    if (y + h > BOTTOM) {
      newPage();
      tableHead();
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
  tableHead();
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
    p.text(sx + 12, y, t(`${L.signedBy} ${day(q.accepted_at, en)} – ${q.signer_name}`), 9.5, { color: '#15803d', bold: true });
    y += 18;
  }
  y += 14;

  // --- terms in two columns ---------------------------------------------------------------------------------------------------
  if (q.terms.trim()) {
    heading(L.terms);
    const colW = (CW - 28) / 2;
    const paras = plainParagraphs(q.terms).map((s) => layoutText(t(s.replace(/\n/g, ' ')), 9, { maxWidth: colW, lineHeight: 1.4 }));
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
      lay.lines.forEach((ln, i) => p.text(cx, cy + i * lay.lineHeight, ln, 9, { color: MUTED }));
      cy += lay.height + 7;
      used += lay.height + 7;
      y = Math.max(y, cy);
    }
    y += 10;
  }

  // --- signature lines and link ----------------------------------------------------------------------------------------------
  room(80);
  y += 30;
  const half = (CW - 28) / 2;
  p.line(X, y, X + half, y, { stroke: INK, sw: 1 });
  p.line(X + half + 28, y, R, y, { stroke: INK, sw: 1 });
  p.text(X, y + 6, t(L.accepted), 9, { color: MUTED });
  p.text(X + half + 28, y + 6, t(b.name), 9, { color: MUTED });
  y += 30;
  if (o.url) {
    room(20);
    const f = fitLine(t(`${L.online} ${o.url}`), 9, CW, { min: 7 });
    p.text(X, y, f.text, f.size, { color: ta });
  }

  // --- page footers -------------------------------------------------------------------------------------------------------------
  pages.forEach((pg, i) => {
    pg.line(X, H - 46, R, H - 46, { stroke: LINE, sw: 0.8 });
    pg.text(X, H - 38, t([b.name, q.number].filter(Boolean).join(' · ')), 8.5, { color: MUTED });
    pg.text(R, H - 38, t(`${L.page} ${i + 1}/${pages.length}`), 8.5, { color: MUTED, anchor: 'end' });
  });

  const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  const filename = `${en ? 'Quote' : 'Angebot'}-${safe(q.number || q.title || 'draft').slice(0, 60) || 'draft'}.pdf`;
  return { pdf: pdfOf(pages, { images, title: `${en ? 'Quote' : 'Angebot'} ${q.number || q.title}` }), filename };
}
