import { inflateSync } from 'node:zlib';
import type { App } from '../core/app.js';
import { chatWithTools, type Part } from './agent-llm.js';
import { textCost } from './ai-presets.js';
import { readZip, looksLikeZip } from './umzug-zip.js';

/**
 * Plain text out of the documents people drop into an AI agent's knowledge (modules/chat-agents.ts): Word (.docx), PDF and the
 * usual text files. Word and simple PDFs are read here; a PDF whose text cannot be read this way (scans, embedded fonts with
 * their own glyph codes) goes to the sub-account's AI with document reading, when there is one.
 */

export const DOC_MAX_BYTES = 15 * 1024 * 1024;

export type DocKind = 'pdf' | 'docx' | 'text';

export function docKind(name: string, data: Buffer): DocKind | null {
  const ext = (name.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
  if (data.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (looksLikeZip(data) && (ext === 'docx' || ext === 'docm' || ext === '')) return 'docx';
  if (['txt', 'md', 'markdown', 'csv', 'tsv', 'html', 'htm', 'json', 'xml', 'rtf', 'log'].includes(ext)) return 'text';
  return null;
}

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');

/** The text of a Word document: paragraphs on their own lines, table cells separated by tabs. */
export function docxText(data: Buffer): string {
  let entries;
  try {
    entries = readZip(data, { maxEntries: 2000, maxTotalBytes: 80 * 1024 * 1024, maxEntryBytes: 40 * 1024 * 1024 });
  } catch {
    throw new Error('Die Word-Datei ist beschädigt oder kein .docx');
  }
  // readZip keeps only the file names (word/document.xml → document.xml); a glossary has a small document.xml of its own.
  const doc = entries.filter((e) => e.name === 'document.xml' && e.data.includes('<w:')).sort((x, y) => y.data.length - x.data.length)[0];
  if (!doc) throw new Error('Das ist keine Word-Datei (.docx) – ältere .doc-Dateien bitte als .docx oder PDF speichern');
  const parts = [doc, ...entries.filter((e) => /^(footnotes|endnotes)\.xml$/.test(e.name))];
  return parts
    .map((p) =>
      decodeXml(
        p.data
          .toString('utf8')
          .replace(/<w:delText[^>]*>[\s\S]*?<\/w:delText>/g, '')
          .replace(/<w:tab\/>/g, '\t')
          .replace(/<w:(br|cr)\b[^>]*\/>/g, '\n')
          .replace(/<\/w:tc>/g, '\t')
          .replace(/<\/w:p>/g, '\n')
          .replace(/<[^>]+>/g, ''),
      ),
    )
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// --- PDF ---------------------------------------------------------------------------------------------------------------

/** A PDF literal string "(…)" starting at i (after the parenthesis) → its bytes and the index after the closing one. */
function literal(s: string, i: number): [string, number] {
  let out = '';
  let depth = 1;
  while (i < s.length) {
    const c = s[i++];
    if (c === '\\') {
      const n = s[i++];
      if (n === 'n') out += '\n';
      else if (n === 'r') out += '\r';
      else if (n === 't') out += '\t';
      else if (n === 'b' || n === 'f') out += ' ';
      else if (n >= '0' && n <= '7') {
        let o = n;
        while (o.length < 3 && s[i] >= '0' && s[i] <= '7') o += s[i++];
        out += String.fromCharCode(parseInt(o, 8) & 0xff);
      } else if (n === '\r' || n === '\n') {
        if (n === '\r' && s[i] === '\n') i++;
      } else out += n;
    } else if (c === '(') {
      depth++;
      out += c;
    } else if (c === ')') {
      if (--depth === 0) break;
      out += c;
    } else out += c;
  }
  return [out, i];
}

/** Bytes of a PDF string as text: UTF-16BE with a BOM, else single bytes. */
function bytesText(b: string): string {
  if (b.charCodeAt(0) === 0xfe && b.charCodeAt(1) === 0xff) {
    let o = '';
    for (let i = 2; i + 1 < b.length; i += 2) o += String.fromCharCode((b.charCodeAt(i) << 8) | b.charCodeAt(i + 1));
    return o;
  }
  return b.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
}

/** A font's ToUnicode map: glyph codes (1 or 2 bytes) → text. */
interface CMap {
  bytes: number;
  map: Map<number, string>;
}
const utf16 = (hex: string) => {
  let o = '';
  for (let i = 0; i + 3 < hex.length; i += 4) o += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  return o;
};
export function parseCMap(src: string): CMap {
  const map = new Map<number, string>();
  const space = /begincodespacerange\s*<([0-9a-fA-F]+)>/.exec(src);
  const bytes = space && space[1].length >= 4 ? 2 : 1;
  for (const block of src.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(parseInt(m[1], 16), utf16(m[2]));
  }
  for (const block of src.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)) {
      const lo = parseInt(m[1], 16);
      const hi = Math.min(parseInt(m[2], 16), lo + 65535);
      if (m[3].startsWith('[')) {
        const list = [...m[3].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => utf16(x[1]));
        for (let c = lo; c <= hi && c - lo < list.length; c++) map.set(c, list[c - lo]);
      } else {
        const hex = m[3].slice(1, -1);
        const head = hex.slice(0, -4);
        const last = parseInt(hex.slice(-4) || '0', 16);
        for (let c = lo; c <= hi; c++) map.set(c, utf16(head) + String.fromCharCode(last + (c - lo)));
      }
    }
  }
  return { bytes, map };
}

/** String bytes in a font: through its ToUnicode map when it has one. */
function decodeIn(b: string, cmap: CMap | undefined): string {
  if (!cmap) return bytesText(b);
  let o = '';
  for (let i = 0; i + cmap.bytes - 1 < b.length; i += cmap.bytes) {
    const code = cmap.bytes === 2 ? (b.charCodeAt(i) << 8) | b.charCodeAt(i + 1) : b.charCodeAt(i);
    o += cmap.map.get(code) ?? (cmap.bytes === 1 ? bytesText(b[i]) : '');
  }
  return o;
}

/** The text-showing operators (Tj, TJ, ', ") of one content stream, with line breaks for Td, TD, T-star and ET. */
function contentText(s: string, fonts: Map<string, CMap> = new Map()): string {
  let out = '';
  let i = 0;
  let pending: string[] = [];
  let lastName = '';
  let font: CMap | undefined;
  const nums: number[] = [];
  const flush = (sep: string) => {
    if (pending.length) out += pending.join('');
    pending = [];
    if (sep && !out.endsWith(sep)) out += sep;
  };
  while (i < s.length) {
    const c = s[i];
    if (c === '(') {
      const [b, j] = literal(s, i + 1);
      pending.push(decodeIn(b, font));
      i = j;
    } else if (c === '<' && s[i + 1] !== '<') {
      const j = s.indexOf('>', i);
      if (j < 0) break;
      const hex = s.slice(i + 1, j).replace(/\s+/g, '');
      let b = '';
      for (let k = 0; k + 1 < hex.length; k += 2) b += String.fromCharCode(parseInt(hex.slice(k, k + 2), 16));
      pending.push(decodeIn(b, font));
      i = j + 1;
    } else if (c === '/') {
      let j = i + 1;
      while (j < s.length && !/[\s/<>()[\]{}%]/.test(s[j])) j++;
      lastName = s.slice(i + 1, j);
      i = j;
    } else if (c === '%') {
      const j = s.indexOf('\n', i);
      i = j < 0 ? s.length : j + 1;
    } else if (/[A-Za-z'"*]/.test(c)) {
      let j = i;
      while (j < s.length && /[A-Za-z'"*]/.test(s[j])) j++;
      const op = s.slice(i, j);
      if (op === 'Tj' || op === 'TJ') flush('');
      // Td/TD move the next text; only a move to another line is a line break (kerning moves stay on the line).
      else if (op === 'Td' || op === 'TD') flush(Math.abs(nums[nums.length - 1] ?? 1) > 0.01 ? '\n' : '');
      else if (op === "'" || op === '"' || op === 'T*' || op === 'ET') flush('\n');
      else if (op === 'BT') pending = [];
      else if (op === 'Tf') font = fonts.get(lastName);
      i = j;
    } else if (c === '-' || (c >= '0' && c <= '9') || c === '.') {
      // A big negative kerning value inside TJ is a word gap.
      let j = i + 1;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      const n = Number(s.slice(i, j));
      if (pending.length && n < -180) pending.push(' ');
      nums.push(n);
      if (nums.length > 6) nums.shift();
      i = j;
    } else i++;
  }
  flush('');
  return out;
}

interface PdfObj {
  dict: string;
  stream?: Buffer;
}
/** Every object of a PDF by number – also those packed into object streams – with its stream decoded (Flate or plain). */
function pdfObjects(data: Buffer): Map<number, PdfObj> {
  const raw = data.toString('latin1');
  const objs = new Map<number, PdfObj>();
  const re = /(\d+)\s+\d+\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const num = Number(m[1]);
    const bodyStart = m.index + m[0].length;
    const endObj = raw.indexOf('endobj', bodyStart);
    const s = raw.indexOf('stream', bodyStart);
    if (s >= 0 && (endObj < 0 || s < endObj) && raw.slice(s - 3, s) !== 'end') {
      const dict = raw.slice(bodyStart, s);
      let start = s + 6;
      if (raw[start] === '\r') start++;
      if (raw[start] === '\n') start++;
      const len = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
      let end = len ? start + Number(len[1]) : -1;
      if (end < 0 || end > raw.length || !/^\s*endstream/.test(raw.slice(end, end + 20))) end = raw.indexOf('endstream', start);
      if (end < 0) break;
      let stream: Buffer | undefined = data.subarray(start, end);
      if (/\/FlateDecode/.test(dict)) {
        try {
          stream = inflateSync(stream);
        } catch {
          try {
            stream = inflateSync(stream, { finishFlush: 2 });
          } catch {
            stream = undefined;
          }
        }
      } else if (/\/Filter/.test(dict)) stream = undefined;
      objs.set(num, { dict, stream });
      re.lastIndex = end;
    } else {
      objs.set(num, { dict: raw.slice(bodyStart, endObj < 0 ? raw.length : endObj) });
      if (endObj > 0) re.lastIndex = endObj;
    }
  }
  // Object streams (PDF 1.5+): "num offset …" pairs, then the objects.
  for (const o of [...objs.values()]) {
    if (!o.stream || !/\/Type\s*\/ObjStm/.test(o.dict)) continue;
    const first = Number(/\/First\s+(\d+)/.exec(o.dict)?.[1] ?? 0);
    const n = Number(/\/N\s+(\d+)/.exec(o.dict)?.[1] ?? 0);
    const txt = o.stream.toString('latin1');
    const head = txt.slice(0, first).trim().split(/\s+/).map(Number);
    for (let k = 0; k < n && 2 * k + 1 < head.length; k++) {
      const from = first + head[2 * k + 1];
      const to = 2 * k + 3 < head.length ? first + head[2 * k + 3] : txt.length;
      if (!objs.has(head[2 * k])) objs.set(head[2 * k], { dict: txt.slice(from, to) });
    }
  }
  return objs;
}

/** Font resource names (/F1 …) → their ToUnicode maps, from all pages' resources. */
function fontMaps(objs: Map<number, PdfObj>): Map<string, CMap> {
  const fonts = new Map<string, CMap>();
  const cmaps = new Map<number, CMap | null>();
  const cmapOf = (fontRef: number): CMap | null => {
    if (cmaps.has(fontRef)) return cmaps.get(fontRef)!;
    const f = objs.get(fontRef);
    const tu = f && /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(f.dict);
    const st = tu ? objs.get(Number(tu[1]))?.stream : undefined;
    const c = st ? parseCMap(st.toString('latin1')) : null;
    cmaps.set(fontRef, c && c.map.size ? c : null);
    return cmaps.get(fontRef)!;
  };
  const addPairs = (src: string) => {
    for (const p of src.matchAll(/\/([^\s/<>()[\]]+)\s+(\d+)\s+\d+\s+R/g)) {
      const c = cmapOf(Number(p[2]));
      if (c) fonts.set(p[1], c);
    }
  };
  for (const o of objs.values()) {
    for (const m of o.dict.matchAll(/\/Font\s*(<<[\s\S]*?>>|(\d+)\s+\d+\s+R)/g)) {
      if (m[2]) addPairs(objs.get(Number(m[2]))?.dict ?? '');
      else addPairs(m[1]);
    }
  }
  return fonts;
}

/** The text of a PDF as far as it can be read without rendering: content streams, with the fonts' ToUnicode maps. */
export function pdfPlainText(data: Buffer): string {
  const objs = pdfObjects(data);
  const fonts = fontMaps(objs);
  const texts: string[] = [];
  let total = 0;
  for (const o of objs.values()) {
    if (!o.stream || /\/(Subtype\s*\/(Image|XML)|Type\s*\/(XRef|ObjStm|Metadata)|Length1|FontFile)/.test(o.dict)) continue;
    const str = o.stream.toString('latin1');
    if (!/(Tj|TJ)\b/.test(str) || /begincmap/.test(str)) continue;
    const t = contentText(str, fonts);
    total += t.length;
    texts.push(t);
    if (total > 2_000_000) break;
  }
  return texts
    .join('\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Whether extracted text reads like language (and not glyph codes of embedded fonts). */
export function readable(text: string): boolean {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length < 40) return false;
  const letters = (t.match(/[\p{L}\p{N}]/gu) ?? []).length;
  const all = t.split(' ');
  const words = all.filter((w) => /^[("'“]?[\p{L}][\p{L}'’-]+[.,;:!?)"”]*$/u.test(w)).length;
  return letters / t.length > 0.6 && words / Math.max(1, all.length) > 0.45;
}

/** A PDF read by the sub-account's AI (a connection that understands documents). Null when there is none. */
async function pdfWithAi(app: App, locationId: string, name: string, data: Buffer): Promise<string | null> {
  const svc = app.services.aiConnections;
  const conn = svc?.resolve?.(locationId, 'vision');
  if (!conn) return null;
  if (conn.wire !== 'anthropic' && !(conn.wire === 'openai' && (conn.provider === 'openai' || conn.provider === 'azure'))) return null;
  const part: Part = { type: 'document', mediaType: 'application/pdf', data: data.toString('base64'), name };
  const r = await chatWithTools(
    {
      connection: conn,
      system:
        "You turn documents into plain text for a chatbot knowledge base. Write out all of the document's text content faithfully, in its own language, as plain text with blank lines between sections. Write tables as lines of text. Add no comments of your own.",
      messages: [{ role: 'user', content: [part, { type: 'text', text: 'Write out the text of this document.' }] }],
      tools: [],
      maxTokens: 12_000,
      timeoutMs: 120_000,
      app: { baseUrl: app.baseUrl(), name: 'NeatoOS' },
    },
    svc.fetchFor(conn),
  );
  try {
    svc.recordUsage?.(conn.connectionId, locationId, r.usage, textCost({ ...conn, model: r.model }, r.usage));
  } catch {
    /* usage log is best effort */
  }
  return r.text.trim() || null;
}

/** The text of an uploaded document, and how it was read. Throws (German message) when it cannot be read. */
export async function documentText(app: App, locationId: string, name: string, data: Buffer): Promise<{ text: string; kind: DocKind; via: 'file' | 'ai' }> {
  const kind = docKind(name, data);
  if (!kind) throw new Error('Diese Dateiart wird nicht unterstützt – bitte PDF, Word (.docx) oder eine Textdatei');
  if (kind === 'text') return { text: data.toString('utf8').replace(/^\uFEFF/, ''), kind, via: 'file' };
  if (kind === 'docx') {
    const text = docxText(data);
    if (!text) throw new Error('In dieser Word-Datei steht kein Text');
    return { text, kind, via: 'file' };
  }
  const plain = pdfPlainText(data);
  if (readable(plain)) return { text: plain, kind, via: 'file' };
  let ai: string | null = null;
  try {
    ai = await pdfWithAi(app, locationId, name, data);
  } catch (e) {
    throw new Error(`Die KI konnte das PDF nicht lesen: ${(e as Error).message}`);
  }
  if (ai) return { text: ai, kind, via: 'ai' };
  if (plain.length >= 200) return { text: plain, kind, via: 'file' };
  throw new Error('Aus diesem PDF lässt sich kein Text lesen (z. B. ein Scan). Mit einer KI-Verbindung, die Dokumente lesen kann (Claude oder OpenAI), klappt es – oder den Text als Word-Datei hochladen.');
}
