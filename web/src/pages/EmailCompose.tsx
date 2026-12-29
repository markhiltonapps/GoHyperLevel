import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import { Icon, type IconName } from "../icons";
import { api, currentLocation } from "../api";
import { useT } from "../i18n";
import { Input, Modal, act, toast, useLoad } from "../ui";

/**
 * The e-mail part of the contact composer (Contacts.tsx `Composer`): a small editor with a formatting bar (bold, italic,
 * underline, lists, link, clear), the writer's own signature (GET/PUT /api/email-signature) and attachments (sent as base64
 * with POST /api/messages, kept with the message and listed under it as downloads). docs/team-inbox.md#send-an-email-or-text-to-a-contact-from-the-contact-page
 */

export const MAX_FILES = 10;
export const MAX_BYTES = 8 * 1024 * 1024;
export type OutFile = { name: string; type: string; size: number; content_base64: string };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Plain text (template, AI draft) as editor content. */
export const textToEditorHtml = (s: string) => esc(s).replace(/\n/g, "<br>");
export const editorIsEmpty = (html: string) => !/<img\b/i.test(html) && !html.replace(/<[^>]*>/g, "").replace(/&nbsp;|\u00a0/g, " ").trim();

/** Picture sizes for a signature logo (width in pixels; the height follows). */
const IMAGE_SIZES: [number, string][] = [
  [120, "Klein (120 px)"],
  [200, "Mittel (200 px)"],
  [300, "Groß (300 px)"],
];

export function fileSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * contentEditable with a formatting bar. Not controlled on every key: outside changes (template, AI draft, reset) replace the content.
 * `images` adds "Insert image" (the signature's logo): the picture is uploaded (POST /api/uploads, public address) and placed at the cursor.
 */
export function RichEditor({ value, onChange, placeholder, label, minHeight = 120, tour, images }: { value: string; onChange: (html: string) => void; placeholder?: string; label: string; minHeight?: number; tour?: string; images?: boolean }) {
  const t = useT("contacts");
  const ref = useRef<HTMLDivElement>(null);
  const range = useRef<Range | null>(null);
  const [linking, setLinking] = useState(false);
  const [url, setUrl] = useState("");
  const [picking, setPicking] = useState(false);
  const [imgWidth, setImgWidth] = useState(200);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.innerHTML !== value) el.innerHTML = value;
  }, [value]);
  const emit = () => onChange(ref.current?.innerHTML ?? "");
  const cmd = (c: string, arg?: string) => {
    ref.current?.focus();
    document.execCommand(c, false, arg);
    emit();
  };
  const saveRange = () => {
    const s = window.getSelection();
    if (s && s.rangeCount && ref.current?.contains(s.anchorNode)) range.current = s.getRangeAt(0).cloneRange();
  };
  const addLink = () => {
    const typed = url.trim();
    if (!typed) return setLinking(false);
    const href = /^(https?:|mailto:|tel:)/i.test(typed) ? typed : typed.includes("@") && !typed.includes("/") ? `mailto:${typed}` : `https://${typed}`;
    ref.current?.focus();
    const s = window.getSelection();
    if (range.current && s) {
      s.removeAllRanges();
      s.addRange(range.current);
    }
    if (!s || s.isCollapsed) document.execCommand("insertHTML", false, `<a href="${esc(href)}">${esc(typed)}</a>`);
    else document.execCommand("createLink", false, href);
    setLinking(false);
    setUrl("");
    emit();
  };
  const restoreRange = () => {
    ref.current?.focus();
    const s = window.getSelection();
    if (range.current && s) {
      s.removeAllRanges();
      s.addRange(range.current);
    }
  };
  const addImage = async (file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return toast(t("Bitte ein PNG-, JPG-, GIF- oder WebP-Bild wählen"));
    if (file.size > 2 * 1024 * 1024) return toast(t("Das Bild ist zu groß (höchstens 2 MB)"));
    setUploading(true);
    try {
      const data = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result ?? ""));
        r.onerror = () => rej(r.error);
        r.readAsDataURL(file);
      });
      const up = await act(() => api.post<{ url: string }>("/api/uploads", { name: file.name, data }));
      if (!up?.url) return;
      restoreRange();
      document.execCommand("insertHTML", false, `<img src="${esc(up.url)}" alt="${esc(file.name.replace(/\.[a-z0-9]+$/i, ""))}" width="${imgWidth}">`);
      emit();
      setPicking(false);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };
  // Pasted text comes in as plain text: no fonts, colours or hidden markup from Word or web pages.
  const paste = (e: ClipboardEvent<HTMLDivElement>) => {
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    document.execCommand("insertText", false, text);
    emit();
  };
  const tool = (icon: IconName, title: string, run: () => void) => (
    <button
      type="button"
      className="btn small ghost rich-tool"
      title={title}
      aria-label={title}
      onMouseDown={(e) => {
        e.preventDefault();
        run();
      }}
    >
      <Icon name={icon} size={15} />
    </button>
  );
  return (
    <div className="rich-editor" data-tour={tour}>
      <div className="rich-toolbar" role="toolbar" aria-label={t("Formatierung")}>
        {tool("bold", t("Fett (Strg+B)"), () => cmd("bold"))}
        {tool("italic", t("Kursiv (Strg+I)"), () => cmd("italic"))}
        {tool("underline", t("Unterstrichen (Strg+U)"), () => cmd("underline"))}
        <span className="rich-sep" aria-hidden />
        {tool("list", t("Aufzählung"), () => cmd("insertUnorderedList"))}
        {tool("listOl", t("Nummerierte Liste"), () => cmd("insertOrderedList"))}
        <span className="rich-sep" aria-hidden />
        {tool("link", t("Link einfügen"), () => {
          saveRange();
          setPicking(false);
          setLinking((v) => !v);
        })}
        {images &&
          tool("image", t("Bild einfügen (z. B. Logo)"), () => {
            saveRange();
            setLinking(false);
            setPicking((v) => !v);
          })}
        {tool("clearFormat", t("Formatierung entfernen"), () => {
          cmd("removeFormat");
          cmd("unlink");
        })}
      </div>
      {images && picking && (
        <div className="row rich-link" style={{ alignItems: "center", flexWrap: "wrap" }}>
          <span className="small muted">{t("Größe")}</span>
          {IMAGE_SIZES.map(([w, label]) => (
            <button key={w} type="button" className={`btn small ${imgWidth === w ? "secondary" : "ghost"}`} aria-pressed={imgWidth === w} onClick={() => setImgWidth(w)}>
              {t(label)}
            </button>
          ))}
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => addImage(e.target.files?.[0])} />
          <button type="button" className="btn small" disabled={uploading} onClick={() => fileRef.current?.click()}>
            {uploading ? t("Lädt hoch …") : t("Bild wählen")}
          </button>
          <button type="button" className="btn small ghost" onClick={() => setPicking(false)}>
            {t("Abbrechen")}
          </button>
          <span className="small muted" style={{ flexBasis: "100%" }}>{t("PNG, JPG, GIF oder WebP, höchstens 2 MB. Zum Entfernen das Bild anklicken und die Entf-Taste drücken.")}</span>
        </div>
      )}
      {linking && (
        <div className="row rich-link" style={{ alignItems: "center" }}>
          <Input
            value={url}
            onChange={setUrl}
            placeholder={t("https://… oder E-Mail-Adresse")}
            aria-label={t("Link-Adresse")}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addLink();
              }
              if (e.key === "Escape") setLinking(false);
            }}
          />
          <button type="button" className="btn small" onClick={addLink}>
            {t("Einfügen")}
          </button>
          <button type="button" className="btn small ghost" onClick={() => setLinking(false)}>
            {t("Abbrechen")}
          </button>
        </div>
      )}
      <div
        ref={ref}
        className={`rich-body${editorIsEmpty(value) ? " empty" : ""}`}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        data-placeholder={placeholder}
        style={{ minHeight }}
        onInput={emit}
        onBlur={emit}
        onPaste={paste}
      />
    </div>
  );
}

/** Reads picked or dropped files as base64; says what was left out (too many, too big). */
export async function readFiles(list: FileList | File[], current: OutFile[], t: (s: string, v?: Record<string, string | number>) => string): Promise<OutFile[]> {
  const out = [...current];
  let total = current.reduce((n, f) => n + f.size, 0);
  for (const file of Array.from(list)) {
    if (out.length >= MAX_FILES) {
      toast(t("Höchstens {n} Anhänge", { n: MAX_FILES }));
      break;
    }
    if (total + file.size > MAX_BYTES) {
      toast(t("„{name}“ passt nicht mehr: Anhänge zusammen höchstens {mb} MB", { name: file.name, mb: MAX_BYTES / 1024 / 1024 }));
      continue;
    }
    const data = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result ?? ""));
      r.onerror = () => rej(r.error);
      r.readAsDataURL(file);
    });
    out.push({ name: file.name, type: file.type || "application/octet-stream", size: file.size, content_base64: data.slice(data.indexOf(",") + 1) });
    total += file.size;
  }
  return out;
}

export function useSignature() {
  return useLoad(() => api.get<{ html: string }>("/api/email-signature").catch(() => ({ html: "" })), []);
}

/** Writing or changing one's own signature (this sub-account). */
export function SignatureDialog({ initial, onClose, onSaved }: { initial: string; onClose: () => void; onSaved: (html: string) => void }) {
  const t = useT("contacts");
  const [html, setHtml] = useState(initial);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const r = await act(() => api.put<{ html: string }>("/api/email-signature", { html }), t("Signatur gespeichert"));
    setBusy(false);
    if (r) onSaved(r.html);
  };
  return (
    <Modal
      title={t("Meine E-Mail-Signatur")}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            {t("Abbrechen")}
          </button>
          <button className="btn" disabled={busy} onClick={save}>
            {t("Speichern")}
          </button>
        </>
      }
    >
      <p className="muted small">{t("Steht unter deinen E-Mails an Kontakte, wenn „Signatur anfügen“ an ist. Gilt für dich in diesem Sub-Account. Leer lassen und speichern löscht sie.")}</p>
      <RichEditor value={html} onChange={setHtml} label={t("Signatur")} placeholder={t("z. B. Name, Firma, Telefon, Website")} minHeight={90} tour="email-signature-editor" images />
    </Modal>
  );
}

/** Files sent with a message: downloads under the bubble. */
export function MessageFiles({ m }: { m: any }) {
  const t = useT("contacts");
  const files: { id: string; name: string; size: number }[] = Array.isArray(m?.files) ? m.files : [];
  if (!files.length) return null;
  return (
    <div className="msg-files">
      {files.map((f) => (
        <a
          key={f.id}
          className="media-link"
          href={`/api/messages/${encodeURIComponent(m.id)}/attachments/${encodeURIComponent(f.id)}?locationId=${encodeURIComponent(currentLocation())}`}
          title={t("Herunterladen")}
          download
        >
          <Icon name="file" size={13} /> {f.name} <span className="muted">({fileSize(f.size)})</span>
        </a>
      ))}
    </div>
  );
}
