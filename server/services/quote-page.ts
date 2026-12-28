import type { App } from '../core/app.js';
import { jsonForScript, publicPage } from '../core/page.js';
import { escapeHtml } from '../core/template.js';
import { centsToMoney } from '../core/util.js';
import { contactName, getContact } from './contacts.js';
import { deYmd, openCents, unitCode, UNITS } from './invoice-model.js';
import { loadInvoice } from './invoice-flow.js';
import { dueOnAccept, type QuoteRow } from './quote-engine.js';
import { isExpired, quoteTotals, resolveSelection, type QuoteItem, type Selection } from './quote-model.js';
import { discountText, lineAmounts } from './sales-lines.js';
import { ymdInTz } from '../core/time.js';
import { fmtLocale } from '../i18n/fmt-locale.js';
import { logoIsWide } from './quote-pdf.js';
import { OVERVIEW_CSS, overviewHtml } from './quote-overview.js';
import { dayIn } from './quote-pdf.js';
import { inkOn, quoteBrand, textTone, type QuoteBrand } from './quote-brand.js';

/** English install: the customer page shows US dates (Dec 27, 2026) and English words for the values the server inserts. */
const en = () => fmtLocale() === 'en-US';
const day = (iso: string | null | undefined) => (en() && iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : deYmd(iso as string));
const depositLabel = (label: string) => (en() ? label.replace(/^Anzahlung/, 'Deposit').replace(/(\d),(\d)/, '$1.$2') : label);

/**
 * The page a customer gets: the offer on one screen – positions, alternative options to choose from, optional positions to tick, a
 * total that follows the choice (the server calculates it, the page only asks), what is due at acceptance, and a signature field.
 * Everything the customer sees is rendered here; modules/quotes.ts only serves it. Prices on the page mean nothing at acceptance:
 * the server recalculates from the stored quote and the choice (quote-engine.acceptQuote).
 */

const e = escapeHtml;

const CSS = `
.qh{background:var(--qd);color:#fff}
.qh-in{max-width:900px;margin:0 auto;padding:22px 20px;display:flex;gap:18px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.qh-brand{display:flex;align-items:center;gap:12px;font-weight:700;font-size:21px;min-width:0}
.qh-brand img{max-height:48px;max-width:220px;display:block}
.qh-chip{background:#fff;border-radius:12px;padding:6px 10px;display:inline-flex}
.qh-chip img{max-height:40px;max-width:200px}
.qh-mark{width:42px;height:42px;border-radius:12px;background:var(--qa);color:var(--qa-ink);display:grid;place-items:center;font-size:20px;flex:none}
.qh-meta{text-align:right;font-size:13px;line-height:1.65;opacity:.88}
.qh-meta b{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:14px}
.qh-stripe{height:6px;background:linear-gradient(90deg,var(--qa) 0 34%,var(--qb) 34% 67%,var(--qc) 67%)}
.q{max-width:900px;margin:0 auto;padding:26px 20px 64px}
.q *{box-sizing:border-box}
.q-pv{background:#fff7e0;border:1px solid #f2dc94;color:#6b4e00;border-radius:12px;padding:10px 14px;font-weight:600;font-size:14px;margin-bottom:18px}
.q-kick{font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--qa-text)}
.q-hero h1{font-size:34px;line-height:1.15;margin:6px 0 4px;overflow-wrap:anywhere;hyphens:auto}
.q-for{color:var(--muted);margin:0 0 20px}
.q-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin:0 0 22px}
.q-tile{background:#fff;border:1px solid var(--line);border-radius:14px;padding:15px 18px;box-shadow:4px 4px 0 color-mix(in srgb,var(--qd) 10%,transparent);border-top:5px solid var(--qa)}
.q-tile:nth-child(2){border-top-color:var(--qb)}.q-tile:nth-child(3){border-top-color:var(--qc)}
.q-tile small{display:block;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);font-weight:600}
.q-tile b{font-size:25px;line-height:1.3}
.q-card{background:#fff;border:1px solid var(--line);border-radius:16px;padding:22px 24px;margin:0 0 18px}
.q-card h1{font-size:28px;line-height:1.2;margin:0 0 6px;overflow-wrap:anywhere;hyphens:auto}
.q-card h2{font-size:20px;margin:0 0 14px}
.q-actions{display:flex;gap:12px;flex-wrap:wrap;margin-top:18px}
.q-actions .grow{flex:1 1 260px}
.q-go{background:var(--qb)!important;color:var(--qb-ink)!important;font-size:16px}
.q-btn2{background:#fff!important;color:var(--text)!important;border:1px solid var(--line)!important}
.q-foot{font-size:12px;color:var(--muted);text-align:center;margin-top:20px}
.q-ok{background:#ecfdf5;border:1px solid #a7f3d0;border-radius:14px;padding:20px}
.q-ok h2{color:#065f46}
.q-badge{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:5px 12px;font-size:13px;font-weight:600;background:#eef2ff;color:#3730a3}
.q-badge.warn{background:#fffbeb;color:#92400e}.q-badge.bad{background:#fef2f2;color:#991b1b}.q-badge.good{background:#ecfdf5;color:#065f46}
.q-text{font-size:15px;color:#374151}.q-ov>:first-child{margin-top:0}.q-terms .ov-block{margin-top:12px}.q-terms .ov-k{font-size:11px;margin-bottom:2px}.q-text p{margin:8px 0}.q-text h2,.q-text h3{margin:16px 0 6px}
.q-opts{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px}
.q-opt{position:relative;display:flex;flex-direction:column;gap:6px;border:2px solid var(--line);border-radius:14px;padding:16px 16px 14px;cursor:pointer;min-height:44px;background:#fff;font-weight:400;margin:0;transition:border-color .12s,box-shadow .12s}
.q-opt:hover{border-color:color-mix(in srgb,var(--qa) 45%,#fff)}
.q-opt input{position:absolute;opacity:0;width:1px;height:1px}
.q-opt:has(input:checked){border-color:var(--qa);box-shadow:0 0 0 3px color-mix(in srgb,var(--qa) 18%,transparent)}
.q-opt:has(input:focus-visible){outline:3px solid var(--qa);outline-offset:2px}
.q-opt b{font-size:16px}.q-opt .q-price{font-size:20px;font-weight:700}.q-opt .q-sub{font-size:13px;color:var(--muted)}
.q-opt .q-rec{position:absolute;top:-11px;right:12px;background:var(--qb);color:var(--qb-ink);border-radius:999px;font-size:11px;font-weight:700;padding:3px 10px;letter-spacing:.02em}
.q-tab{display:none}.q-tab.on{display:block}
.q-sec{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);margin:18px 0 8px}
.q-items{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}
.qi{border:2px solid var(--line);border-radius:14px;padding:18px;display:flex;flex-direction:column;gap:4px}
.qi.opt{border-style:dashed;background:#fcfcfa}
.qi-n{align-self:flex-start;min-width:28px;height:28px;padding:0 9px;border-radius:999px;display:grid;place-items:center;font-weight:700;font-size:13px;background:var(--qa);color:var(--qa-ink)}
.qi:nth-child(3n+2) .qi-n{background:var(--qb);color:var(--qb-ink)}.qi:nth-child(3n) .qi-n{background:var(--qc);color:var(--qc-ink)}
.qi h3{margin:8px 0 0;font-size:18px;line-height:1.3;overflow-wrap:anywhere}
.qi-price{font-size:28px;font-weight:800;margin:4px 0 2px}
.qi-sub{font-size:13px;color:var(--muted)}
.qi p{margin:6px 0 0;font-size:14px;color:#4b5563;white-space:pre-line}
.qi ul{list-style:none;padding:0;margin:8px 0 0}
.qi li{position:relative;padding-left:22px;margin:5px 0;font-size:14px;color:#4b5563}
.qi li:before{content:"";position:absolute;left:2px;top:6px;width:11px;height:11px;border-radius:3px;background:var(--qa)}
.off{color:#047857;font-size:12px}
.q-pick{display:flex;gap:10px;align-items:flex-start;font-weight:600;margin:10px 0 0;min-height:44px;cursor:pointer;font-size:14px}
.q-pick input{width:22px;height:22px;margin-top:1px;flex:none}
.q-tbl{width:100%;border-collapse:collapse;font-size:14px}
.q-tbl th{background:var(--qd);color:#fff;font-size:12px;text-transform:uppercase;letter-spacing:.05em;font-weight:600;padding:9px 10px;text-align:left}
.q-tbl th:first-child{border-radius:8px 0 0 8px}.q-tbl th:last-child{border-radius:0 8px 8px 0}
.q-tbl td{padding:12px 10px;border-bottom:1px solid #f0ede6;vertical-align:top}
.q-tbl tr:nth-child(even) td{background:#faf9f6}
.q-tbl .r{text-align:right;white-space:nowrap}
.q-tbl .n{overflow-wrap:anywhere;hyphens:auto}
.q-tbl .n small{display:block;color:var(--muted);font-size:13px;margin-top:2px;white-space:pre-line}
.q-tbl .q-pick{margin:0;font-weight:400}
.q-tot{margin-top:18px;font-size:14px}
.q-tot div{display:flex;justify-content:space-between;gap:12px;padding:5px 4px}
.q-tot .muted{color:var(--muted)}
.q-tot .big{font-size:18px;font-weight:600;background:color-mix(in srgb,var(--qa) 9%,#f6f5f1);border-radius:12px;padding:14px 18px;margin-top:8px;align-items:center}
.q-tot .big span:last-child{font-size:26px;font-weight:800}
.q-due{display:flex;gap:12px;align-items:center;margin-top:12px;border-radius:12px;background:color-mix(in srgb,var(--qc) 14%,#fff);border:1px solid color-mix(in srgb,var(--qc) 45%,#fff);padding:12px 16px;font-size:14px}
.q-due-i{width:34px;height:34px;border-radius:50%;background:var(--qc);color:var(--qc-ink);display:grid;place-items:center;flex:none}
.q-sign label{font-weight:600}
.q-sign canvas{width:100%;max-width:620px;height:180px;border:1px dashed #9ca3af;border-radius:10px;background:#fff;touch-action:none;display:block}
.q-sign .btn,.q-sign button{min-height:46px}
.q-sign :disabled{opacity:.6;cursor:not-allowed}
@media (max-width:600px){.qh-meta{text-align:left}.q{padding:18px 14px 48px}.q-card{padding:18px}.q-hero h1{font-size:26px}.q-card h1{font-size:23px}.q-tbl .hide-s{display:none}}
@media print{body{background:#fff}.q-noprint{display:none!important}.q-card{box-shadow:none}.q-tab{display:block!important}.q-opt:not(:has(input:checked)){display:none}.qh,.qh-stripe{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
`;

const qtyText = (it: QuoteItem) => `${en() ? String(it.qty) : String(it.qty).replace('.', ',')}${it.unit ? ` ${UNITS[unitCode(it.unit)] ?? ''}` : ''}`;

/** An item's description: several lines become a checklist, one line stays a sentence. */
function descHtml(text: string): string {
  const lines = String(text ?? '')
    .split(/\n+/)
    .map((l) => l.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, '').trim())
    .filter(Boolean);
  if (!lines.length) return '';
  return lines.length > 1 ? `<ul>${lines.map((l) => `<li>${e(l)}</li>`).join('')}</ul>` : `<p>${e(lines[0])}</p>`;
}

const optionalLabel = 'Optional – nach Wunsch dazunehmen';

/** A short list (up to four items) as cards with the price large; a longer one as a table. */
function itemsHtml(items: QuoteItem[], q: QuoteRow, selected: Selection, optionId = '', disabled = false): string {
  const money = (c: number) => centsToMoney(c, q.currency);
  const ticked = new Set(selected.optional_ids);
  const pick = (it: QuoteItem, inner: string) =>
    `<label class="q-pick"><input type="checkbox" class="q-optional" value="${e(it.id)}" data-option="${e(optionId)}"${ticked.has(it.id) ? ' checked' : ''}${disabled ? ' disabled' : ''}><span>${inner}</span></label>`;
  if (items.length <= 4) {
    return `<div class="q-items">${items
      .map((it, i) => {
        const a = lineAmounts(it);
        const off = discountText(it, money);
        const per = Number(it.qty) !== 1 ? `<div class="qi-sub">${e(qtyText(it))} × ${money(it.price_cents)}</div>` : '';
        return `<div class="qi${it.optional ? ' opt' : ''}"><span class="qi-n">${i + 1}</span><h3>${e(it.name)}</h3><div class="qi-price">${money(a.net_cents)}</div>${per}${off ? `<div class="off">– ${e(off)} Rabatt</div>` : ''}${descHtml(it.description)}${it.optional ? pick(it, optionalLabel) : ''}</div>`;
      })
      .join('')}</div>`;
  }
  const row = (it: QuoteItem) => {
    const a = lineAmounts(it);
    const off = discountText(it, money);
    const name = `<b>${e(it.name)}</b>${it.description ? `<small>${e(it.description)}</small>` : ''}`;
    const cell = it.optional ? pick(it, `${name}<small>${optionalLabel}</small>`) : `<span class="n">${name}</span>`;
    return `<tr><td class="n">${cell}</td><td class="r hide-s">${e(qtyText(it))}</td><td class="r hide-s">${money(it.price_cents)}</td><td class="r">${money(a.net_cents)}${off ? `<div class="off">– ${e(off)} Rabatt</div>` : ''}</td></tr>`;
  };
  return `<table class="q-tbl"><thead><tr><th>Position</th><th class="r hide-s">Menge</th><th class="r hide-s">Einzelpreis</th><th class="r">Betrag</th></tr></thead><tbody>${items.map(row).join('')}</tbody></table>`;
}

const DUE_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>';

/** What is due when the customer accepts this choice, or null. */
function dueOf(q: QuoteRow, sel: Selection) {
  try {
    return dueOnAccept(q, quoteTotals(q.doc, sel, q.tax_mode));
  } catch {
    return null; // a deposit that does not fit this choice is caught when the quote is edited
  }
}

/** The sums box and what is due at acceptance for a choice – also what the preview endpoint answers with. */
export function totalsHtml(q: QuoteRow, sel: Selection): string {
  const money = (c: number) => centsToMoney(c, q.currency);
  const t = quoteTotals(q.doc, sel, q.tax_mode);
  const rows: string[] = [];
  if (t.discount_cents > 0) rows.push(`<div class="muted"><span>Positionen</span><span>${money(t.list_cents)}</span></div>`, `<div class="muted"><span>Rabatte</span><span>– ${money(t.discount_cents)}</span></div>`);
  if (t.groups.some((g) => g.rate > 0) || t.discount_cents > 0) rows.push(`<div><span>Summe netto</span><span>${money(t.subtotal_cents)}</span></div>`);
  for (const g of t.groups) if (g.rate > 0) rows.push(`<div class="muted"><span>Umsatzsteuer ${e(en() ? String(g.rate) : String(g.rate).replace('.', ','))} %</span><span>${money(g.tax_cents)}</span></div>`);
  rows.push(`<div class="big"><span>Gesamtbetrag</span><span>${money(t.total_cents)}</span></div>`);
  const d = dueOf(q, sel);
  const due = d
    ? `<div class="q-due"><span class="q-due-i">${DUE_ICON}</span><span><b>${d.kind === 'full' ? 'Mit der Annahme zahlbar' : `Bei Annahme fällig: ${e(depositLabel(d.label))}`}</b> – ${money(d.total_cents)}<br><span class="muted">Sie erhalten die Rechnung sofort per E-Mail und können gleich online bezahlen.</span></span></div>`
    : '';
  return `<div class="q-tot">${rows.join('')}</div>${due}`;
}

/** The figures of the summary boxes for a choice (the page swaps them when the customer picks another variant). */
export function tileValues(q: QuoteRow, sel: Selection): { total: string; due: string } {
  const money = (c: number) => centsToMoney(c, q.currency);
  const d = dueOf(q, sel);
  return { total: money(quoteTotals(q.doc, sel, q.tax_mode).total_cents), due: d ? money(d.total_cents) : '' };
}

function header(app: App, q: QuoteRow, b: QuoteBrand): string {
  const logo = b.logoDark
    ? `<img src="${e(b.logoDark)}" alt="${e(b.name)}">`
    : b.logo
      ? logoIsWide(app, q.location_id, b.logo)
        ? `<span class="qh-chip"><img src="${e(b.logo)}" alt="${e(b.name)}"></span>`
        : `<span class="qh-chip"><img src="${e(b.logo)}" alt=""></span><span>${e(b.name)}</span>`
      : `<span class="qh-mark" aria-hidden="true">${e((b.name.trim()[0] ?? '•').toUpperCase())}</span><span>${e(b.name)}</span>`;
  const line1 = `Angebot${q.number ? ` <b>${e(q.number)}</b>` : ''}${q.sent_at ? ` · ${e(day(q.sent_at))}` : ''}`;
  const line2 = [b.phone, b.website].filter(Boolean).map(e).join(' · ');
  return `<header class="qh"><div class="qh-in"><div class="qh-brand">${logo}</div><div class="qh-meta">${line1}${line2 ? `<br>${line2}` : ''}${b.address ? `<br>${e(b.address)}` : ''}</div></div></header><div class="qh-stripe"></div>`;
}

function frame(app: App, q: QuoteRow, inner: string): string {
  const b = quoteBrand(app, q.location_id);
  const vars = `:root{--qd:${b.dark};--qa:${b.a};--qb:${b.b};--qc:${b.c};--qa-ink:${inkOn(b.a)};--qb-ink:${inkOn(b.b)};--qc-ink:${inkOn(b.c)};--qa-text:${textTone(b.a)}}`;
  const foot = `<div class="q-foot">${e(b.name)}${b.address ? ` · ${e(b.address)}` : ''}${b.email ? ` · <a href="mailto:${e(b.email)}">${e(b.email)}</a>` : ''}</div>`;
  const body = `${header(app, q, b)}<div class="q">${inner}${foot}</div>`;
  return publicPage({ title: `Angebot ${q.number} – ${b.name}`, body, head: `<style>${vars}${CSS}${OVERVIEW_CSS}</style><meta name="robots" content="noindex">`, color: b.a });
}

const notice = (title: string, text: string, kind = '') => `<div class="q-card"><h1>${e(title)}</h1><p class="q-badge ${kind}">${e(kind === 'bad' ? 'Nicht mehr verfügbar' : 'Status')}</p><p class="q-text">${e(text)}</p></div>`;

function acceptedPage(app: App, q: QuoteRow): string {
  const money = (c: number) => centsToMoney(c, q.currency);
  const contract = q.contract_id ? app.db.get<{ public_token: string }>('SELECT public_token FROM contracts WHERE id = ?', q.contract_id) : undefined;
  const inv = q.invoice_id ? loadInvoice(app, q.location_id, q.invoice_id) : undefined;
  const parts: string[] = [];
  if (inv && inv.status !== 'draft') {
    const label = inv.inv_type === 'partial' ? 'Anzahlungsrechnung' : 'Rechnung';
    const paid = inv.status === 'paid';
    // what is still open (a part payment or a credit note is not asked for again); cancelled or credited: nothing
    const open = inv.status === 'void' ? 0 : openCents(inv);
    const due = !paid && open > 0;
    parts.push(
      `<div class="q-card"><h2>${paid ? `${label} bezahlt` : `${label} ${e(inv.number)}`}</h2><p class="q-text">${paid ? 'Vielen Dank – Ihre Zahlung ist bei uns eingegangen.' : due ? `Offener Betrag: <b>${money(open)}</b>. Sie können gleich online bezahlen:` : 'Für diese Rechnung ist nichts mehr offen.'}</p>${due ? String(app.services.invoicePayHtml?.(inv) ?? '') : ''}<p><a class="btn q-btn2" href="/i/${e(inv.public_token)}">${due ? 'Rechnung ansehen / andere Zahlungswege' : 'Rechnung ansehen'}</a></p></div>`,
    );
  }
  const links = [
    contract ? `<a class="btn q-btn2" href="/s/${e(contract.public_token)}">Unterschriebene Kopie</a>` : '',
    `<a class="btn q-btn2" href="/q/${e(q.public_token)}/pdf">Unterschriebenes PDF mit Nachweis</a>`,
  ].filter(Boolean);
  return frame(
    app,
    q,
    `<div class="q-card q-ok"><h2>Vielen Dank – das Angebot ist angenommen</h2><p class="q-text">Sie haben „${e(q.title)}“ am ${e(dayIn(q.accepted_at, app.location(q.location_id)?.timezone, en()))} unterschrieben (${e(q.signer_name)}). Wir melden uns bei Ihnen.${q.accepted_total_cents ? ` Auftragswert: <b>${money(q.accepted_total_cents)}</b>.` : ''}</p>${links.length ? `<div class="q-actions">${links.join('')}</div>` : ''}</div>${parts.join('')}`,
  );
}

/** The page for the quote's token, whatever state it is in. `preview`: the editor's look at a draft – nothing can be signed. */
export function quoteHtml(app: App, q: QuoteRow, o: { preview?: boolean } = {}): string {
  const loc = app.location(q.location_id)!;
  const pv = !!o.preview;
  if (!pv) {
    if (q.status === 'accepted') return acceptedPage(app, q);
    if (q.status === 'declined') return frame(app, q, notice('Angebot abgelehnt', 'Sie haben dieses Angebot abgelehnt. Wenn Sie es sich anders überlegen, melden Sie sich gern bei uns.'));
    if (q.status === 'void') return frame(app, q, notice('Angebot zurückgezogen', `Dieses Angebot wurde zurückgezogen${q.note ? ` (${q.note})` : ''}. Bitte melden Sie sich bei uns – wir senden Ihnen gern ein aktuelles.`, 'bad'));
    const today = ymdInTz(new Date(), loc.timezone || 'Europe/Berlin');
    if (q.status === 'expired' || isExpired(q.valid_until, today)) return frame(app, q, notice('Angebot abgelaufen', `Dieses Angebot war bis ${day(q.valid_until)} gültig. Melden Sie sich bei uns – wir verlängern es gern oder machen ein neues.`, 'bad'));
  }

  const sel = resolveSelection(q.doc);
  const contact = getContact(app, q.location_id, q.contact_id);
  const money = (c: number) => centsToMoney(c, q.currency);
  const many = q.doc.options.length > 1;
  const off = pv ? ' disabled' : '';
  const options = many
    ? `<div class="q-card"><h2>Wählen Sie Ihre Variante</h2><div class="q-opts" role="radiogroup" aria-label="Variante">${q.doc.options
        .map((op) => {
          const t = quoteTotals(q.doc, resolveSelection(q.doc, { option_id: op.id }), q.tax_mode);
          return `<label class="q-opt">${op.recommended ? '<span class="q-rec">EMPFOHLEN</span>' : ''}<input type="radio" name="option" value="${e(op.id)}"${op.id === sel.option_id ? ' checked' : ''}><b>${e(op.name)}</b>${op.description ? `<span class="q-sub">${e(op.description)}</span>` : ''}<span class="q-price">${money(t.subtotal_cents)} <span class="q-sub">netto</span></span></label>`;
        })
        .join('')}</div></div>`
    : '';
  const list = (id: string, items: QuoteItem[], title = '') => (items.length ? `${title ? `<div class="q-sec">${e(title)}</div>` : ''}${itemsHtml(items, q, sel, id, pv)}` : '');
  const optionTabs = q.doc.options.map((op) => `<div class="q-tab${op.id === sel.option_id ? ' on' : ''}" data-tab="${e(op.id)}">${list(op.id, op.items, many ? op.name : '')}</div>`).join('');
  const tv = tileValues(q, sel);
  const tiles = [
    `<div class="q-tile"><small>Gesamtbetrag</small><b id="q-t-total">${tv.total}</b></div>`,
    tv.due ? `<div class="q-tile"><small>Bei Annahme fällig</small><b id="q-t-due">${tv.due}</b></div>` : '',
    q.valid_until ? `<div class="q-tile"><small>Gültig bis</small><b>${e(day(q.valid_until))}</b></div>` : '',
  ].join('');
  const name = contactName(contact);
  const pdf = pv ? `/api/quotes/${e(q.id)}/pdf?locationId=${e(q.location_id)}` : `/q/${e(q.public_token)}/pdf`;

  const body = `
${pv ? '<div class="q-pv" role="status">Vorschau – noch nicht gesendet. Der Kunde sieht diese Seite erst, wenn du das Angebot sendest.</div>' : ''}
<div class="q-hero">
  <div class="q-kick">Angebot</div>
  <h1>${e(q.title)}</h1>
  <p class="q-for">${en() ? 'Prepared for' : 'Für'} <b>${e(name)}</b></p>
</div>
<div class="q-tiles">${tiles}</div>
${q.intro.trim() ? `<div class="q-card"><div class="q-text q-ov">${overviewHtml(q.intro)}</div></div>` : ''}
${options}
<div class="q-card">
  <h2>Ihr Angebot</h2>
  ${list('', q.doc.items)}
  ${optionTabs}
  <div id="q-totals">${totalsHtml(q, sel)}</div>
</div>
${q.terms.trim() ? `<div class="q-card"><h2>Bedingungen</h2><div class="q-text q-ov q-terms">${overviewHtml(q.terms)}</div></div>` : ''}
<form id="q-form" class="q-card q-sign q-noprint" autocomplete="on">
  <h2>Annehmen und unterschreiben</h2>
  <label for="q-name">Vollständiger Name</label>
  <input id="q-name" name="name" required autocomplete="name"${off} value="${e(name === 'Unbekannt' ? '' : [contact?.first_name, contact?.last_name].filter(Boolean).join(' '))}">
  <label style="margin-top:14px">Unterschrift <span class="muted" style="font-weight:400">(mit Maus oder Finger zeichnen)</span></label>
  <canvas id="q-pad" width="620" height="180" aria-label="Unterschriftsfeld"></canvas>
  <p style="margin:8px 0"><button type="button" class="btn q-btn2" id="q-clear"${off}>Löschen</button></p>
  <label class="check" style="margin-top:10px"><input type="checkbox" id="q-agree" required${off}> <span>Ich habe das Angebot gelesen und nehme es mit meiner elektronischen Unterschrift verbindlich an.</span></label>
  <div class="q-actions"><button type="submit" class="grow q-go" id="q-go"${off}>Verbindlich annehmen und unterschreiben</button><button type="button" class="btn q-btn2" id="q-no"${off}>Ablehnen</button><a class="btn q-btn2" href="${pdf}" target="_blank" rel="noopener">PDF herunterladen</a></div>
  <div class="error" id="q-err" role="alert"></div>
</form>
`;
  if (pv) return frame(app, q, body);
  return frame(app, q, `${body}
<script>
(function(){
  var T=${jsonForScript(q.public_token)};
  var form=document.getElementById('q-form'),err=document.getElementById('q-err'),tot=document.getElementById('q-totals');
  function pick(){
    var r=document.querySelector('input[name=option]:checked');var opt=r?r.value:'';
    var ids=[].slice.call(document.querySelectorAll('.q-optional')).filter(function(c){return c.checked&&(c.dataset.option===''||c.dataset.option===opt)}).map(function(c){return c.value});
    return {option_id:opt||null,optional_ids:ids};
  }
  function tabs(){var r=document.querySelector('input[name=option]:checked');[].slice.call(document.querySelectorAll('.q-tab')).forEach(function(t){t.classList.toggle('on',!r||t.dataset.tab===r.value)})}
  var seq=0;
  async function preview(){
    tabs();var n=++seq;
    try{var res=await fetch('/api/public/quotes/'+T+'/preview',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(pick())});var j=await res.json();if(n===seq&&res.ok){tot.innerHTML=j.html;var a=document.getElementById('q-t-total'),d=document.getElementById('q-t-due');if(a&&j.total)a.textContent=j.total;if(d&&j.due)d.textContent=j.due}}catch(x){}
  }
  document.addEventListener('change',function(e){if(e.target.name==='option'||(e.target.classList&&e.target.classList.contains('q-optional')))preview()});
  tabs();
  var cv=document.getElementById('q-pad'),x=cv.getContext('2d'),draw=false,ink=false;
  x.lineWidth=2.4;x.lineCap='round';x.lineJoin='round';x.strokeStyle='#111';
  function pos(e){var r=cv.getBoundingClientRect();return [(e.clientX-r.left)*cv.width/r.width,(e.clientY-r.top)*cv.height/r.height]}
  cv.addEventListener('pointerdown',function(e){draw=true;cv.setPointerCapture(e.pointerId);var p=pos(e);x.beginPath();x.moveTo(p[0],p[1])});
  cv.addEventListener('pointermove',function(e){if(!draw)return;var p=pos(e);x.lineTo(p[0],p[1]);x.stroke();ink=true});
  cv.addEventListener('pointerup',function(){draw=false});
  document.getElementById('q-clear').onclick=function(){x.clearRect(0,0,cv.width,cv.height);ink=false};
  async function post(path,data){var r=await fetch('/api/public/quotes/'+T+'/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});var j=await r.json();if(!r.ok)throw new Error(j.error||'Fehler');return j}
  form.onsubmit=async function(e){
    e.preventDefault();err.textContent='';
    if(!ink){err.textContent='Bitte unterschreiben.';return}
    var b=document.getElementById('q-go');b.disabled=true;
    try{var d=pick();d.name=form.name.value;d.agree=document.getElementById('q-agree').checked;d.signature=cv.toDataURL('image/png');await post('accept',d);location.reload()}
    catch(x){err.textContent=x.message;b.disabled=false}
  };
  document.getElementById('q-no').onclick=async function(){var why=prompt('Angebot ablehnen – möchten Sie uns einen Grund nennen? (optional)');if(why===null)return;try{await post('decline',{reason:why});location.reload()}catch(x){err.textContent=x.message}};
})();
</script>`);
}
