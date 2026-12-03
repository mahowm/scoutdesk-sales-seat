"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ScoutBuild } from "@/components/sequences/scout-build";
import { ScoutMarkdown } from "@/components/sequences/scout-markdown";
import { Button, cx, Field } from "@/components/ui";
import { callRequestFieldIssue } from "@/lib/scout/call-request";
import {
  appendMessageArgs,
  closeSessionArgs,
  getMessagesArgs,
  interpretHistoryResult,
  legacyTranscriptNotice,
  mergeEarlierMessages,
  openSessionArgs,
  panelMessages,
  parseMessagePage,
  SCOUT_HISTORY_RPC,
  sessionIdFromOpen,
  USER_MESSAGE_MAX,
  v2IntroClientMsgId,
} from "@/lib/scout/history";
import { stripForClient } from "@/lib/scout/redact";
import { SCOUT_INTRO, SOMETHING_ELSE, splitSuggestions, staticIntro } from "@/lib/scout/suggestions";
import { HOMEWORK_LINE, homeworkVisible, scoutJobReply, transcriptEdition, V2_LOCKED_INTRO } from "@/lib/scout/v2/playbook";

type ChatMessage = { role: "user" | "assistant"; content: string; suggestions?: string[]; id?: string };

function historyError(error: { code?: string | null; message?: string | null; hint?: string | null } | null, data: unknown) {
  return interpretHistoryResult({ error, data });
}

function MicButtonIcon({ listening }: { listening: boolean }) {
  return (
    <span className="inline-flex items-center gap-1" aria-hidden="true">
      <svg
        className={cx("h-4 w-4", listening && "motion-safe:animate-pulse")}
        viewBox="0 0 24 24"
        fill={listening ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
        <path d="M12 19v3" />
      </svg>
      {listening ? <span className="h-2.5 w-2.5 rounded-[2px] bg-current" /> : null}
    </span>
  );
}

type SpeechRec = {
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type SavedSequence = { ref: string; label: string; steps: string[] };

function storageKey(userId: string, clientId: string) {
  return `sd-scout-chat:${userId}:${clientId}`;
}

function sessionKey(userId: string, clientId: string) {
  return `sd-scout-session:${userId}:${clientId}`;
}

function scoutSessionId(userId: string, clientId: string): string {
  const existing = localStorage.getItem(sessionKey(userId, clientId));
  if (existing) return existing;
  const created = crypto.randomUUID();
  localStorage.setItem(sessionKey(userId, clientId), created);
  return created;
}

function readStored(userId: string, clientId: string): ChatMessage[] {
  if (!userId || !clientId || typeof localStorage === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(userId, clientId)) || "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      const row = item && typeof item === "object" ? item as { role?: unknown; content?: unknown } : null;
      const role = row?.role === "assistant" ? "assistant" : row?.role === "user" ? "user" : null;
      const content = typeof row?.content === "string" ? stripForClient(row.content) : "";
      return role && content ? [{ role, content }] : [];
    });
  } catch {
    return [];
  }
}

export function ScoutChat({
  supabase,
  userId,
  clientId,
  actAsSession,
  phone,
  onClose,
  onManual,
  onSaved,
}: {
  supabase: SupabaseClient;
  userId: string;
  clientId: string;
  actAsSession: string | null;
  phone?: string | null;
  onClose: () => void;
  onManual: () => void;
  onSaved: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [building, setBuilding] = useState(false);
  const [homework, setHomework] = useState(false);
  const [edition, setEdition] = useState<"v1" | "v2" | null>(null);
  const [manualOffer, setManualOffer] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const [callEnabled, setCallEnabled] = useState(false);
  const [callOpen, setCallOpen] = useState(false);
  const [callPhone, setCallPhone] = useState(phone || "");
  const [callWhen, setCallWhen] = useState("");
  const [callNote, setCallNote] = useState<string | null>(null);
  const [callErrors, setCallErrors] = useState<{ phone?: string; time?: string; note?: string }>({});
  const [canDictate, setCanDictate] = useState(false);
  const [listening, setListening] = useState(false);
  const [historyFlag, setHistoryFlag] = useState<boolean | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const [mounted, setMounted] = useState(false);
  const started = useRef(false);
  const historyMode = useRef(false);
  const historySession = useRef<string | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const composer = useRef<HTMLTextAreaElement | null>(null);
  const speech = useRef<SpeechRec | null>(null);

  useEffect(() => {
    const host = window as Window & { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
    setCanDictate(Boolean(host.SpeechRecognition || host.webkitSpeechRecognition));
  }, []);

  useEffect(() => {
    let cancelled = false;
    let settled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || settled) return;
      settled = true;
      setHistoryFlag(false);
    }, 4000);
    void fetch("/api/scout/history")
      .then((response) => response.json())
      .then((body: { enabled?: boolean }) => {
        if (cancelled || settled) return;
        settled = true;
        setHistoryFlag(body?.enabled === true);
      })
      .catch(() => {
        if (cancelled || settled) return;
        settled = true;
        setHistoryFlag(false);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/scout/call-request")
      .then((response) => response.json())
      .then((body: { enabled?: boolean }) => {
        if (!cancelled && body?.enabled === true) setCallEnabled(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  function remember(next: ChatMessage[]) {
    setMessages(next);
    if (!historyMode.current && userId && clientId) localStorage.setItem(storageKey(userId, clientId), JSON.stringify(next));
  }

  function applyReply(history: ChatMessage[], body: { reply?: string; suggestions?: string[]; manual?: boolean; handoff?: boolean; sequences?: SavedSequence[] }) {
    const split = splitSuggestions(stripForClient(body.reply || ""));
    const prior = history.map((item) => ({ ...item, suggestions: undefined }));
    remember([...prior, { role: "assistant", content: split.reply, suggestions: body.suggestions?.length ? body.suggestions : split.suggestions }]);
    if (body.manual) setManualOffer(true);
    const labels = (body.sequences ?? []).flatMap((item) => item.steps.filter((step) => step.trim()));
    if (labels.length) setSteps(labels);
    if (body.handoff) onSaved();
  }

  async function ask(history: ChatMessage[]) {
    setBusy(true);
    setBuilding(false);
    setHomework(false);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      const response = await fetch("/api/scout", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          messages: historyMode.current ? [] : history,
          clientId,
          actAsSession,
          sessionId: historyMode.current ? historySession.current || "" : scoutSessionId(userId, clientId),
          playbook: edition,
        }),
      });
      if (response.status === 401 || response.status === 429 || response.status === 503 || !response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string; manual?: boolean };
        remember([...history, { role: "assistant", content: stripForClient(body.error || "Scout could not reply just now.") }]);
        if (body.manual || response.status === 503 || response.status === 429) setManualOffer(true);
        return;
      }
      const started = await response.json() as { jobId?: string };
      if (!started.jobId) {
        remember([...history, { role: "assistant", content: "Scout could not reply just now. You can fill in the form instead." }]);
        setManualOffer(true);
        return;
      }
      const sessionHeader: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      for (let attempt = 0; attempt < 120; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const jobResponse = await fetch(`/api/scout/jobs/${started.jobId}`, { headers: sessionHeader });
        if (jobResponse.status === 401 || jobResponse.status === 404) {
          setBuilding(false);
          remember([...history, { role: "assistant", content: "Scout could not reply just now. You can fill in the form instead." }]);
          setManualOffer(true);
          return;
        }
        const job = await jobResponse.json() as { status?: string; phase?: string; reply?: string; suggestions?: string[]; error?: string; manual?: boolean; handoff?: boolean; playbook?: "v1" | "v2"; sequences?: SavedSequence[] };
        const reply = scoutJobReply(job.reply);
        setHomework(homeworkVisible(job));
        if (job.playbook === "v1" || job.playbook === "v2") {
          setEdition(job.playbook);
          const id = historyMode.current ? historySession.current : scoutSessionId(userId, clientId);
          if (id) sessionStorage.setItem(`sd-scout-playbook:${id}`, job.playbook);
        }
        if (job.phase === "homework" && job.status === "running" && !reply) {
          setBuilding(false);
          continue;
        }
        if (job.phase === "building" && job.status === "running") {
          setBuilding(true);
          continue;
        }
        if (reply && job.status === "running") {
          setHomework(false);
          setBuilding(false);
          const split = splitSuggestions(stripForClient(reply));
          setMessages([...history, { role: "assistant", content: split.reply }]);
        }
        if (job.status === "done" || job.status === "error") {
          setBuilding(false);
          setHomework(false);
          if (job.error && !reply) {
            remember([...history, { role: "assistant", content: stripForClient(job.error) }]);
            if (job.manual) setManualOffer(true);
            return;
          }
          applyReply(history, { reply, suggestions: job.suggestions, manual: job.manual, handoff: job.handoff, sequences: job.sequences });
          return;
        }
      }
      setBuilding(false);
      remember([...history, { role: "assistant", content: "Scout could not reply just now. You can fill in the form instead." }]);
      setManualOffer(true);
    } catch {
      setBuilding(false);
      remember([...history, { role: "assistant", content: "Scout could not reply just now. You can fill in the form instead." }]);
      setManualOffer(true);
    } finally {
      setBusy(false);
      setHomework(false);
    }
  }

  async function resumeChat() {
    historyMode.current = true;
    setBusy(true);
    const flagBody = await fetch("/api/scout").then((response) => response.json()).catch(() => ({})) as { playbook?: string };
    const flag = flagBody.playbook === "v2" ? "v2" : "v1";
    const opened = await supabase.schema("sales").rpc(SCOUT_HISTORY_RPC.open, openSessionArgs(clientId, actAsSession));
    const openResult = historyError(opened.error, opened.data);
    if (!openResult.ok) {
      setBanner(openResult.message);
      if (openResult.closed) setConfirmNew(true);
      setBusy(false);
      setBooting(false);
      return;
    }
    const id = sessionIdFromOpen(openResult.data);
    if (!id) {
      setBanner("Scout could not open this chat.");
      setBusy(false);
      setBooting(false);
      return;
    }
    historySession.current = id;
    const loaded = await supabase.schema("sales").rpc(SCOUT_HISTORY_RPC.get, getMessagesArgs(id, actAsSession, 50, null));
    const pageResult = historyError(loaded.error, loaded.data);
    if (!pageResult.ok) {
      setBanner(pageResult.message);
      setBusy(false);
      setBooting(false);
      return;
    }
    const page = parseMessagePage(pageResult.data);
    setHasMore(page.hasMore);
    setNextBefore(page.nextBefore);
    let chat = panelMessages(page);
    const editionNow = transcriptEdition(chat) ?? flag;
    setEdition(editionNow);
    if (editionNow === "v2" && !chat.some((item) => item.role === "assistant" && item.content.includes(V2_LOCKED_INTRO))) {
      await supabase.schema("sales").rpc(SCOUT_HISTORY_RPC.append, appendMessageArgs({
        sessionId: id,
        role: "assistant",
        content: V2_LOCKED_INTRO,
        clientMsgId: v2IntroClientMsgId(id),
        actAs: actAsSession,
      }));
      chat = [{ role: "assistant", content: V2_LOCKED_INTRO, id: "v2-intro" }, ...chat];
    }
    let legacy: string | null = null;
    try {
      legacy = legacyTranscriptNotice(localStorage.getItem(storageKey(userId, clientId)));
      localStorage.removeItem(storageKey(userId, clientId));
      localStorage.removeItem(sessionKey(userId, clientId));
    } catch {
      legacy = null;
    }
    if (chat.length === 0) {
      if (legacy) setBanner(legacy);
      setMessages([]);
      setBusy(false);
      setBooting(false);
      return;
    }
    setMessages(chat);
    setBusy(false);
    setBooting(false);
  }

  async function loadEarlier() {
    const id = historySession.current;
    if (!historyMode.current || !id || !nextBefore || loadingEarlier) return;
    setLoadingEarlier(true);
    const loaded = await supabase.schema("sales").rpc(SCOUT_HISTORY_RPC.get, getMessagesArgs(id, actAsSession, 50, nextBefore));
    const pageResult = historyError(loaded.error, loaded.data);
    if (!pageResult.ok) {
      setBanner(pageResult.message);
      setLoadingEarlier(false);
      return;
    }
    const page = parseMessagePage(pageResult.data);
    setHasMore(page.hasMore);
    setNextBefore(page.nextBefore);
    setMessages((current) => mergeEarlierMessages(current, panelMessages(page).map((item) => ({ role: item.role, content: item.content, id: item.id }))));
    setLoadingEarlier(false);
  }

  async function startFresh() {
    const id = historySession.current;
    setConfirmNew(false);
    if (!id) return;
    setBusy(true);
    const closed = await supabase.schema("sales").rpc(SCOUT_HISTORY_RPC.close, closeSessionArgs(id, actAsSession));
    const result = historyError(closed.error, closed.data);
    if (!result.ok && !result.closed) {
      setBanner(result.message);
      setBusy(false);
      return;
    }
    const previous = historySession.current;
    if (previous) sessionStorage.removeItem(`sd-scout-playbook:${previous}`);
    setEdition(null);
    setMessages([]);
    setSteps([]);
    setManualOffer(false);
    setBanner(null);
    await resumeChat();
  }

  useEffect(() => {
    setMounted(true);
    const root = document.documentElement;
    const previousOverflow = document.body.style.overflow;
    root.dataset.scoutPanel = "open";
    document.body.style.overflow = "hidden";
    return () => {
      delete root.dataset.scoutPanel;
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    const id = historySession.current || (userId && clientId ? scoutSessionId(userId, clientId) : "");
    const storedEdition = transcriptEdition(messages);
    if (storedEdition) {
      setEdition(storedEdition);
      if (id) sessionStorage.setItem(`sd-scout-playbook:${id}`, storedEdition);
      return;
    }
    const sticky = id ? sessionStorage.getItem(`sd-scout-playbook:${id}`) : null;
    if (sticky === "v1" || sticky === "v2") {
      setEdition(sticky);
      return;
    }
    let cancelled = false;
    void fetch("/api/scout")
      .then((response) => response.json())
      .then((body: { playbook?: string }) => {
        if (!cancelled) setEdition(body.playbook === "v2" ? "v2" : "v1");
      })
      .catch(() => {
        if (!cancelled) setEdition("v1");
      });
    return () => {
      cancelled = true;
    };
  }, [userId, clientId, messages]);

  useEffect(() => {
    if (historyFlag !== false || edition !== "v2") return;
    if (messages.some((item) => item.role === "assistant" && item.content.includes(V2_LOCKED_INTRO))) return;
    const next = [{ role: "assistant" as const, content: V2_LOCKED_INTRO }, ...messages];
    setMessages(next);
    if (userId && clientId) localStorage.setItem(storageKey(userId, clientId), JSON.stringify(next));
  }, [historyFlag, edition, messages, userId, clientId]);

  useEffect(() => {
    if (historyFlag === null || started.current) return;
    started.current = true;
    if (historyFlag) {
      void resumeChat();
      return;
    }
    setBooting(false);
    const stored = readStored(userId, clientId);
    if (stored.length) setMessages(stored);
    // The opening turn runs once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, historyFlag, userId]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages, busy]);

  async function sendText(text: string) {
    const cleaned = text.trim();
    if (!cleaned || busy || booting) return;
    if (historyMode.current) {
      const id = historySession.current;
      if (!id) return;
      const content = cleaned.slice(0, USER_MESSAGE_MAX);
      const appended = await supabase.schema("sales").rpc(SCOUT_HISTORY_RPC.append, appendMessageArgs({
        sessionId: id,
        role: "user",
        content,
        clientMsgId: crypto.randomUUID(),
        actAs: actAsSession,
      }));
      const result = historyError(appended.error, appended.data);
      if (!result.ok) {
        setBanner(result.message);
        if (result.closed) setConfirmNew(true);
        return;
      }
      const next = [...messages.map((item) => ({ ...item, suggestions: undefined })), { role: "user" as const, content }];
      setDraft("");
      remember(next);
      void ask(next);
      return;
    }
    const next = [...messages.map((item) => ({ ...item, suggestions: undefined })), { role: "user" as const, content: cleaned.slice(0, 4000) }];
    setDraft("");
    remember(next);
    void ask(next);
  }

  function send(event: React.FormEvent) {
    event.preventDefault();
    sendText(draft);
  }

  function dictate() {
    const host = window as Window & { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
    const Ctor = host.SpeechRecognition || host.webkitSpeechRecognition;
    if (!Ctor) return;
    if (listening && speech.current) {
      speech.current.stop();
      setListening(false);
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-GB";
    rec.onresult = (event) => {
      const said = event.results[0]?.[0]?.transcript || "";
      if (!said) return;
      setDraft((current) => (current ? `${current} ${said}` : said));
    };
    rec.onend = () => setListening(false);
    speech.current = rec;
    setListening(true);
    rec.start();
  }

  async function requestCall(event: React.FormEvent) {
    event.preventDefault();
    if (!callEnabled) return;
    const issues = callRequestFieldIssue({ phone: callPhone, preferredTime: callWhen });
    setCallErrors(issues);
    if (issues.phone || issues.time) return;
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    const response = await fetch("/api/scout/call-request", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        phone: callPhone.trim(),
        preferredTime: callWhen.trim(),
        note: "Requested from the Scout chat.",
        clientId,
      }),
    });
    const body = await response.json().catch(() => ({})) as { message?: string; field?: "phone" | "time" | "note" };
    if (body.field) setCallErrors({ [body.field]: body.message || "Check that field." });
    setCallNote(typeof body.message === "string" && body.message.trim() ? body.message : "That request was not sent.");
  }

  const hasAssistant = messages.some((item) => item.role === "assistant");
  const hasLockedIntro = messages.some((item) => item.role === "assistant" && item.content.includes(V2_LOCKED_INTRO));
  const intro = staticIntro({ booting, edition, hasAssistant, hasLockedIntro });

  const panel = (
    <aside
      className="fixed inset-0 z-[60] flex h-[100dvh] w-full max-w-none flex-col bg-paper md:inset-y-0 md:left-auto md:right-0 md:h-auto md:max-w-md md:border-l md:border-line md:shadow-xl"
      aria-label="Scout"
    >
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-line p-4">
        <div className="min-w-0">
          <h2 className="font-serif text-2xl">Talk to Scout</h2>
          <p className="text-sm text-muted">Scout drafts the sequence with you. A person checks it before it goes live.</p>
        </div>
        <div className="flex gap-2">
          {callEnabled ? (
            <Button type="button" variant="secondary" onClick={() => { setCallOpen((open) => !open); setCallNote(null); }}>Request a call</Button>
          ) : null}
          {historyFlag ? (
            <button type="button" className="text-sm text-muted underline disabled:opacity-50" disabled={busy || booting} onClick={() => setConfirmNew(true)}>Start a new sequence</button>
          ) : null}
          <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </div>
      {callEnabled && callOpen ? (
        <form onSubmit={requestCall} className="mx-4 mb-3 grid gap-2 rounded-xl border border-line bg-card p-3">
          <Field label="Contact number" error={callErrors.phone}>
            <input className="input" type="tel" autoComplete="tel" value={callPhone} onChange={(event) => setCallPhone(event.target.value)} />
          </Field>
          <Field label="Preferred time" error={callErrors.time}>
            <input className="input" value={callWhen} onChange={(event) => setCallWhen(event.target.value)} placeholder="Tomorrow afternoon" />
          </Field>
          {callNote ? <p className="text-sm text-muted">{callNote}</p> : null}
          <Button type="submit">Send request</Button>
        </form>
      ) : null}
      {historyFlag && confirmNew ? (
        <div className="mx-4 mb-3 grid gap-2 rounded-xl border border-line bg-card p-3">
          <p className="text-sm">Close this chat and start a new sequence?</p>
          <div className="flex gap-2">
            <Button type="button" onClick={() => void startFresh()}>Start new</Button>
            <Button type="button" variant="ghost" onClick={() => setConfirmNew(false)}>Cancel</Button>
          </div>
        </div>
      ) : null}
      <div ref={scroller} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3" aria-live="polite">
        {intro === "loading" ? <p className="text-sm text-muted">Loading your chat…</p> : null}
        {intro === "v1" ? <p className="rounded-xl bg-card p-3 text-sm">{SCOUT_INTRO}</p> : null}
        {intro === "v2" ? <p className="rounded-xl bg-card p-3 text-sm">{V2_LOCKED_INTRO}</p> : null}
        {banner ? <p className="text-sm text-muted">{banner}</p> : null}
        {hasMore ? (
          <button type="button" className="text-sm text-muted underline" onClick={() => void loadEarlier()} disabled={loadingEarlier}>
            {loadingEarlier ? "Loading earlier…" : "Load earlier"}
          </button>
        ) : null}
        {messages.map((item, index) => {
          const lastScout = item.role === "assistant" && !messages.slice(index + 1).some((later) => later.role === "assistant");
          return (
            <div key={`${item.role}-${index}`}>
              {item.role === "user" ? (
                <p className="ml-8 whitespace-pre-wrap rounded-xl bg-moss px-3 py-2 text-sm text-pine">{item.content}</p>
              ) : (
                <ScoutMarkdown text={item.content} />
              )}
              {lastScout && item.suggestions && item.suggestions.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Suggested answers">
                  {item.suggestions.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className="btn btn-secondary text-sm"
                      onClick={() => (option === SOMETHING_ELSE ? composer.current?.focus() : sendText(option))}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
        {steps.length ? (
          <ul className="grid gap-1 text-sm">
            {steps.map((step) => <li key={step}>{step}</li>)}
          </ul>
        ) : null}
        {homework && !building ? <p className="text-sm text-muted">{HOMEWORK_LINE}</p> : null}
        {building ? <ScoutBuild /> : null}
        {busy && !building && !homework && !booting ? <p className="text-sm text-muted">Scout is thinking…</p> : null}
        {manualOffer ? (
          <Button type="button" variant="secondary" onClick={onManual}>Prefer to fill in a form?</Button>
        ) : null}
      </div>
      <form onSubmit={send} className="grid shrink-0 gap-2 border-t border-line p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <label className="grid gap-1 text-sm">
          Message
          <textarea
            ref={composer}
            className="textarea min-h-16 md:min-h-20"
            value={draft}
            maxLength={historyFlag ? USER_MESSAGE_MAX : 4000}
            disabled={busy || booting}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" className="text-sm text-muted underline" onClick={onManual}>Prefer to fill in a form?</button>
          <div className="flex gap-2">
            {canDictate ? (
              <Button
                type="button"
                variant="secondary"
                className={cx("h-10 shrink-0 p-0", listening ? "w-14 bg-moss text-pine" : "w-10")}
                aria-pressed={listening}
                aria-label={listening ? "Stop speaking" : "Speak instead of typing"}
                title={listening ? "Stop speaking" : "Speak instead of typing"}
                onClick={dictate}
              >
                <MicButtonIcon listening={listening} />
              </Button>
            ) : null}
            <Button type="submit" className="min-w-16 shrink-0" disabled={booting || busy || !draft.trim()}>Send</Button>
          </div>
        </div>
      </form>
    </aside>
  );

  if (!mounted) return null;
  return createPortal(panel, document.body);
}
