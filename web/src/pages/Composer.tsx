import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../icons";
import { api } from "../api";
import { type ExtraChannel } from "./MetaInbox";
import { act, confirmDialog, Input, Select, Tabs, Textarea, toast } from "../ui";
import { RichEditor, SignatureDialog, editorIsEmpty, fileSize, readFiles, textToEditorHtml, useSignature, type OutFile } from "./EmailCompose";
import { useT } from "../i18n";
import "../areas/easy-core.css";
import {
  DraftNote,
  DraftOffer,
  finishDraft,
  useDraftFill,
  type ComposerDraft,
} from "./MsgDrafts";

/** The message composer (SMS, e-mail, WhatsApp …) shared by a contact's page and Conversations – a file of its own so
 * Conversations does not load the whole Contacts page. */
export function Composer({
  contact,
  onSent,
  templates,
  chat,
  addon,
  extra,
  initial,
  draft,
  focusEmail,
}: {
  contact: any;
  onSent: () => void;
  templates?: any[];
  chat?: boolean;
  addon?: (a: {
    channel: string;
    setDraft: (body: string, subject?: string) => void;
  }) => ReactNode;
  extra?: ExtraChannel[];
  initial?: string;
  draft?: ComposerDraft;
  /** Counts clicks on the contact's e-mail address: each one opens the e-mail tab, scrolls here and puts the cursor in the subject. */
  focusEmail?: number;
}) {
  const t = useT("contacts");
  const box = useRef<HTMLDivElement>(null);
  // An SMS/WhatsApp draft (agent, MCP) opens in its channel when that channel is offered here (MsgDrafts.tsx).
  const draftOk =
    !!draft &&
    (draft.channel === "sms" || !!extra?.some((x) => x.key === draft.channel));
  const [channel, setChannel] = useState<string>(
    (draftOk && draft!.channel) ||
      initial ||
      (chat ? "chat" : contact.email ? "email" : "sms"),
  );
  // Channels from other modules (WhatsApp, Messenger, Instagram) bring their own editor.
  const ext = extra?.find((x) => x.key === channel);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  // E-mail: formatted text, attachments and the writer's own signature (EmailCompose.tsx).
  const isEmail = channel === "email" && !ext;
  const [html, setHtml] = useState("");
  const [files, setFiles] = useState<OutFile[]>([]);
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const sig = useSignature();
  const [sigOn, setSigOn] = useState<boolean | null>(null);
  const [sigEdit, setSigEdit] = useState(false);
  const sigHtml = sig.data?.html ?? "";
  const useSig = !!sigHtml && (sigOn ?? true);
  const addFiles = async (list: FileList | File[] | null) => {
    if (list?.length) setFiles(await readFiles(list, files, t));
  };
  // Templates and AI drafts are plain text, unless a template already holds HTML.
  const fillEmail = (text: string) => setHtml(/<[a-z][\s\S]*>/i.test(text) ? text : textToEditorHtml(text));
  // A new draft fills the composer only when nothing of one's own is typed, else it is offered (useDraftFill). A WhatsApp draft
  // in the open WhatsApp tab is the panel's business; with another module's tab open its text is unknown, so it only offers.
  const fill = useDraftFill(
    draftOk && !(ext && draft!.channel === channel) ? draft : undefined,
    ext ? " " : isEmail ? (editorIsEmpty(html) ? "" : " ") : body,
    (d) => {
      setChannel(d.channel);
      if (d.channel === "sms") setBody(d.body);
    },
  );
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!focusEmail) return;
    setChannel("email");
    const el = box.current;
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    // after the e-mail tab rendered its subject field
    setTimeout(() => el?.querySelector<HTMLInputElement>("input")?.focus(), 50);
  }, [focusEmail]);
  const tpl = (templates ?? []).filter((x) => x.channel === channel);
  const send = async () => {
    setBusy(true);
    const r = await act(async () =>
      api.post("/api/messages", {
        contact_id: contact.id,
        channel,
        subject,
        ...(isEmail
          ? {
              body: html,
              isHtml: true,
              signature: useSig,
              ...(files.length
                ? { attachments: files.map((f) => ({ filename: f.name, content_type: f.type, content_base64: f.content_base64 })) }
                : {}),
            }
          : { body }),
        ignoreDnd:
          contact.dnd && channel !== "chat"
            ? await confirmDialog(
                t("Kontakt hat „Nicht stören“. Trotzdem senden?"),
              )
            : false,
      }),
    );
    setBusy(false);
    if (r) {
      if (r.status === "failed")
        toast(t("Nicht gesendet: {error}", { error: r.error }));
      else {
        toast(
          r.status === "logged"
            ? t("Gespeichert (kein Versand-Anbieter eingerichtet)")
            : t("Gesendet"),
        );
        if (draft && draft.channel === channel) await finishDraft(draft.id);
      }
      setBody("");
      setHtml("");
      setFiles([]);
      setSubject("");
      onSent();
    }
  };
  const typed = isEmail ? html : body;
  return (
    <div
      className={`composer${drag ? " drop-over" : ""}`}
      data-tour="composer"
      ref={box}
      onDragOver={(e) => {
        if (!isEmail || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false);
      }}
      onDrop={(e) => {
        if (!isEmail || !e.dataTransfer.files.length) return;
        e.preventDefault();
        setDrag(false);
        void addFiles(e.dataTransfer.files);
      }}
    >
      {draft && (
        <DraftNote draft={draft} available={draftOk} onDiscarded={onSent} />
      )}
      {fill.offer && <DraftOffer onTake={fill.take} />}
      <div className="row" style={{ alignItems: "center" }}>
        <Tabs
          tabs={[
            ...(chat ? [["chat", t("Chat")] as [string, string]] : []),
            ["email", t("E-Mail")],
            ["sms", t("SMS")],
            ...(extra ?? []).map((x) => [x.key, x.label] as [string, string]),
          ]}
          value={channel}
          onChange={setChannel}
        />
        {tpl.length > 0 && (
          <div style={{ width: 200 }}>
            <Select
              value=""
              placeholder={t("Vorlage einfügen…")}
              options={tpl.map((x) => [x.id, x.name])}
              onChange={(v) => {
                const hit = tpl.find((x) => x.id === v);
                if (hit) {
                  setSubject(hit.subject);
                  if (channel === "email") fillEmail(hit.body);
                  else setBody(hit.body);
                }
              }}
            />
          </div>
        )}
        {!ext &&
          addon?.({
            channel,
            setDraft: (b, s) => (channel === "email" ? fillEmail(b) : setBody(b), s && setSubject(s)),
          })}
      </div>
      {channel === "email" && (
        <Input
          value={subject}
          onChange={setSubject}
          placeholder={t("Betreff")}
          aria-label={t("Betreff")}
        />
      )}
      {ext?.render(onSent, draft?.channel === channel ? draft : undefined)}
      {isEmail && (
        <>
          <RichEditor
            value={html}
            onChange={setHtml}
            label={t("Nachricht")}
            placeholder={t("Nachricht an {to}", { to: contact.email || t("(keine E-Mail)") })}
            tour="email-editor"
          />
          {useSig && (
            <div className="email-sig-preview muted small" aria-label={t("Signatur")}>
              --
              <br />
              {/* the server keeps only plain formatting tags in a signature (email-compose.ts cleanComposerHtml) */}
              <span dangerouslySetInnerHTML={{ __html: sigHtml }} />
            </div>
          )}
          {files.length > 0 && (
            <div className="msg-files" aria-label={t("Anhänge")}>
              {files.map((f, i) => (
                <span key={`${f.name}-${i}`} className="chip">
                  <Icon name="file" size={13} /> {f.name} <span className="muted">({fileSize(f.size)})</span>
                  <button
                    type="button"
                    className="btn small ghost"
                    aria-label={t("„{name}“ entfernen", { name: f.name })}
                    title={t("Entfernen")}
                    onClick={() => setFiles(files.filter((_, j) => j !== i))}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="row email-extras" style={{ alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                void addFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <button type="button" className="btn small secondary" data-tour="email-attach" onClick={() => fileInput.current?.click()}>
              <Icon name="file" size={14} /> {t("Datei anhängen")}
            </button>
            {sigHtml ? (
              <label className="check" data-tour="email-signature">
                <input type="checkbox" checked={useSig} onChange={(e) => setSigOn(e.target.checked)} /> {t("Signatur anfügen")}
              </label>
            ) : null}
            <button type="button" className="btn small ghost" onClick={() => setSigEdit(true)} data-tour={sigHtml ? undefined : "email-signature"}>
              {sigHtml ? t("Signatur bearbeiten") : t("Signatur anlegen")}
            </button>
            <small className="muted">{t("Dateien auch hierher ziehen")}</small>
          </div>
          {sigEdit && (
            <SignatureDialog
              initial={sigHtml}
              onClose={() => setSigEdit(false)}
              onSaved={(h) => {
                setSigEdit(false);
                setSigOn(null);
                sig.reload();
                if (!h) setSigOn(false);
              }}
            />
          )}
        </>
      )}
      {!ext && !isEmail && (
        <Textarea
          value={body}
          onChange={setBody}
          placeholder={
            channel === "chat"
              ? t("Antwort im Website-Chat")
              : t("SMS an {to}", { to: contact.phone || t("(keine Nummer)") })
          }
          aria-label={t("Nachricht")}
          rows={4}
        />
      )}
      {!ext && (
        <div
          className="row"
          style={{ justifyContent: "space-between", alignItems: "center" }}
        >
          {/* the placeholder warning only when someone actually types one */}
          <small className="muted">
            {channel === "sms"
              ? t("{chars} Zeichen · {sms} SMS", {
                  chars: body.length,
                  sms: Math.max(1, Math.ceil(body.length / 160)),
                })
              : typed.includes("{{")
                ? t(
                    "Platzhalter wie {{contact.first_name}} gehen hier nicht – nur in Workflows/Kampagnen.",
                  )
                : null}
          </small>
          <button
            className="btn"
            disabled={(isEmail ? editorIsEmpty(html) : !body) || busy}
            onClick={send}
          >
            {t("Senden")}
          </button>
        </div>
      )}
    </div>
  );
}

/** GDPR erasure: everything about the person in every area; invoices, signed contracts, sent reminders and the agency's projects stay (unlinked). */
