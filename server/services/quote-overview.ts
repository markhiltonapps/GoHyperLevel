import { escapeHtml } from '../core/template.js';

/**
 * The quote's overview and terms as more than plain paragraphs. The editor keeps one simple text box (**bold**, - list,
 * # heading); patterns that people write anyway are laid out for the customer:
 *
 * - a list whose items read "Label: price, details" → price cards (label, the price large, the rest small); a one-line
 *   paragraph ending in ":" right above it is the section title, a closing "(…)" in it a note;
 * - "A · B · C" (three or more parts) → fact chips;
 * - "Label: step → step → step" → numbered steps, "Name (detail)" each;
 * - "Label: Name – text. Name – text." → a two-column list;
 * - "Label: about 200 …; about 20 hours …" → number tiles;
 * - any other "Label: text" → the label as a small heading over the text; the first plain paragraph is the lead.
 *
 * Everything else stays a paragraph or a list. The same blocks feed the PDF (quote-pdf.ts).
 */

export type OvBlock =
  | { t: 'h'; level: number; text: string }
  | { t: 'lead'; text: string }
  | { t: 'p'; lines: string[] }
  | { t: 'facts'; items: { k: string; v: string }[] }
  | { t: 'steps'; label: string; steps: { name: string; detail: string }[] }
  | { t: 'defs'; label: string; defs: { name: string; text: string }[] }
  | { t: 'stats'; label: string; stats: { big: string; text: string }[] }
  | { t: 'labelled'; label: string; text: string }
  | { t: 'cards'; title: string; note: string; cards: { k: string; big: string; rest: string }[] }
  | { t: 'list'; title: string; note: string; items: string[] };

const LABEL = /^([^:]{2,48}?):\s+(\S[\s\S]*)$/;
/** A label is a short name, not a sentence that happens to contain a colon. */
const isLabel = (s: string) => !/[.!?,;]\s|\*\*|https?$/i.test(s) && s.trim().split(/\s+/).length <= 6;

function splitLabel(text: string): { label: string; body: string } | null {
  const m = LABEL.exec(text);
  return m && isLabel(m[1]) ? { label: m[1].trim(), body: m[2].trim() } : null;
}

/** "Ongoing monthly fees (billed separately):" → title and note. */
function titleOf(line: string): { title: string; note: string } {
  const s = line.replace(/:\s*$/, '').trim();
  const m = /^(.*?)\s*\(([^()]+)\)$/.exec(s);
  return m && m[1] ? { title: m[1], note: m[2] } : { title: s, note: '' };
}

/** "$20 per rep per month, $500 minimum. Hosting …" → the first part as the headline when it is short and has a figure. */
function headline(body: string): { big: string; rest: string } {
  const m = /^(.+?)(?:[.,;](?=\s)|$)\s*([\s\S]*)$/.exec(body);
  if (m && m[1].length <= 64 && /\d/.test(m[1])) return { big: m[1].trim(), rest: m[2].trim() };
  return { big: '', rest: body };
}

const sentences = (s: string) => s.split(/(?<=[.!?])\s+(?=[\p{Lu}\d+$€£])/u).map((x) => x.trim()).filter(Boolean);
const DEF = /^([^–—]{1,32}?)\s+[–—-]\s+(.+?)\.?$/;
const STAT = /^((?:\S+\s){0,2}?[~≈+]?[$€£]?\d[\d.,]*(?:\s?[-–]\s?\d[\d.,]*)?\s*(?:%|k\b|x\b|×|(?:hours?|seconds?|minutes?|days?|weeks?|months?|years?|reps?|calls?|languages?|people|users?|percent)\b)?)\s+(.+)$/i;

function enrich(text: string, first: boolean): OvBlock {
  const facts = text.split(/\s+·\s+/);
  if (facts.length >= 3) return { t: 'facts', items: facts.map((f) => { const l = splitLabel(f); return l ? { k: l.label, v: l.body } : { k: '', v: f }; }) };
  const lab = splitLabel(text);
  const body = lab ? lab.body : text;
  const label = lab?.label ?? '';
  const arrows = body.split(/\s+(?:→|->|⟶)\s+/);
  if (arrows.length >= 3 || (arrows.length === 2 && lab)) {
    return {
      t: 'steps',
      label,
      steps: arrows.map((s) => {
        const m = /^(.*?)\s*\(([^()]+)\)\.?$/.exec(s.trim());
        return m && m[1] ? { name: m[1], detail: m[2] } : { name: s.trim().replace(/\.$/, ''), detail: '' };
      }),
    };
  }
  if (lab) {
    const sent = sentences(body);
    if (sent.length >= 2 && sent.every((x) => DEF.test(x))) return { t: 'defs', label, defs: sent.map((x) => { const m = DEF.exec(x)!; return { name: m[1], text: m[2] }; }) };
    const parts = body.replace(/\.\s*$/, '').split(/;\s+/);
    if (parts.length >= 2 && parts.length <= 6 && parts.every((x) => STAT.test(x))) return { t: 'stats', label, stats: parts.map((x) => { const m = STAT.exec(x)!; return { big: m[1], text: m[2] }; }) };
    return { t: 'labelled', label, text: body };
  }
  return first ? { t: 'lead', text } : { t: 'p', lines: [text] };
}

function listBlock(items: string[], head: string): OvBlock {
  const { title, note } = head ? titleOf(head) : { title: '', note: '' };
  const labelled = items.map(splitLabel);
  if (items.length >= 2 && labelled.filter(Boolean).length >= Math.ceil(items.length * 0.66)) {
    return {
      t: 'cards',
      title,
      note,
      cards: items.map((it, i) => {
        const l = labelled[i];
        if (!l) return { k: '', big: '', rest: it };
        const h = headline(l.body);
        return { k: l.label, big: h.big, rest: h.rest };
      }),
    };
  }
  return { t: 'list', title, note, items };
}

export function overviewBlocks(text: string): OvBlock[] {
  const out: OvBlock[] = [];
  let para: string[] = [];
  let list: string[] = [];
  let head = '';
  let plain = 0;
  const flushPara = () => {
    if (!para.length) return;
    // a single line ending in ":" waits for a list that may follow
    if (para.length === 1 && /:\s*$/.test(para[0])) head = para[0];
    else {
      const b = para.length === 1 ? enrich(para[0], plain === 0 && !out.length) : { t: 'p' as const, lines: para };
      if (b.t === 'lead' || b.t === 'p') plain++;
      out.push(b);
    }
    para = [];
  };
  const flushList = () => {
    if (!list.length) return;
    out.push(listBlock(list, head));
    head = '';
    list = [];
  };
  const flushHead = () => {
    if (head) out.push({ t: 'p', lines: [head] });
    head = '';
  };
  for (const raw of String(text ?? '').replace(/\r/g, '').split('\n')) {
    const line = raw.trimEnd();
    const h = /^(#{1,3})\s+(.+)$/.exec(line);
    const li = /^\s*[-*•]\s+(.+)$/.exec(line);
    if (!line.trim()) {
      flushPara();
      flushList();
      continue;
    }
    if (h) {
      flushPara();
      flushList();
      flushHead();
      out.push({ t: 'h', level: h[1].length, text: h[2] });
    } else if (li) {
      flushPara();
      list.push(li[1].trim());
    } else {
      flushList();
      flushHead();
      para.push(line.trim());
    }
  }
  flushPara();
  flushList();
  flushHead();
  return out;
}

const inline = (s: string) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
const kicker = (label: string) => (label ? `<div class="ov-k">${inline(label)}</div>` : '');
const titled = (title: string, note: string) => (title ? `<div class="ov-sec"><h3>${inline(title)}</h3>${note ? `<span class="ov-note">${inline(note)}</span>` : ''}</div>` : '');

export function overviewHtml(text: string): string {
  return overviewBlocks(text)
    .map((b) => {
      switch (b.t) {
        case 'h':
          return `<h${b.level + 1}>${inline(b.text)}</h${b.level + 1}>`;
        case 'lead':
          return `<p class="ov-lead">${inline(b.text)}</p>`;
        case 'p':
          return `<p>${b.lines.map(inline).join('<br>')}</p>`;
        case 'facts':
          return `<div class="ov-facts">${b.items.map((f) => `<span class="ov-fact">${f.k ? `<small>${inline(f.k)}</small>` : ''}<b>${inline(f.v)}</b></span>`).join('')}</div>`;
        case 'steps':
          return `<div class="ov-block">${kicker(b.label)}<ol class="ov-steps">${b.steps.map((s) => `<li><b>${inline(s.name)}</b>${s.detail ? `<span>${inline(s.detail)}</span>` : ''}</li>`).join('')}</ol></div>`;
        case 'defs':
          return `<div class="ov-block">${kicker(b.label)}<dl class="ov-defs">${b.defs.map((d) => `<div><dt>${inline(d.name)}</dt><dd>${inline(d.text)}</dd></div>`).join('')}</dl></div>`;
        case 'stats':
          return `<div class="ov-block">${kicker(b.label)}<div class="ov-stats">${b.stats.map((s) => `<div><b>${inline(s.big)}</b><span>${inline(s.text)}</span></div>`).join('')}</div></div>`;
        case 'labelled':
          return `<div class="ov-block">${kicker(b.label)}<p>${inline(b.text)}</p></div>`;
        case 'cards':
          return `<div class="ov-block">${titled(b.title, b.note)}<div class="ov-cards">${b.cards.map((c) => `<div class="ov-card">${c.k ? `<div class="ov-k">${inline(c.k)}</div>` : ''}${c.big ? `<div class="ov-big">${inline(c.big)}</div>` : ''}${c.rest ? `<p>${inline(c.rest)}</p>` : ''}</div>`).join('')}</div></div>`;
        case 'list':
          return `<div class="ov-block">${titled(b.title, b.note)}<ul>${b.items.map((i) => `<li>${inline(i)}</li>`).join('')}</ul></div>`;
      }
    })
    .join('\n');
}

/** The CSS of the blocks; the page supplies --qa/--qb/--qc, their -ink colours and --qa-text. */
export const OVERVIEW_CSS = `
.ov-lead{font-size:18px;line-height:1.5;color:var(--text);margin:0 0 14px}
.ov-block{margin:18px 0 0}
.ov-k{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--qa-text);margin:0 0 6px}
.ov-block>p{margin:0}
.ov-sec{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;margin:0 0 10px}
.ov-sec h3{margin:0;font-size:17px}
.ov-note{font-size:13px;color:var(--muted)}
.ov-facts{display:flex;flex-wrap:wrap;gap:8px;margin:4px 0 6px}
.ov-fact{display:inline-flex;flex-direction:column;gap:1px;background:#f6f5f1;border:1px solid var(--line);border-radius:10px;padding:7px 12px;font-size:14px;min-width:0;max-width:100%}
.ov-fact small{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:600}
.ov-fact b{font-weight:600;overflow-wrap:anywhere}
.ov-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:12px}
.ov-card{border:1px solid var(--line);border-radius:14px;padding:14px 16px;background:#fff;border-left:5px solid var(--qa);min-width:0}
.ov-card:nth-child(3n+2){border-left-color:var(--qb)}.ov-card:nth-child(3n){border-left-color:var(--qc)}
.ov-card .ov-k{margin-bottom:4px}
.ov-big{font-size:21px;font-weight:800;line-height:1.25;margin:0 0 6px;overflow-wrap:anywhere}
.ov-card p{margin:0;font-size:14px;color:#4b5563}
.ov-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:12px}
.ov-stats>div{background:color-mix(in srgb,var(--qa) 8%,#fff);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:2px}
.ov-stats b{font-size:22px;line-height:1.2}
.ov-stats span{font-size:13px;color:#4b5563}
.ov-defs{margin:0;display:grid;border:1px solid var(--line);border-radius:12px;overflow:hidden}
.ov-defs>div{display:grid;grid-template-columns:minmax(90px,160px) 1fr;gap:12px;padding:10px 14px;border-top:1px solid var(--line)}
.ov-defs>div:first-child{border-top:0}
.ov-defs>div:nth-child(even){background:#faf9f6}
.ov-defs dt{font-weight:700}
.ov-defs dd{margin:0;color:#4b5563;font-size:14px}
.ov-steps{list-style:none;counter-reset:ov;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));gap:10px}
.ov-steps li{counter-increment:ov;position:relative;border:1px solid var(--line);border-radius:12px;padding:12px 14px 12px 50px;background:#fff;display:flex;flex-direction:column;gap:2px;min-width:0}
.ov-steps li:before{content:counter(ov);position:absolute;left:12px;top:12px;width:28px;height:28px;border-radius:50%;background:var(--qa);color:var(--qa-ink);display:grid;place-items:center;font-weight:700;font-size:13px}
.ov-steps li:nth-child(3n+2):before{background:var(--qb);color:var(--qb-ink)}.ov-steps li:nth-child(3n):before{background:var(--qc);color:var(--qc-ink)}
.ov-steps b{font-size:15px}
.ov-steps span{font-size:13px;color:var(--muted)}
@media (max-width:600px){.ov-defs>div{grid-template-columns:1fr;gap:2px}.ov-lead{font-size:16px}}
`;
