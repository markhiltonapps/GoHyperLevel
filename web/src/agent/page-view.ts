/**
 * What the NeatoOS Agent "sees" (docs/agent.md#the-agent-sees-the-page): a text reading of the page the person has open, sent
 * with each message while the context chip is on – headings, the chosen tab, form fields with their values and labels, buttons,
 * tables (first rows), lists and texts, an open dialog first, and what the person has selected. So "do X with this page" works
 * without describing it. Only what is visible; password fields, hidden fields and the panel itself never; at most MAX characters.
 * The server marks it as data, not instructions (modules/agent.ts), because a page can show outsiders' text (messages, forms).
 */

const MAX = 12000;
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'IFRAME', 'OBJECT']);
/** Not the page: the agent panel, the floating assistant, toasts, the side menu. */
const OUTSIDE = '.agent-panel, .cmp-edge, .toasts, .toast, .side, .tour-layer, [data-agent-skip]';

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

function visible(el: Element): boolean {
  const h = el as HTMLElement;
  if (h.hidden || h.getAttribute('aria-hidden') === 'true') return false;
  if (typeof h.checkVisibility === 'function') return h.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true } as any);
  const st = getComputedStyle(h);
  return st.display !== 'none' && st.visibility !== 'hidden';
}

/** The label people see for a field: <label for>, a wrapping label, aria-label, the field's .field label, placeholder. */
function labelOf(el: HTMLElement): string {
  const id = el.id;
  const byFor = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
  const wrap = el.closest('label');
  const field = el.closest('.field');
  const aria = el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') ? document.getElementById(el.getAttribute('aria-labelledby')!)?.textContent : '');
  const fromField = field?.querySelector(':scope > label, :scope > .label, :scope > span')?.textContent;
  return clean(byFor?.textContent || aria || fromField || (wrap ? wrap.textContent : '') || el.getAttribute('placeholder') || el.getAttribute('name') || '').slice(0, 80);
}

function fieldLine(el: HTMLElement): string | null {
  const tag = el.tagName;
  if (tag === 'SELECT') {
    const s = el as HTMLSelectElement;
    return `Feld „${labelOf(el)}“: ${clean(s.selectedOptions[0]?.textContent) || '–'} (Auswahl)`;
  }
  const i = el as HTMLInputElement;
  const type = (i.type || 'text').toLowerCase();
  if (type === 'password' || type === 'hidden' || type === 'file') return type === 'file' ? `Datei-Feld „${labelOf(el)}“` : null;
  if (type === 'checkbox' || type === 'radio') return `${i.checked ? '[x]' : '[ ]'} ${labelOf(el)}`;
  if (type === 'submit' || type === 'button') return `[Knopf: ${clean(i.value)}]`;
  const val = tag === 'TEXTAREA' ? (el as HTMLTextAreaElement).value : i.value;
  const shown = val.length > 600 ? `${val.slice(0, 600)} … (${val.length} Zeichen)` : val;
  return `Feld „${labelOf(el)}“: ${shown ? shown.replace(/\n/g, ' ⏎ ') : '(leer)'}${el.hasAttribute('disabled') ? ' (gesperrt)' : ''}`;
}

function tableLines(t: HTMLTableElement, out: string[]) {
  const rows = Array.from(t.rows).filter(visible);
  out.push(`Tabelle (${rows.length} Zeilen):`);
  for (const r of rows.slice(0, 16)) out.push(`| ${Array.from(r.cells).map((c) => clean(c.textContent).slice(0, 60)).join(' | ')} |`);
  if (rows.length > 16) out.push(`… ${rows.length - 16} weitere Zeilen`);
}

function walk(node: Element, out: string[], done?: Set<Element>) {
  if (out.length > 600 || done?.has(node)) return;
  if (SKIP.has(node.tagName.toUpperCase()) || node.matches(OUTSIDE) || !visible(node)) {
    if (node.tagName === 'IFRAME') {
      const title = clean(node.getAttribute('title'));
      if (title) out.push(`[Eingebettete Vorschau: ${title}]`);
    }
    return;
  }
  const tag = node.tagName;
  const role = node.getAttribute('role');
  if (/^H[1-6]$/.test(tag)) return void out.push(`${'#'.repeat(Number(tag[1]))} ${clean(node.textContent)}`);
  if (tag === 'TABLE') return tableLines(node as HTMLTableElement, out);
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
    const l = fieldLine(node as HTMLElement);
    if (l) out.push(l);
    return;
  }
  if (tag === 'BUTTON' || role === 'button' || role === 'tab' || role === 'switch' || role === 'menuitem') {
    const text = clean(node.textContent) || clean(node.getAttribute('aria-label')) || clean(node.getAttribute('title'));
    if (!text) return;
    if (role === 'tab') return void out.push(`[Reiter: ${text}${node.getAttribute('aria-selected') === 'true' ? ' – geöffnet' : ''}]`);
    const pressed = node.getAttribute('aria-pressed') === 'true' || node.getAttribute('aria-checked') === 'true' ? ' – an' : '';
    return void out.push(`[Knopf: ${text.slice(0, 60)}${pressed}${(node as HTMLButtonElement).disabled ? ' – gesperrt' : ''}]`);
  }
  // a label's words are already in its field's line ("Feld „Name“: …"): only the fields inside it
  if (tag === 'LABEL') {
    for (const f of Array.from(node.querySelectorAll('input, select, textarea'))) walk(f, out, done);
    return;
  }
  if (tag === 'A') {
    const text = clean(node.textContent);
    if (text) out.push(`[Link: ${text.slice(0, 80)}]`);
    return;
  }
  if (tag === 'IMG') {
    const alt = clean(node.getAttribute('alt'));
    if (alt) out.push(`[Bild: ${alt.slice(0, 80)}]`);
    return;
  }
  if ((node as HTMLElement).isContentEditable && node.parentElement && !(node.parentElement as HTMLElement).isContentEditable) {
    return void out.push(`Textfeld: ${clean(node.textContent).slice(0, 1500)}`);
  }
  // text directly in this element (not in its children's own lines)
  let own = '';
  for (const c of Array.from(node.childNodes)) if (c.nodeType === Node.TEXT_NODE) own += c.textContent;
  own = clean(own);
  if (own) out.push(tag === 'LI' ? `• ${own}` : own);
  for (const c of Array.from(node.children)) walk(c, out, done);
}

/** The reading of the current page, as plain text for the agent. Empty when there is no page (e.g. outside the app). */
export function pageView(): string {
  if (typeof document === 'undefined') return '';
  const out: string[] = [];
  out.push(`Titel: ${clean(document.title)}`);
  const sel = clean(window.getSelection?.()?.toString()).slice(0, 2000);
  if (sel) out.push(`Markiert: „${sel}“`);
  const dialogs = Array.from(document.querySelectorAll('.modal, [role="dialog"]')).filter((d) => visible(d) && !d.matches(OUTSIDE) && !d.closest(OUTSIDE));
  for (const d of dialogs) {
    out.push('--- Offener Dialog ---');
    walk(d, out);
    out.push('--- Seite dahinter ---');
  }
  const main = document.querySelector('.main .content') ?? document.querySelector('main') ?? document.body;
  if (main) walk(main, out, new Set(dialogs));
  // drop repeats next to each other (a label printed by its field and by itself)
  const lines = out.filter((l, i) => l && l !== out[i - 1]);
  let text = '';
  for (const l of lines) {
    if (text.length + l.length + 1 > MAX) {
      text += '\n… (gekürzt)';
      break;
    }
    text += `${text ? '\n' : ''}${l}`;
  }
  return text;
}
