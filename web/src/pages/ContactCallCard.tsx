import { useEffect, useState } from "react";
import { Icon } from "../icons";
import { api, currentLocation, dt } from "../api";
import { act, Badge, Link, Spinner, toast } from "../ui";
import { useT } from "../i18n";

/**
 * A call on the contact's Activity tab: one line that opens into the recording, the summary, the next step, the to-dos and the
 * transcript as a conversation ("You · 0:02 …"). Data: GET /api/call-intel/by-call/:callId?full=1 (docs/telephony.md#phone-call-transcripts-and-summaries-who-said-what).
 */

interface Utterance {
  speaker: string;
  text: string;
  start_ms?: number;
}
interface ByCall {
  id: string | null;
  status?: "queued" | "transcribing" | "analyzing" | "done" | "failed";
  error?: string;
  ai_error?: string;
  summary?: string;
  next_step?: string;
  action_items?: {
    title: string;
    done: boolean;
    task_id: string | null;
    due: string;
  }[];
  transcript?: string;
  utterances?: Utterance[];
  call: {
    id: string;
    direction: string;
    duration: number;
    recording: boolean;
  } | null;
  auto: boolean;
  min_seconds: number;
  speakers: Record<string, string> | null;
  agent_is_me: boolean;
}

const RUNNING = ["queued", "transcribing", "analyzing"];
const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Activity rows of a call (type call.*, data.callId) – the summary row is shown inside the card of its call. */
export function isCallActivity(a: { type?: string; data?: any }) {
  return (
    !!a.data?.callId &&
    (a.type === "call.completed" || a.type === "call.summary")
  );
}

export function ContactCallCard({
  a,
}: {
  a: {
    id: string;
    type: string;
    summary: string;
    created_at: string;
    data?: any;
  };
}) {
  const t = useT("calls");
  const callId: string = a.data.callId;
  const [open, setOpen] = useState(false);
  const [d, setD] = useState<ByCall | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () =>
    api
      .get<ByCall>(
        `/api/call-intel/by-call/${encodeURIComponent(callId)}?full=1`,
      )
      .then(setD)
      .catch(() => setD(null));
  useEffect(() => {
    void load();
  }, [callId]);
  // While the transcript is being made, look again every few seconds.
  const running = !!d?.status && RUNNING.includes(d.status);
  useEffect(() => {
    if (!running) return;
    const h = setInterval(() => void load(), 5000);
    return () => clearInterval(h);
  }, [running, callId]);

  const badge = !d ? null : d.status === "done" && d.summary ? (
    <Badge tone="green">{t("Zusammenfassung da")}</Badge>
  ) : running ? (
    <Badge tone="blue">{t("Wird transkribiert …")}</Badge>
  ) : d.status === "failed" ? (
    <Badge tone="red">{t("Fehlgeschlagen")}</Badge>
  ) : d.call?.recording ? (
    <Badge>{t("Aufnahme")}</Badge>
  ) : null;
  const label =
    a.type === "call.summary" && d?.call
      ? `${d.call.direction === "in" ? t("Eingehender Anruf") : t("Ausgehender Anruf")} (${mmss(d.call.duration * 1000)})`
      : a.summary;

  const name = (sp: string) =>
    sp === "agent"
      ? d?.agent_is_me
        ? t("Du")
        : (d?.speakers?.agent ?? t("Team"))
      : (d?.speakers?.customer ?? t("Anrufer"));
  const analyze = async () => {
    setBusy(true);
    const r = await act(() =>
      api.post(`/api/call-intel/calls/${encodeURIComponent(callId)}/analyze`),
    );
    setBusy(false);
    if (r) void load();
  };
  const retry = async () => {
    if (!d?.id) return;
    setBusy(true);
    const r = await act(() => api.post(`/api/call-intel/${d.id}/retry`));
    setBusy(false);
    if (r) void load();
  };
  const toggleItem = async (i: number, done: boolean) => {
    if (!d?.id) return;
    const r = await act(() =>
      api.patch<{ items: ByCall["action_items"] }>(
        `/api/call-intel/${d.id}/action-items/${i}`,
        { done },
      ),
    );
    if (r) setD({ ...d, action_items: r.items });
  };
  const makeTask = async (i: number) => {
    if (!d?.id) return;
    const r = await act(() =>
      api.post<{ items: ByCall["action_items"] }>(
        `/api/call-intel/${d.id}/action-items/${i}/task`,
      ),
    );
    if (r) {
      setD({ ...d, action_items: r.items });
      toast(t("Als Aufgabe angelegt"));
    }
  };

  return (
    <li className={`call-card${open ? " open" : ""}`}>
      <button
        type="button"
        className="call-card-head"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <span className="muted small call-card-when">{dt(a.created_at)}</span>
        <Icon
          name={d?.call?.direction === "in" ? "callIn" : "callOut"}
          size={15}
        />
        <span className="call-card-title">{label}</span>
        {badge}
        <span className="call-card-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open && (
        <div className="call-card-body">
          {!d ? (
            <Spinner />
          ) : (
            <>
              {d.call?.recording && (
                <audio
                  className="call-audio"
                  controls
                  preload="none"
                  src={`/api/calls/${encodeURIComponent(callId)}/recording?locationId=${encodeURIComponent(currentLocation())}`}
                />
              )}
              {!d.id && (
                <p className="muted small">
                  {d.call?.recording ? (
                    <>
                      {t(
                        "Dieser Anruf wurde aufgezeichnet, aber noch nicht transkribiert.",
                      )}{" "}
                      <button
                        type="button"
                        className="btn small"
                        disabled={busy}
                        onClick={analyze}
                      >
                        {t("Jetzt transkribieren")}
                      </button>
                    </>
                  ) : d.auto ? (
                    t(
                      "Dieser Anruf wurde nicht aufgezeichnet – deshalb gibt es keine Mitschrift.",
                    )
                  ) : (
                    <>
                      {t(
                        "Dieser Anruf wurde nicht aufgezeichnet – deshalb gibt es keine Mitschrift.",
                      )}{" "}
                      <Link to="settings/telephony">
                        {t(
                          "„Anrufe transkribieren und zusammenfassen“ einschalten",
                        )}
                      </Link>
                      {" – "}
                      {t(
                        "dann stehen bei den nächsten Anrufen hier Mitschrift und Zusammenfassung.",
                      )}
                    </>
                  )}
                </p>
              )}
              {running && (
                <p className="muted small call-card-wait">
                  <Spinner />{" "}
                  {t(
                    "Mitschrift und Zusammenfassung entstehen gerade – meist dauert das etwa eine Minute.",
                  )}
                </p>
              )}
              {d.status === "failed" && (
                <p className="small">
                  <b>{t("Das hat nicht geklappt:")}</b> {d.error || d.ai_error}{" "}
                  <button
                    type="button"
                    className="btn small"
                    disabled={busy}
                    onClick={retry}
                  >
                    {t("Nochmal versuchen")}
                  </button>
                </p>
              )}
              {d.status === "done" && (
                <>
                  {d.summary && (
                    <section>
                      <h4>{t("Zusammenfassung")}</h4>
                      <p>{d.summary}</p>
                    </section>
                  )}
                  {d.next_step && (
                    <section>
                      <h4>{t("Nächster Schritt")}</h4>
                      <p>{d.next_step}</p>
                    </section>
                  )}
                  {!!d.action_items?.length && (
                    <section>
                      <h4>{t("Aufgaben")}</h4>
                      <ul className="call-card-todos">
                        {d.action_items.map((it, i) => (
                          <li key={i}>
                            <label className="check">
                              <input
                                type="checkbox"
                                checked={it.done}
                                onChange={(e) =>
                                  void toggleItem(i, e.target.checked)
                                }
                              />{" "}
                              <span className={it.done ? "muted" : ""}>
                                {it.title}
                              </span>
                            </label>
                            {it.task_id ? (
                              <span className="muted small">
                                {t("in Aufgaben")}
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="link small"
                                onClick={() => void makeTask(i)}
                              >
                                {t("Als Aufgabe anlegen")}
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  {(d.utterances?.length || d.transcript) && (
                    <section>
                      <h4>{t("Mitschrift – wer was gesagt hat")}</h4>
                      {d.utterances?.length ? (
                        <div className="call-chat">
                          {d.utterances.map((u, i) => (
                            <div
                              key={i}
                              className={`call-line ${u.speaker === "agent" ? "me" : "them"}`}
                            >
                              <span className="call-line-who">
                                {name(u.speaker)}
                                {u.start_ms !== undefined
                                  ? ` · ${mmss(u.start_ms)}`
                                  : ""}
                              </span>
                              {u.text}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p style={{ whiteSpace: "pre-wrap" }}>{d.transcript}</p>
                      )}
                    </section>
                  )}
                  <p className="muted small">
                    <Link to={`calls/intel/${d.id}`}>
                      {t(
                        "Ganze Auswertung öffnen (Stimmung, Redeanteile, Bewertung)",
                      )}
                    </Link>
                  </p>
                </>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}
