"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ScoutBuild } from "@/components/sequences/scout-build";
import { ScoutMarkdown } from "@/components/sequences/scout-markdown";
import { Button, cx, Field, Notice } from "@/components/ui";
import { callRequestFieldIssue } from "@/lib/scout/call-request";
import {
  appendMessageArgs,
  closeSessionArgs,
  loadScoutHistory,
  interpretHistoryResult,
  legacyTranscriptNotice,
  mergeEarlierMessages,
  openSessionArgs,
  panelMessages,
  parseMessagePage,
  SCOUT_HISTORY_RPC,
  sessionIdFromOpen,
  offerFreshStart,
  UNFINISHED_CHAT_LINE,
  NEW_CHAT_LINE,
  USER_MESSAGE_MAX,
  assistantClientMsgId,
  v2IntroClientMsgId,
} from "@/lib/scout/history";
import { SENT_TO_TEAM } from "@/lib/scout/statement-retry";
import {
  clearPending,
  hiddenFetchIsPending,
  isFailedReply,
  readPending,
  stalledTurnAction,
  SCOUT_TRY_AGAIN,
  tryAgainCopy,
  turnAwaitingReply,
  writePending,
  type JobView,
  type PendingScoutTurn,
} from "@/lib/scout/recover";
import { SCOUT_INTRO, SOMETHING_ELSE, splitSuggestions, staticIntro } from "@/lib/scout/suggestions";
import { appendDraftFence, displayDraftStep, draftStepIsExclusion, latestStoredDraft, splitStoredDraft, type ScoutDraft, type ScoutDraftStep } from "@/lib/scout/v2/draft";
import { HOMEWORK_LINE, jobPollDecision, openingHold, scoutJobReply, shouldSetHomework, transcriptEdition, V2_LOCKED_INTRO, V2_OPENING_CHIPS, v2OpeningMessage } from "@/lib/scout/v2/playbook";

type ChatMessage = { role: "user" | "assistant"; content: string; suggestions?: string[]; id?: string };

function historyError(error: { code?: string | null; message?: string | null; hint?: string | null } | null, data: unknown) {
  return interpretHistoryResult({ error, data });
}

function ScoutThinking() {
  return (
    <div className="mr-8 inline-flex w-fit rounded-xl bg-card px-3 py-3" role="status" aria-live="polite" aria-label="Scout is thinking">
      <span className="scout-thinking" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
    </div>
  );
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

export function ScoutDraftPanel({ draft }: { draft: ScoutDraft }) {
  return (
    <>
      {draft.audience ? <p className="text-sm break-words text-muted">{draft.audience}</p> : null}
      <DraftSteps steps={draft.steps} />
      <DraftChoices choices={draft.choices} />
    </>
  );
}

/** Reply, the plain submit line, and the draft. Issue text is not a prop. */
export function ClientChatSurface({
  reply,
  blocking,
  draft,
}: {
  reply: string;
  blocking?: string | null;
  draft?: ScoutDraft | null;
}) {
  return (
    <div>
      {blocking ? <Notice tone="danger">{blocking}</Notice> : null}
      {reply ? <ScoutMarkdown text={reply} /> : null}
      {draft ? (
        <section aria-label="Lead pipeline draft">
          <h3>{draft.name || "Draft lead pipeline"}</h3>
          <ScoutDraftPanel draft={draft} />
        </section>
      ) : null}
    </div>
  );
}

function DraftChoices({ choices }: { choices?: string[] }) {
  if (!choices?.length) return null;
  return (
    <ul className="mt-3 grid gap-1 text-sm" aria-label="Choices">
      {choices.map((line) => <li key={line} className="break-words">{line}</li>)}
    </ul>
  );
}

function DraftSteps({ steps }: { steps: Array<string | ScoutDraftStep> }) {
  const rows = steps.map((step, index) => ({ index, text: displayDraftStep(step), exclusion: draftStepIsExclusion(step) }));
  const targets = rows.filter((step) => step.text && !step.exclusion);
  const exclusions = rows.filter((step) => step.text && step.exclusion);
  return (
    <>
      {targets.length ? (
        <ol className="mt-2 grid gap-1 text-sm">
          {targets.map((step) => <li key={`${step.index}-${step.text}`} className="break-words">{step.text}</li>)}
        </ol>
      ) : null}
      {exclusions.length ? (
        <ul className="mt-3 grid gap-1 border-t border-line pt-2 text-sm text-muted" aria-label="Exclusions">
          {exclusions.map((step) => <li key={`${step.index}-${step.text}`} className="break-words">{step.text}</li>)}
        </ul>
      ) : null}
    </>
  );
}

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
      const content = typeof row?.content === "string" ? row.content : "";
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
  resumeSessionId,
  continuation,
  editDraft,
  startNew,
}: {
  supabase: SupabaseClient;
  userId: string;
  clientId: string;
  actAsSession: string | null;
  phone?: string | null;
  onClose: () => void;
  onManual: () => void;
  onSaved: () => void;
  /** An existing chat from Continue improving. Skips opening a new one. */
  resumeSessionId?: string;
  /** Shown once when that chat has no messages yet. Null when the chat is being resumed. */
  continuation?: { line: string; chips: string[] } | null;
  /** Opened from "Start a new lead pipeline": an unfinished chat is offered as start new or carry on. */
  startNew?: boolean;
  /** Draft version from start_sequence_edit, so a save can name the version it expects. */
  editDraft?: { sequenceId: string; version: number | null; versionId: string | null; decisionNote: string | null } | null;
}) {
  const contextVisit = useRef("");
  if (!contextVisit.current) contextVisit.current = crypto.randomUUID();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [building, setBuilding] = useState(false);
  const [homework, setHomework] = useState(false);
  const [edition, setEdition] = useState<"v1" | "v2" | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [tryAgain, setTryAgain] = useState(false);
  const [failLine, setFailLine] = useState(SCOUT_TRY_AGAIN);
  const [steps, setSteps] = useState<string[]>([]);
  const [liveDraft, setLiveDraft] = useState<ScoutDraft | null>(null);
  const [draftOpen, setDraftOpen] = useState(false);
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
  const [unfinished, setUnfinished] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [engineBlock, setEngineBlock] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const [mounted, setMounted] = useState(false);
  const started = useRef(false);
  const offeredFresh = useRef(false);
  const historyMode = useRef(false);
  const historySession = useRef<string | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const composer = useRef<HTMLTextAreaElement | null>(null);
  const speech = useRef<SpeechRec | null>(null);
  const leftPage = useRef(false);
  const inFlight = useRef(false);
  const recoverLock = useRef(false);
  const flightGen = useRef(0);
  const waitingSince = useRef<number | null>(null);
  const switching = useRef(false);
  const messagesRef = useRef(messages);
  const bootingRef = useRef(true);
  messagesRef.current = messages;
  bootingRef.current = booting;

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

  function applyReply(history: ChatMessage[], body: { reply?: string; suggestions?: string[]; manual?: boolean; handoff?: boolean; sequences?: SavedSequence[]; draft?: ScoutDraft | null; blocking?: string }) {
    setEngineBlock(body.blocking?.trim() ? body.blocking : null);
    const split = splitSuggestions(body.reply || "");
    const prior = history.map((item) => ({ ...item, suggestions: undefined }));
    const draft = body.draft ?? latestStoredDraft([{ content: split.reply }]);
    remember([...prior, {
      role: "assistant",
      content: appendDraftFence(split.reply, draft),
      suggestions: body.suggestions?.length ? body.suggestions : split.suggestions,
    }]);
    if (draft) setLiveDraft(draft);
    setWaiting(false);
    setTryAgain(false);
    const labels = (body.sequences ?? []).flatMap((item) => item.steps.filter((step) => step.trim()));
    if (labels.length) setSteps(labels);
    if (body.handoff) onSaved();
  }

  function turnSessionId(): string {
    if (historyMode.current && historySession.current) return historySession.current;
    return userId && clientId ? scoutSessionId(userId, clientId) : "";
  }

  function rememberTurn(turn: PendingScoutTurn) {
    writePending(sessionStorage, turnSessionId(), turn);
  }

  function forgetTurn() {
    clearPending(sessionStorage, turnSessionId());
  }

  function pageLeft(error?: unknown): boolean {
    const name = error instanceof DOMException ? error.name : error instanceof Error ? error.name : "";
    if (name === "TimeoutError") return false;
    return hiddenFetchIsPending({ hidden: document.hidden, leftPage: leftPage.current, errorName: name });
  }

  async function jobForMessage(clientMsgId: string, token: string): Promise<string | null> {
    try {
      const response = await fetch(`/api/scout/msg/${clientMsgId}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!response.ok) return null;
      const body = await response.json() as { jobId?: string };
      return typeof body.jobId === "string" && body.jobId ? body.jobId : null;
    } catch {
      return null;
    }
  }

  async function readHistory(sessionId: string, before?: string | null) {
    const { data } = await supabase.auth.getSession();
    return loadScoutHistory({
      token: data.session?.access_token ?? null,
      sessionId,
      actAs: actAsSession,
      limit: 50,
      before: before ?? null,
    });
  }

  async function reconcileHistory(): Promise<boolean> {
    if (!historyMode.current || !historySession.current) return false;
    const loaded = await readHistory(historySession.current);
    const pageResult = historyError(loaded.error, loaded.data);
    if (!pageResult.ok) return false;
    const transcript = panelMessages(parseMessagePage(pageResult.data));
    if (turnAwaitingReply(transcript)) return false;
    flightGen.current += 1;
    inFlight.current = false;
    messagesRef.current = transcript;
    setMessages(transcript);
    setHasMore(parseMessagePage(pageResult.data).hasMore);
    setWaiting(false);
    setTryAgain(false);
    setBusy(false);
    setHomework(false);
    setBuilding(false);
    forgetTurn();
    return true;
  }

  async function pollJob(jobId: string, history: ChatMessage[], token: string, ticket: number): Promise<"reply" | "paused" | "failed" | "superseded"> {
    const stale = () => flightGen.current !== ticket;
    const sessionHeader: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    for (let attempt = 0; attempt < 120; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (stale()) return "superseded";
      if (await reconcileHistory()) return "superseded";
      if (pageLeft()) return "paused";
      let jobResponse: Response;
      try {
        jobResponse = await fetch(`/api/scout/jobs/${jobId}`, { headers: sessionHeader });
      } catch (error) {
        if (stale()) return "superseded";
        if (pageLeft(error)) return "paused";
        return "failed";
      }
      if (stale()) return "superseded";
      if (jobResponse.status === 401 || jobResponse.status === 404) return "failed";
      const job = await jobResponse.json() as { status?: string; phase?: string; reply?: string; suggestions?: string[]; error?: string; manual?: boolean; handoff?: boolean; playbook?: "v1" | "v2"; sequences?: SavedSequence[]; draft?: ScoutDraft | null; blocking?: string };
      if (stale()) return "superseded";
      const reply = scoutJobReply(job.reply);
      if (job.draft) setLiveDraft(job.draft);
      setHomework(shouldSetHomework(stale(), job));
      const decision = jobPollDecision(job);
      if (job.playbook === "v1" || job.playbook === "v2") {
        setEdition(job.playbook);
        const id = turnSessionId();
        if (id) sessionStorage.setItem(`sd-scout-playbook:${id}`, job.playbook);
      }
      if (decision === "wait" && job.phase === "homework" && !reply) {
        setBuilding(false);
        continue;
      }
      if (decision === "wait" && job.phase === "building") {
        setBuilding(true);
        continue;
      }
      if (reply && decision === "wait") {
        setHomework(false);
        setBuilding(false);
        const split = splitSuggestions(reply);
        setMessages([...history, { role: "assistant", content: split.reply }]);
      }
      if (decision !== "wait") {
        if (stale()) return "superseded";
        setWaiting(false);
        setBusy(false);
        setHomework(false);
        setBuilding(false);
        inFlight.current = false;
        if (await reconcileHistory()) return "superseded";
        const blocking = typeof job.blocking === "string" && job.blocking.trim() ? job.blocking : undefined;
        if (decision === "failed") {
          setFailLine(tryAgainCopy(reply || (typeof job.error === "string" ? job.error : "")));
          return "failed";
        }
        applyReply(history, {
          reply: reply && !isFailedReply(reply) ? reply : "",
          suggestions: job.suggestions,
          handoff: job.handoff,
          sequences: job.sequences,
          draft: job.draft,
          blocking,
        });
        forgetTurn();
        return "reply";
      }
    }
    if (await reconcileHistory()) return "superseded";
    return "failed";
  }

  async function ask(history: ChatMessage[]): Promise<"reply" | "paused" | "failed" | "superseded"> {
    const ticket = flightGen.current;
    const mine = () => flightGen.current === ticket;
    setBusy(true);
    setBuilding(false);
    setHomework(false);
    setWaiting(true);
    setFailLine(SCOUT_TRY_AGAIN);
    setEngineBlock(null);
    inFlight.current = true;
    let paused = false;
    try {
      const { data } = await supabase.auth.getSession();
      if (!mine()) return "superseded";
      const token = data.session?.access_token;
      const pendingTurn = readPending(sessionStorage, turnSessionId());
      const clientMsgId = pendingTurn?.clientMsgId || "";
      let response: Response;
      try {
        response = await fetch("/api/scout", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          signal: AbortSignal.timeout(20_000),
          body: JSON.stringify({
            messages: historyMode.current ? [] : history,
            clientId,
            actAsSession,
            sessionId: turnSessionId(),
            playbook: edition,
            ...(clientMsgId ? { clientMsgId } : {}),
            ...(contextVisit.current ? { contextVisit: contextVisit.current } : {}),
            ...(editDraft?.sequenceId ? { editSequenceId: editDraft.sequenceId } : {}),
            ...(editDraft?.version != null ? { editVersion: editDraft.version } : {}),
            ...(editDraft?.versionId ? { editVersionId: editDraft.versionId } : {}),
            ...(editDraft?.decisionNote ? { decisionNote: editDraft.decisionNote } : {}),
            ...(continuation?.line ? { continuationLine: continuation.line } : {}),
          }),
        });
      } catch (error) {
        if (!mine()) return "superseded";
        if (pageLeft(error)) {
          paused = true;
          return "paused";
        }
        const found = clientMsgId ? await jobForMessage(clientMsgId, token || "") : null;
        if (found) {
          if (pendingTurn) rememberTurn({ ...pendingTurn, jobId: found });
          return pollJob(found, history, token || "", ticket);
        }
        return "failed";
      }
      if (!mine()) return "superseded";
      const started = await response.json().catch(() => ({})) as { jobId?: string; error?: string };
      if (process.env.NODE_ENV === "development") console.debug("POST /api/scout", response.status, started.jobId ?? null);
      if (response.status === 401 || response.status === 429 || response.status === 503 || !response.ok) {
        if (pageLeft()) {
          paused = true;
          return "paused";
        }
        setFailLine(tryAgainCopy(started.error, response.status));
        if (started.error && !isFailedReply(started.error)) setBanner(started.error);
        return "failed";
      }
      if (!mine()) return "superseded";
      if (!started.jobId) return "failed";
      const existing = readPending(sessionStorage, turnSessionId());
      if (existing) rememberTurn({ ...existing, jobId: started.jobId });
      const polled = await pollJob(started.jobId, history, token || "", ticket);
      if (polled === "paused") paused = true;
      return polled;
    } catch (error) {
      if (!mine()) return "superseded";
      if (pageLeft(error)) {
        paused = true;
        return "paused";
      }
      return "failed";
    } finally {
      if (mine()) {
        inFlight.current = false;
        setBusy(false);
        setWaiting(false);
        setHomework(false);
        setBuilding(false);
      } else {
        setHomework(false);
      }
    }
  }

  async function releaseFinishedTurn(chat: Array<{ role: string; content: string }>) {
    if (!turnAwaitingReply(chat)) {
      setWaiting(false);
      setTryAgain(false);
      return;
    }
    const pending = readPending(sessionStorage, turnSessionId());
    let job: JobView | null = null;
    if (pending?.jobId) {
      try {
        job = await jobView(pending.jobId);
      } catch {
        job = "failed";
      }
    }
    if (job === "running") {
      setWaiting(true);
      return;
    }
    inFlight.current = false;
    setWaiting(false);
    setHomework(false);
    setBuilding(false);
    setTryAgain(true);
  }

  async function resumeChat() {
    historyMode.current = true;
    setBusy(true);
    try {
    const flagBody = await fetch("/api/scout").then((response) => response.json()).catch(() => ({})) as { playbook?: string };
    const flag = flagBody.playbook === "v2" ? "v2" : "v1";
    let id = resumeSessionId || "";
    let reused: unknown = false;
    if (!id) {
      const opened = await supabase.schema("sales").rpc(SCOUT_HISTORY_RPC.open, openSessionArgs(clientId, actAsSession, flag));
      const openResult = historyError(opened.error, opened.data);
      if (!openResult.ok) {
        setBanner(openResult.message);
        if (openResult.closed) setConfirmNew(true);
        setBusy(false);
        setBooting(false);
        return;
      }
      id = sessionIdFromOpen(openResult.data) || "";
      reused = openResult.data.reused;
      if (!id) {
        setBanner("Scout could not open this chat.");
        setBusy(false);
        setBooting(false);
        return;
      }
    }
    historySession.current = id;
    const loaded = await readHistory(id);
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
    const editionNow = transcriptEdition(chat) ?? (resumeSessionId ? "v2" : flag);
    setEdition(editionNow);
    if (resumeSessionId) {
      // A continuation chat never shows the new-client opening.
    } else if (editionNow === "v2" && !chat.some((item) => item.role === "assistant" && item.content.includes(V2_LOCKED_INTRO))) {
      const opening = v2OpeningMessage();
      await supabase.schema("sales").rpc(SCOUT_HISTORY_RPC.append, appendMessageArgs({
        sessionId: id,
        role: "assistant",
        content: opening,
        suggestions: [...V2_OPENING_CHIPS],
        clientMsgId: v2IntroClientMsgId(id),
        actAs: actAsSession,
      }));
      chat = [{ role: "assistant", content: opening, suggestions: [...V2_OPENING_CHIPS], id: "v2-intro" }, ...chat];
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
      return;
    }
    setMessages(chat);
    messagesRef.current = chat;
    if (offerFreshStart({ startNew: startNew && !offeredFresh.current, reused, messages: chat })) {
      offeredFresh.current = true;
      setUnfinished(true);
      setConfirmNew(true);
    }
    await releaseFinishedTurn(chat);
    } catch {
      setBanner("Scout could not open this chat.");
      setTryAgain(true);
    } finally {
      setBusy(false);
      setBooting(false);
    }
  }

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "hidden") {
        leftPage.current = true;
        return;
      }
      void recover(true);
    };
    const onQuiet = () => { void recover(false); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);
    window.addEventListener("online", onVisible);
    window.addEventListener("focus", onQuiet);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
      window.removeEventListener("online", onVisible);
      window.removeEventListener("focus", onQuiet);
    };
    // recover reads the latest transcript through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (booting) return;
    void recover();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booting]);

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => { void recover(false); }, 4000);
    return () => window.clearInterval(timer);
    // The latest history check is the function declared for this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  async function loadEarlier() {
    const id = historySession.current;
    if (!historyMode.current || !id || !nextBefore || loadingEarlier) return;
    setLoadingEarlier(true);
    const loaded = await readHistory(id, nextBefore);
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
    setUnfinished(false);
    if (!id) return;
    switching.current = true;
    flightGen.current += 1;
    inFlight.current = false;
    const pending = readPending(sessionStorage, id);
    if (pending?.jobId) {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      await fetch(`/api/scout/jobs/${pending.jobId}`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }).catch(() => undefined);
    }
    clearPending(sessionStorage, id);
    sessionStorage.removeItem(`sd-scout-playbook:${id}`);
    historySession.current = null;
    setBusy(true);
    setEdition(null);
    setMessages([]);
    setSteps([]);
    setLiveDraft(null);
    setTryAgain(false);
    waitingSince.current = null;
    setWaiting(false);
    setBanner(null);
    const closed = await supabase.schema("sales").rpc(SCOUT_HISTORY_RPC.close, closeSessionArgs(id, actAsSession));
    const result = historyError(closed.error, closed.data);
    if (!result.ok && !result.closed) {
      historySession.current = id;
      switching.current = false;
      setBanner(result.message);
      setBusy(false);
      return;
    }
    try {
      await resumeChat();
    } finally {
      switching.current = false;
    }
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
    const stored = latestStoredDraft(messages);
    if (stored) setLiveDraft(stored);
  }, [messages]);

  useEffect(() => {
    if (window.matchMedia("(min-width: 768px)").matches) setDraftOpen(true);
  }, []);

  useEffect(() => {
    if (resumeSessionId || historyFlag !== false || edition !== "v2") return;
    if (messages.some((item) => item.role === "assistant" && item.content.includes(V2_LOCKED_INTRO))) return;
    const next = [{ role: "assistant" as const, content: v2OpeningMessage(), suggestions: [...V2_OPENING_CHIPS] }, ...messages];
    setMessages(next);
    if (userId && clientId) localStorage.setItem(storageKey(userId, clientId), JSON.stringify(next));
  }, [historyFlag, edition, messages, userId, clientId, resumeSessionId]);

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

  async function sendText(text: string, clientMsgId?: string, force = false) {
    const cleaned = text.trim();
    if (!cleaned || (!force && (busy || booting || inFlight.current || switching.current))) return;
    if (historyMode.current && !historySession.current) return;
    inFlight.current = true;
    let handedOff = false;
    try {
    const turnId = clientMsgId || crypto.randomUUID();
    const prior = readPending(sessionStorage, turnSessionId());
    const sameTurn = prior?.clientMsgId === turnId;
    rememberTurn({
      clientMsgId: turnId,
      content: cleaned.slice(0, historyMode.current ? USER_MESSAGE_MAX : 4000),
      retried: sameTurn ? prior?.retried : false,
    });
    const hold = openingHold(cleaned);
    setTryAgain(false);
    if (!hold) setWaiting(true);
    let next = messagesRef.current.filter((item) => !(item.role === "assistant" && isFailedReply(item.content)));
    const alreadyThere = turnAwaitingReply(next) && [...next].reverse().find((item) => item.role === "user")?.content === cleaned;
    if (historyMode.current) {
      const id = historySession.current;
      if (!id) return;
      const content = cleaned.slice(0, USER_MESSAGE_MAX);
      if (!alreadyThere) {
        const appended = await supabase.schema("sales").rpc(SCOUT_HISTORY_RPC.append, appendMessageArgs({
          sessionId: id,
          role: "user",
          content,
          clientMsgId: turnId,
          actAs: actAsSession,
        }));
        const result = historyError(appended.error, appended.data);
        if (!result.ok && result.code !== "23505") {
          if (switching.current) return;
          if (result.message === SENT_TO_TEAM) {
            const chat = [
              ...next.map((item) => ({ ...item, suggestions: undefined })),
              { role: "user" as const, content },
              { role: "assistant" as const, content: SENT_TO_TEAM },
            ];
            setDraft("");
            remember(chat);
            forgetTurn();
            setWaiting(false);
            setBanner(null);
            return;
          }
          setBanner(result.message);
          if (result.closed) setConfirmNew(true);
          setWaiting(false);
          setTryAgain(true);
          return;
        }
        next = [...next.map((item) => ({ ...item, suggestions: undefined })), { role: "user" as const, content }];
      }
    } else if (!alreadyThere) {
      next = [...next.map((item) => ({ ...item, suggestions: undefined })), { role: "user" as const, content: cleaned.slice(0, 4000) }];
    }
    if (switching.current) return;
    if (hold) {
      const replyId = assistantClientMsgId(`opening:${turnId}`);
      if (historyMode.current && historySession.current) {
        const stored = await supabase.schema("sales").rpc(SCOUT_HISTORY_RPC.append, appendMessageArgs({
          sessionId: historySession.current,
          role: "assistant",
          content: hold.reply,
          suggestions: hold.suggestions,
          clientMsgId: replyId,
          actAs: actAsSession,
        }));
        const storedResult = historyError(stored.error, stored.data);
        if (!storedResult.ok && storedResult.code !== "23505") {
          setBanner(storedResult.message);
          setWaiting(false);
          setTryAgain(true);
          return;
        }
      }
      const already = next.some((item) => item.role === "assistant" && item.content === hold.reply);
      const chat = already
        ? next
        : [...next.map((item) => ({ ...item, suggestions: undefined })), { role: "assistant" as const, content: hold.reply, suggestions: hold.suggestions }];
      setDraft("");
      remember(chat);
      forgetTurn();
      setWaiting(false);
      return;
    }
    setDraft("");
    remember(next);
    handedOff = true;
    const outcome = await ask(next);
    if (outcome === "superseded") return;
    if (outcome === "paused") {
      setWaiting(true);
      return;
    }
    if (outcome === "failed") {
      setWaiting(false);
      setTryAgain(true);
    }
    } finally {
      if (!handedOff) inFlight.current = false;
    }
  }

  async function jobView(jobId: string): Promise<JobView> {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    const response = await fetch(`/api/scout/jobs/${jobId}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (response.status === 404) return "missing";
    if (!response.ok) return "failed";
    const job = await response.json() as { status?: string; reply?: string; error?: string };
    setFailLine(tryAgainCopy(typeof job.reply === "string" ? job.reply : job.error));
    if (job.status === "running") return "running";
    if (job.status === "done") return "done";
    if (job.status === "error") return "error";
    return "failed";
  }

  async function recover(returned = true) {
    if (bootingRef.current || recoverLock.current || switching.current) return;
    if (document.visibilityState === "hidden") return;
    recoverLock.current = true;
    leftPage.current = false;
    try {
      if (await reconcileHistory()) return;
      if (!turnAwaitingReply(messagesRef.current)) {
        forgetTurn();
        waitingSince.current = null;
        setWaiting(false);
        setBusy(false);
        setTryAgain(false);
        return;
      }
      if (waitingSince.current == null) waitingSince.current = Date.now();
      setTryAgain(false);
      const transcript = messagesRef.current.filter((item) => !(item.role === "assistant" && isFailedReply(item.content)));
      const pending = readPending(sessionStorage, turnSessionId());
      let job: JobView | null = null;
      if (pending?.jobId) {
        try {
          job = await jobView(pending.jobId);
        } catch {
          job = "failed";
        }
      }
      if (await reconcileHistory()) return;
      const step = stalledTurnAction({
        awaiting: true,
        job,
        retried: pending?.retried === true,
        waitedMs: Date.now() - (waitingSince.current ?? Date.now()),
        returned,
      });
      if (job === "error" || job === "failed" || job === "missing") {
        inFlight.current = false;
        waitingSince.current = null;
        setWaiting(false);
        setBusy(false);
        setHomework(false);
        setBuilding(false);
        setTryAgain(true);
        return;
      }
      const finished = job === "done";
      if (step === "poll") setWaiting(true);
      if (step === "poll" && pending?.jobId && (!inFlight.current || finished)) {
        inFlight.current = false;
        const { data } = await supabase.auth.getSession();
        const outcome = await pollJob(pending.jobId, transcript, data.session?.access_token || "", flightGen.current);
        if (outcome === "paused") setWaiting(true);
        else {
          waitingSince.current = null;
          setWaiting(false);
          setBusy(false);
          setHomework(false);
          setBuilding(false);
          if (outcome === "failed") setTryAgain(true);
        }
        return;
      }
      if (step === "done" || step === "poll") return;
      flightGen.current += 1;
      inFlight.current = false;
      if (step === "try-again") {
        waitingSince.current = null;
        setWaiting(false);
        setBusy(false);
        setTryAgain(true);
        return;
      }
      const content = pending?.content || [...transcript].reverse().find((item) => item.role === "user")?.content || "";
      if (!content) {
        waitingSince.current = null;
        setWaiting(false);
        setTryAgain(true);
        return;
      }
      const clientMsgId = pending?.clientMsgId || crypto.randomUUID();
      const { data } = await supabase.auth.getSession();
      const found = pending?.clientMsgId ? await jobForMessage(pending.clientMsgId, data.session?.access_token || "") : null;
      if (found) {
        rememberTurn({ clientMsgId, content, jobId: found, retried: true });
        flightGen.current += 1;
        inFlight.current = false;
        waitingSince.current = Date.now();
        const outcome = await pollJob(found, transcript, data.session?.access_token || "", flightGen.current);
        if (outcome === "failed") setTryAgain(true);
        return;
      }
      flightGen.current += 1;
      inFlight.current = false;
      waitingSince.current = Date.now();
      rememberTurn({ clientMsgId, content, retried: true });
      await sendText(content, clientMsgId, true);
    } catch (error) {
      if (pageLeft(error)) {
        setWaiting(true);
        return;
      }
      waitingSince.current = null;
      setWaiting(false);
      setTryAgain(true);
    } finally {
      recoverLock.current = false;
    }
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
      className={`fixed inset-0 z-[60] flex h-[100dvh] w-full max-w-none flex-col bg-paper md:inset-y-0 md:left-auto md:right-0 md:h-auto md:border-l md:border-line md:shadow-xl ${liveDraft ? "md:max-w-3xl" : "md:max-w-md"}`}
      aria-label="Scout"
    >
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-line p-4">
        <div className="min-w-0">
          <h2 className="font-serif text-2xl">Talk to Scout</h2>
          <p className="text-sm text-muted">Scout drafts the lead pipeline with you. A person checks it before it goes live.</p>
        </div>
        <div className="flex gap-2">
          {callEnabled ? (
            <Button type="button" variant="secondary" onClick={() => { setCallOpen((open) => !open); setCallNote(null); }}>Request a call</Button>
          ) : null}
          {historyFlag ? (
            <button type="button" className="text-sm text-muted underline disabled:opacity-50" disabled={booting} onClick={() => { setUnfinished(false); setConfirmNew(true); }}>Start a new lead pipeline</button>
          ) : null}
          {liveDraft && !draftOpen ? (
            <button type="button" className="hidden text-sm text-muted underline md:inline" onClick={() => setDraftOpen(true)}>Show lead pipeline</button>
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
          <p className="text-sm">{unfinished ? UNFINISHED_CHAT_LINE : NEW_CHAT_LINE}</p>
          <div className="flex gap-2">
            <Button type="button" onClick={() => void startFresh()}>Start new</Button>
            <Button type="button" variant="ghost" onClick={() => { setConfirmNew(false); setUnfinished(false); }}>{unfinished ? "Carry on with this one" : "Cancel"}</Button>
          </div>
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
      <div ref={scroller} className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3" aria-live="polite">
        {intro === "loading" ? <p className="text-sm text-muted">Loading your chat…</p> : null}
        {intro === "v1" ? <p className="rounded-xl bg-card p-3 text-sm">{SCOUT_INTRO}</p> : null}
        {continuation && messages.length === 0 ? (
          <div>
            <p className="whitespace-pre-wrap text-sm">{continuation.line}</p>
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Suggested answers">
              {continuation.chips.map((option) => (
                <button key={option} type="button" className="btn btn-secondary text-sm" onClick={() => void sendText(option)}>
                  {option}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {banner ? <p className="text-sm text-muted">{banner}</p> : null}
        {engineBlock ? <ClientChatSurface reply="" blocking={engineBlock} /> : null}
        {hasMore ? (
          <button type="button" className="text-sm text-muted underline" onClick={() => void loadEarlier()} disabled={loadingEarlier}>
            {loadingEarlier ? "Loading earlier…" : "Load earlier"}
          </button>
        ) : null}
        {messages.filter((item) => !(item.role === "assistant" && isFailedReply(item.content))).map((item, index) => {
          const lastScout = item.role === "assistant" && !messages.slice(index + 1).some((later) => later.role === "assistant");
          return (
            <div key={`${item.role}-${index}`}>
              {item.role === "user" ? (
                <p className="ml-8 whitespace-pre-wrap rounded-xl bg-moss px-3 py-2 text-sm text-pine">{item.content}</p>
              ) : splitStoredDraft(item.content).reply ? (
                <ScoutMarkdown text={splitStoredDraft(item.content).reply} />
              ) : null}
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
        {waiting && !tryAgain && !building && !homework ? <ScoutThinking /> : null}
        {tryAgain ? (
          <div className="grid justify-items-start gap-2">
            <p className="text-sm text-muted">{failLine}</p>
            <Button
              type="button"
              onClick={() => {
                const pending = readPending(sessionStorage, turnSessionId());
                const content = pending?.content || [...messages].reverse().find((item) => item.role === "user")?.content || "";
                if (pending?.jobId) {
                  void (async () => {
                    const { data } = await supabase.auth.getSession();
                    const token = data.session?.access_token || "";
                    const view = await jobView(pending.jobId || "").catch(() => "missing" as const);
                    if (view === "running" || view === "done") {
                      setTryAgain(false);
                      setWaiting(true);
                      const history = messagesRef.current.filter((item) => !(item.role === "assistant" && isFailedReply(item.content)));
                      const outcome = await pollJob(pending.jobId || "", history, token, flightGen.current);
                      if (outcome === "failed") setTryAgain(true);
                      return;
                    }
                    rememberTurn({ clientMsgId: pending.clientMsgId, content: pending.content, ...(pending.retried ? { retried: true } : {}) });
                    if (content) void sendText(content, pending.clientMsgId);
                  })();
                  return;
                }
                if (content) void sendText(content, pending?.clientMsgId);
              }}
            >
              Try again
            </Button>
          </div>
        ) : null}
      </div>
      <span className="hidden" data-scout-messages-end="" />
      {liveDraft && draftOpen ? (
        <section className="hidden w-64 shrink-0 flex-col border-l border-line md:flex" aria-label="Lead pipeline draft">
          <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
            <h3 className="min-w-0 truncate text-sm font-semibold">{liveDraft.name || "Draft lead pipeline"}</h3>
            <button type="button" className="shrink-0 text-sm text-muted underline" onClick={() => setDraftOpen(false)}>Hide</button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
            <ScoutDraftPanel draft={liveDraft} />
          </div>
        </section>
      ) : null}
      </div>
      {liveDraft ? (
        <section className="shrink-0 border-t border-line md:hidden" aria-label="Lead pipeline draft">
          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 px-4 py-2 text-left"
            aria-expanded={draftOpen}
            onClick={() => setDraftOpen((open) => !open)}
          >
            <span className="min-w-0 truncate text-sm font-semibold">{liveDraft.name || "Draft lead pipeline"}</span>
            <span className="shrink-0 text-sm text-muted">{liveDraft.steps.length} {liveDraft.steps.length === 1 ? "step" : "steps"}</span>
          </button>
          {draftOpen ? (
            <div className="max-h-36 overflow-y-auto px-4 pb-3">
              <ScoutDraftPanel draft={liveDraft} />
            </div>
          ) : null}
        </section>
      ) : null}
      <form onSubmit={send} className="grid shrink-0 gap-2 border-t border-line p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <label className="grid gap-1 text-sm">
          Message
          <textarea
            ref={composer}
            className="textarea min-h-16 md:min-h-20"
            value={draft}
            maxLength={historyFlag ? USER_MESSAGE_MAX : 4000}
            disabled={busy || booting || waiting}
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
            <Button type="submit" className="min-w-16 shrink-0" disabled={booting || busy || waiting || !draft.trim()}>Send</Button>
          </div>
        </div>
      </form>
    </aside>
  );

  if (!mounted) return null;
  return createPortal(panel, document.body);
}
