import { getStore } from "@netlify/blobs";
import { reportPortalError, turnCrashedReport } from "@/lib/errors/report";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseWithSignal } from "@/lib/scout/abort";
import { ScoutCallTimeout, SCOUT_TIMEOUT_LINE } from "@/lib/scout/statement-retry";
import { turnClock, TURN_BUDGET_MS, TURN_WATCHDOG_MS } from "@/lib/scout/deadline";
import { hashJobId } from "@/lib/scout/log-id";
import { saveMemoryFrom, websiteMemoryFrom, type ScoutStore } from "@/lib/scout/idempotency";
import { TIME_CAP_REPLY } from "@/lib/scout/llm";
import { stripForClient } from "@/lib/scout/vendor-redact";
import { splitSuggestions } from "@/lib/scout/suggestions";
import { assistantClientMsgId, getMessagesArgs, parseMessagePage, recordAssistantTurn, SCOUT_HISTORY_RPC, scoutHistoryEnabled } from "@/lib/scout/history";
import { settleAssistantReply } from "@/lib/scout/settle-reply";
import { EMPTY_REPLY, isFailedReply, shouldPersistAssistantReply } from "@/lib/scout/recover";
import { finishScoutTurn, openScoutTurn, savedReviewConfirmation, type ScoutTurnResult } from "@/lib/scout/turn";
import { appendDraftFence } from "@/lib/scout/v2/draft";
import { homeworkMemoryFrom } from "@/lib/scout/v2/homework";
import { editOpsMemoryFrom } from "@/lib/scout/v2/edit-ops";
import { pipelineContextMemoryFrom } from "@/lib/scout/v2/pipeline-context";
import { publicEnv } from "@/lib/supabase/env";

/** The assistant text we store. Issue lines are not part of it. */
export function storedAssistantContent(reply: string, draft: Parameters<typeof appendDraftFence>[1]): string {
  return appendDraftFence(reply, draft ?? null);
}

export const BUILDING_DRAFT = "Building your draft lead pipeline…";
export { TURN_BUDGET_MS, TURN_WATCHDOG_MS };
export const STALE_JOB_MS = 120_000;
/** A session job older than this is not treated as still running. */
export const CLAIM_STALE_MS = 130_000;
/** A repeated send can reuse a message id only for this long. */
export const MESSAGE_JOB_MS = 15 * 60 * 1000;
const IO_TIMEOUT_MS = 8_000;
/** Above the blob client's 5s retry sleep, and inside the 60s route limit. */
const BLOB_TIMEOUT_MS = 20_000;
const CLAIM_TIMEOUT_MS = 2_000;
const MESSAGE_WRITE_MS = 3_000;

/** The id the client should poll. A reused job wins over the id this request generated. */
export function clientJobId(outcome: { jobId?: string }, requestedId: string): string {
  return outcome.jobId || requestedId;
}

/** A short, safe label for a thrown error: its name only. */
export function errorCode(err: unknown): string {
  const name = err instanceof Error ? err.name.replace(/[^A-Za-z0-9]/g, "").slice(0, 30) : "";
  return name || "Error";
}

export type StartStage = "claim_get" | "claim_set" | "job_set" | "start" | "msg_set";

export function logStartFailure(stage: StartStage, err: unknown): void {
  const name = err instanceof Error ? err.name : "Error";
  const message = (err instanceof Error ? err.message : "").replace(/\s+/g, " ").slice(0, 60);
  console.error(`scout start failed ${stage} ${name} ${message}`.trim());
}

export function withIoTimeout<T>(work: Promise<T>, ms = IO_TIMEOUT_MS, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("timed out"));
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }
    work.then((value) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(value);
    }, (err) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(err);
    });
  });
}

function storeWithTimeout(store: ScoutStore, signal?: AbortSignal): ScoutStore {
  const bounded = () => {
    const limit = AbortSignal.timeout(BLOB_TIMEOUT_MS);
    return signal ? AbortSignal.any([signal, limit]) : limit;
  };
  return {
    async get(key) {
      return withIoTimeout(Promise.resolve().then(() => store.get(key)), BLOB_TIMEOUT_MS, bounded());
    },
    async set(key, value) {
      await withIoTimeout(Promise.resolve().then(() => store.set(key, value)), BLOB_TIMEOUT_MS, bounded());
    },
  };
}
export const STALE_JOB_ERROR = EMPTY_REPLY;

export type ScoutJob = {
  userId: string;
  status: "running" | "done" | "error";
  phase: "thinking" | "building" | "homework" | "done";
  playbook?: "v1" | "v2";
  reply: string;
  /** When the job record was first written. The deadline is measured from here. */
  createdAt?: number;
  updatedAt?: number;
  error?: string;
  manual?: boolean;
  handoff?: boolean;
  sequences?: Array<{ ref: string; label: string; steps: string[] }>;
  suggestions?: string[];
  draft?: { name: string; audience: string; steps: Array<{ label: string; role: string | null }> } | null;
  /** A client-safe line when submit is refused. Issue text never goes here. */
  blocking?: string;
  /** Set when the client starts a new chat. The running turn must not write after this. */
  cancelled?: boolean;
  /** The chat this job belongs to, so a second turn can be refused while it is running. */
  sessionId?: string;
};

export function jobKey(userId: string, jobId: string): string {
  return `job/${userId}/${jobId}`;
}

export function sessionJobKey(userId: string, sessionId: string): string {
  return `session-job/${userId}/${sessionId}`;
}

export function cancelKey(userId: string, jobId: string): string {
  return `cancel/${userId}/${jobId}`;
}

export function messageJobKey(userId: string, clientMsgId: string): string {
  return `msg/${userId}/${clientMsgId}`;
}

export async function jobWasCancelled(store: ScoutStore, userId: string, jobId: string): Promise<boolean> {
  const mark = await store.get(cancelKey(userId, jobId));
  const row = mark && typeof mark === "object" ? mark as { cancelled?: boolean } : null;
  return row?.cancelled === true;
}

/** A stored message pointer. A bare string, a blank, or one older than 15 minutes is ignored. */
export function messageJobId(value: unknown, now = Date.now()): string | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { jobId?: unknown; createdAt?: unknown };
  if (typeof row.jobId !== "string" || !row.jobId.trim()) return null;
  if (typeof row.createdAt !== "number" || now - row.createdAt > MESSAGE_JOB_MS) return null;
  return row.jobId.trim();
}

export async function readJobForMessage(store: ScoutStore, userId: string, clientMsgId: string, now = Date.now()): Promise<string | null> {
  const id = messageJobId(await store.get(messageJobKey(userId, clientMsgId)), now);
  if (!id) return null;
  const job = await store.get(jobKey(userId, id)) as ScoutJob | null;
  if (!job || job.userId !== userId) return null;
  if (job.status !== "running" && job.status !== "done") return null;
  return id;
}

function pointerJobId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return id || null;
}

function claimIsFree(existing: ScoutJob | null, now: number): boolean {
  if (!existing) return true;
  if (existing.cancelled === true || existing.status !== "running") return true;
  if (typeof existing.updatedAt !== "number") return true;
  return now - existing.updatedAt > CLAIM_STALE_MS;
}

/**
 * One running turn per chat. A missing key is created with set-if-new, never read first.
 * A store error or a timeout fails open so the send can continue. "busy" is the only refusal.
 */
export async function claimSessionJob(
  store: ScoutStore,
  userId: string,
  sessionId: string,
  jobId: string,
  now = Date.now(),
  timeoutMs = CLAIM_TIMEOUT_MS,
): Promise<"claimed" | "busy" | "open"> {
  if (!sessionId || !store.setIfNew) return "open";
  const key = sessionJobKey(userId, sessionId);
  const signal = AbortSignal.timeout(timeoutMs);
  let created: "created" | "exists";
  try {
    created = await withIoTimeout(store.setIfNew(key, jobId), timeoutMs, signal);
  } catch (err) {
    logStartFailure("claim_set", err);
    return "open";
  }
  if (created === "created") return "claimed";
  if (!store.getWithEtag || !store.setIfMatch) return "busy";
  try {
    const found = await withIoTimeout(store.getWithEtag(key), timeoutMs, AbortSignal.timeout(timeoutMs));
    if (!found.etag) return "open";
    const currentId = pointerJobId(found.value);
    if (currentId === jobId) return "claimed";
    if (currentId) {
      const existing = await withIoTimeout(Promise.resolve(store.get(jobKey(userId, currentId))), timeoutMs, AbortSignal.timeout(timeoutMs)) as ScoutJob | null;
      if (!claimIsFree(existing, now)) return "busy";
    }
    const won = await withIoTimeout(store.setIfMatch(key, jobId, found.etag), timeoutMs, AbortSignal.timeout(timeoutMs));
    return won ? "claimed" : "busy";
  } catch (err) {
    logStartFailure("claim_get", err);
    return "open";
  }
}

export async function beginScoutJob(input: {
  store: ScoutStore;
  userId: string;
  sessionId: string;
  jobId: string;
  job: ScoutJob;
  clientMsgId?: string;
  start: () => Promise<boolean>;
  now?: number;
  claimTimeoutMs?: number;
  /** Called once when the turn could not be started and the caller gets a 503. */
  onFailure?: (stage: StartStage, err: unknown) => void | Promise<void>;
}): Promise<{ status: 202 | 409 | 503; jobId?: string }> {
  const now = input.now ?? Date.now();
  let stage: StartStage = "claim_set";
  const tellFailure = async (where: StartStage, err: unknown) => {
    try {
      await input.onFailure?.(where, err);
    } catch {
      // A report that cannot be made never changes the answer.
    }
  };
  try {
    if (input.clientMsgId) {
      const prior = await readJobForMessage(input.store, input.userId, input.clientMsgId, now).catch(() => null);
      if (prior) return { status: 202, jobId: prior };
    }
    if (input.sessionId) {
      const claim = await claimSessionJob(input.store, input.userId, input.sessionId, input.jobId, input.now, input.claimTimeoutMs);
      if (claim === "busy") return { status: 409 };
    }
    stage = "job_set";
    await input.store.set(jobKey(input.userId, input.jobId), input.job);
    stage = "start";
    const started = await input.start();
    if (!started) {
      const notAccepted = new Error("not accepted");
      logStartFailure("start", notAccepted);
      await tellFailure("start", notAccepted);
      if (input.sessionId) await releaseSessionJob(input.store, input.userId, input.sessionId, input.jobId).catch((err) => logStartFailure("claim_set", err));
      await input.store.set(jobKey(input.userId, input.jobId), {
        ...input.job,
        status: "error",
        phase: "done",
        error: STALE_JOB_ERROR,
        manual: true,
      }).catch((err) => logStartFailure("job_set", err));
      return { status: 503 };
    }
    if (input.clientMsgId) {
      try {
        await withIoTimeout(
          input.store.set(messageJobKey(input.userId, input.clientMsgId), { jobId: input.jobId, createdAt: now }),
          MESSAGE_WRITE_MS,
          AbortSignal.timeout(MESSAGE_WRITE_MS),
        );
      } catch (err) {
        logStartFailure("msg_set", err);
      }
    }
    return { status: 202, jobId: input.jobId };
  } catch (err) {
    logStartFailure(stage, err);
    await tellFailure(stage, err);
    return { status: 503 };
  }
}

export async function releaseSessionJob(store: ScoutStore, userId: string, sessionId: string, jobId: string): Promise<void> {
  const key = sessionJobKey(userId, sessionId);
  if ((await store.get(key)) !== jobId) return;
  if (store.delete) await store.delete(key);
}

export async function readScoutJob(store: ScoutStore, userId: string, jobId: string): Promise<ScoutJob | null> {
  const job = await store.get(jobKey(userId, jobId)) as ScoutJob | null;
  if (!job || job.userId !== userId) return null;
  return { ...job, reply: stripForClient(job.reply || "") };
}

export function scoutJobResponse(job: ScoutJob, now = Date.now()): Omit<ScoutJob, "userId"> {
  const stale = job.status === "running" && now - (job.updatedAt ?? 0) > STALE_JOB_MS;
  const shown: ScoutJob = stale
    ? { ...job, status: "error", phase: "done", manual: true, error: STALE_JOB_ERROR, reply: STALE_JOB_ERROR }
    : job;
  const { userId, ...rest } = shown;
  void userId;
  return rest;
}

const liveTurns = new Map<string, AbortController>();

/** Progress writes share one chain. A finished or sealed job drops anything that arrives later. */
function jobWriteError(tag: string, err: unknown) {
  const name = err instanceof Error ? err.name : "Error";
  const message = err instanceof Error ? err.message : "";
  console.error(`${tag}: ${name} ${message.replace(/\s+/g, " ").slice(0, 160)}`);
}

export function createJobWriter(
  store: ScoutStore,
  key: string,
  userId: string,
  onCancel?: () => void,
  isCancelled?: () => Promise<boolean>,
  /** Called when the final write of a job, or the watchdog's write, could not be made. */
  onFailure?: (where: "job_terminal_write" | "job_seal", err: unknown) => void,
) {
  let chain = Promise.resolve();
  let finished = false;
  let sealed = false;
  const enqueue = (task: () => Promise<void>) => {
    const run = chain.then(task, task);
    chain = run.then(() => undefined, () => undefined);
    return run;
  };
  const blank = (): ScoutJob => ({ userId, status: "running", phase: "thinking", reply: "", updatedAt: Date.now() });
  const closed = (current: ScoutJob) => sealed || finished || current.cancelled || current.status === "done" || current.status === "error";
  let cancelNoted = false;
  const noteCancel = (current: ScoutJob) => {
    if (!current.cancelled || cancelNoted) return;
    cancelNoted = true;
    onCancel?.();
  };
  return {
    get sealed() {
      return sealed;
    },
    progress(patch: Partial<ScoutJob>) {
      return enqueue(async () => {
        if (sealed || finished) return;
        if (await isCancelled?.()) {
          onCancel?.();
          return;
        }
        const current = (await store.get(key) as ScoutJob | null) ?? blank();
        if (await isCancelled?.()) {
          onCancel?.();
          return;
        }
        if (closed(current) || sealed || finished) {
          finished = true;
          noteCancel(current);
          return;
        }
        const latest = (await store.get(key) as ScoutJob | null) ?? current;
        if (closed(latest) || sealed || finished) {
          finished = true;
          noteCancel(latest);
          return;
        }
        await store.set(key, { ...blank(), ...latest, ...patch, userId, status: "running", updatedAt: Date.now() });
        if (sealed || finished) {
          const after = (await store.get(key) as ScoutJob | null) ?? latest;
          if (after.status !== "running") return;
          if (!sealed) return;
          await store.set(key, {
            ...blank(),
            ...after,
            userId,
            status: "error",
            phase: "done",
            manual: true,
            error: TIME_CAP_REPLY,
            reply: TIME_CAP_REPLY,
            updatedAt: Date.now(),
          });
        }
      }).catch((err) => jobWriteError("scout job progress", err));
    },
    async terminal(patch: Partial<ScoutJob>) {
      if (sealed) return;
      finished = true;
      await enqueue(async () => {
        if (sealed) return;
        const current = (await store.get(key) as ScoutJob | null) ?? blank();
        if (current.cancelled || current.status === "done" || current.status === "error") {
          noteCancel(current);
          return;
        }
        await store.set(key, { ...blank(), ...current, ...patch, userId, updatedAt: Date.now() });
      }).catch((err) => {
        jobWriteError("scout job terminal", err);
        onFailure?.("job_terminal_write", err);
      });
    },
    /** The watchdog. Writes immediately so a stuck progress call cannot hold it. */
    async seal(patch: Partial<ScoutJob> = {}) {
      sealed = true;
      finished = true;
      try {
        const current = (await store.get(key) as ScoutJob | null) ?? blank();
        if (current.cancelled || current.status === "done" || current.status === "error") {
          noteCancel(current);
          return;
        }
        await store.set(key, {
          ...blank(),
          ...current,
          ...patch,
          userId,
          status: "error",
          phase: "done",
          manual: true,
          error: TIME_CAP_REPLY,
          reply: TIME_CAP_REPLY,
          updatedAt: Date.now(),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "timed out";
        console.error(`scout job seal failed: ${message.slice(0, 40)}`);
        onFailure?.("job_seal", err);
      }
    },
  };
}

export async function executeScoutJob(input: {
  jobId: string;
  accessToken: string;
  body: unknown;
  store: ScoutStore;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  supabase?: SupabaseClient;
}): Promise<void> {
  const controller = new AbortController();
  liveTurns.set(input.jobId, controller);
  let cancelTimer: ReturnType<typeof setInterval> | undefined;
  let cancelLogged = false;
  const noteCancel = () => {
    if (cancelLogged) return;
    cancelLogged = true;
    console.info(JSON.stringify({ event: "scout_cancel", job: hashJobId(input.jobId) }));
    controller.abort();
  };
  const env = input.env ?? process.env;
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim() || publicEnv()?.url || "";
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || publicEnv()?.anonKey || "";
  const rawSupabase = input.supabase ?? createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${input.accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const supabase = supabaseWithSignal(rawSupabase, controller.signal);
  const store = storeWithTimeout(input.store, controller.signal);
  let writer: ReturnType<typeof createJobWriter> | null = null;
  /** The unwrapped client, so a turn that was aborted can still tell staff about it. */
  const reportCrash = (where: string, code: string, actAs: string | null = null, clientId: string | null = null) =>
    reportPortalError(rawSupabase, turnCrashedReport({ where, code, clientId, actAsSession: actAs }));
  const expire = () => {
    controller.abort();
    if (writer) {
      void writer.seal();
      void reportCrash("turn_watchdog", "timeout");
    }
  };
  let watchdog = setTimeout(expire, TURN_WATCHDOG_MS);
  let userId = "";
  let sessionForJob = "";
  try {
  let userCall: Awaited<ReturnType<typeof supabase.auth.getUser>>;
  try {
    userCall = await withIoTimeout(supabase.auth.getUser(input.accessToken), IO_TIMEOUT_MS, controller.signal);
  } catch {
    return;
  }
  userId = userCall.data.user?.id || "";
  if (userCall.error || !userId) return;

  const key = jobKey(userId, input.jobId);
  const existing = await store.get(key).catch(() => null) as ScoutJob | null;
  const createdStamp = typeof existing?.createdAt === "number" && Number.isFinite(existing.createdAt)
    ? existing.createdAt
    : typeof existing?.updatedAt === "number" && Number.isFinite(existing.updatedAt)
      ? existing.updatedAt
      : Date.now();
  const clock = turnClock(createdStamp, Date.now());
  const watchdogDelay = Number.isFinite(clock.watchdogMs) ? Math.min(Math.max(0, clock.watchdogMs), TURN_WATCHDOG_MS) : TURN_WATCHDOG_MS;
  clearTimeout(watchdog);
  watchdog = setTimeout(expire, watchdogDelay);
  sessionForJob = typeof existing?.sessionId === "string" ? existing.sessionId : "";
  const seeCancel = () => jobWasCancelled(input.store, userId, input.jobId);
  cancelTimer = setInterval(() => {
    void seeCancel().then((cancelled) => {
      if (cancelled) noteCancel();
    }).catch(() => undefined);
  }, 1_000);
  writer = createJobWriter(store, key, userId, noteCancel, seeCancel, (where, err) => {
    void reportCrash(where, errorCode(err));
  });
  const jobWriter = writer;
  const stillOpen = async () => {
    try {
      const latest = await input.store.get(key) as ScoutJob | null;
      return !latest?.cancelled && !jobWriter.sealed;
    } catch {
      return false;
    }
  };
  const settleReply = (job: Partial<ScoutJob>, record?: () => Promise<{ ok: boolean; code?: string | null }>) => settleAssistantReply({
    finish: () => jobWriter.terminal(job),
    stillOpen,
    record,
  });

  const opened = await openScoutTurn({
    supabase,
    userId,
    body: input.body,
    env,
    fetchImpl: input.fetchImpl,
    saveMemory: saveMemoryFrom(input.store),
    websiteMemory: websiteMemoryFrom(input.store),
    homeworkMemory: homeworkMemoryFrom(input.store),
    pipelineMemory: pipelineContextMemoryFrom(input.store),
    editOpsMemory: editOpsMemoryFrom(input.store),
    skipRateLimit: true,
  });
  if ("status" in opened) {
    await writer.terminal({
      status: "error",
      phase: "done",
      error: opened.body.error,
      manual: opened.body.manual,
      reply: stripForClient(opened.body.error || ""),
    });
    return;
  }
  opened.jobId = input.jobId;
  opened.settleReply = async ({ content, suggestions, job }) => {
    if (!scoutHistoryEnabled(env) || !opened.sessionId) return;
    await settleReply(job, () => recordAssistantTurn({
      supabase,
      sessionId: opened.sessionId,
      actAs: opened.actAs,
      clientMsgId: assistantClientMsgId(input.jobId),
      content,
      suggestions,
    }));
  };
  opened.deadlineAt = clock.deadlineAt;
  opened.signal = controller.signal;
  opened.cancelled = async () => {
    if (!(await seeCancel())) return false;
    noteCancel();
    return true;
  };

  await writer.progress({ status: "running", phase: "thinking", reply: "" });
  let reply = "";
  let lastWrite = 0;
  let result: ScoutTurnResult;
  try {
    result = await finishScoutTurn(opened, {
      onText: (delta) => {
        reply += delta;
        const now = Date.now();
        if (now - lastWrite < 800) return;
        lastWrite = now;
        void jobWriter.progress({ status: "running", phase: "thinking", reply: stripForClient(reply) });
      },
      onPhase: (phase) => {
        const shown = phase === "building" ? BUILDING_DRAFT : stripForClient(reply);
        void jobWriter.progress({ status: "running", phase, reply: shown });
      },
      onDraft: (draft) => {
        void jobWriter.progress({ status: "running", phase: "thinking", reply: stripForClient(reply), draft });
      },
      onHeartbeat: () => {
        void seeCancel().then((cancelled) => {
          if (cancelled) {
            noteCancel();
            return;
          }
          void writer?.progress({ status: "running", phase: "thinking", reply: stripForClient(reply) });
        }).catch(() => undefined);
      },
    });
  } catch (err) {
    const timedOut = err instanceof ScoutCallTimeout;
    await writer.terminal({
      status: "error",
      phase: "done",
      error: timedOut ? SCOUT_TIMEOUT_LINE : STALE_JOB_ERROR,
      manual: true,
      reply: timedOut ? SCOUT_TIMEOUT_LINE : STALE_JOB_ERROR,
    });
    await reportCrash(timedOut ? "turn_timeout" : "turn_crashed", timedOut ? "timeout" : errorCode(err), opened.actAs, opened.clientId);
    return;
  }
  if (writer.sealed) return;
  const sequences = result.body.sequences ?? [];
  const saved = sequences.length > 0 && !result.body.blocking;
  const split = splitSuggestions(stripForClient(result.body.reply || (saved ? savedReviewConfirmation(sequences) : result.body.error || "")));
  const storedReply = split.reply;
  const suggestions = result.body.suggestions?.length ? result.body.suggestions : split.suggestions;
  let record: (() => Promise<{ ok: boolean; code?: string | null }>) | undefined;
  if (scoutHistoryEnabled(env) && opened.sessionId && storedReply && !isFailedReply(storedReply)) {
    const loaded = await supabase.schema("sales").rpc(
      SCOUT_HISTORY_RPC.get,
      getMessagesArgs(opened.sessionId, opened.actAs, 40, null),
    );
    const stored = loaded.error ? null : parseMessagePage(loaded.data).messages;
    const mayStore = stored ? shouldPersistAssistantReply(stored, storedReply) : true;
    if (mayStore && !opened.historyWritten) {
      record = () => recordAssistantTurn({
        supabase,
        sessionId: opened.sessionId,
        actAs: opened.actAs,
        clientMsgId: assistantClientMsgId(input.jobId),
        content: storedAssistantContent(storedReply, result.body.draft ?? null),
        suggestions,
      });
    }
  }
  await settleReply({
    status: saved || result.status === 200 ? "done" : "error",
    phase: "done",
    reply: split.reply,
    suggestions,
    error: saved ? undefined : result.body.error,
    manual: saved ? false : result.body.manual,
    handoff: saved ? true : result.body.handoff,
    playbook: opened.playbook,
    sequences: result.body.sequences,
    draft: result.body.draft ?? null,
    ...(result.body.blocking ? { blocking: result.body.blocking } : {}),
  }, record);
  } catch (err) {
    await reportCrash("turn_unhandled", errorCode(err));
    throw err;
  } finally {
    clearTimeout(watchdog);
    if (cancelTimer) clearInterval(cancelTimer);
    liveTurns.delete(input.jobId);
    if (userId && sessionForJob) await releaseSessionJob(input.store, userId, sessionForJob, input.jobId).catch(() => undefined);
  }
}

/** Marks a running job so a background turn does not write into a chat the client has closed. */
export async function cancelScoutJob(store: ScoutStore, userId: string, jobId: string): Promise<boolean> {
  const current = await store.get(jobKey(userId, jobId)) as ScoutJob | null;
  if (!current || current.userId !== userId) return false;
  await store.set(cancelKey(userId, jobId), { cancelled: true });
  liveTurns.get(jobId)?.abort();
  if (current.cancelled || current.status !== "running") return true;
  await store.set(jobKey(userId, jobId), {
    ...current,
    cancelled: true,
    status: "error",
    phase: "done",
    updatedAt: Date.now(),
  });
  return true;
}

function openBlobStore(ms: number) {
  const signal = AbortSignal.timeout(ms);
  const store = getStore({
    name: "scout-turns",
    consistency: "strong",
    fetch: (input, init) => fetch(input, { ...init, signal }),
  });
  return { store, signal };
}

export function netlifyBlobStore(): ScoutStore {
  return {
    async get(key) {
      const { store, signal } = openBlobStore(BLOB_TIMEOUT_MS);
      return withIoTimeout(store.get(key, { type: "json" }), BLOB_TIMEOUT_MS, signal);
    },
    async set(key, value) {
      const { store, signal } = openBlobStore(BLOB_TIMEOUT_MS);
      await withIoTimeout(store.setJSON(key, value), BLOB_TIMEOUT_MS, signal);
    },
    async setIfNew(key, value) {
      const { store, signal } = openBlobStore(CLAIM_TIMEOUT_MS);
      const result = await withIoTimeout(store.setJSON(key, value, { onlyIfNew: true }), CLAIM_TIMEOUT_MS, signal);
      return result.modified ? "created" : "exists";
    },
    async getWithEtag(key) {
      const { store, signal } = openBlobStore(BLOB_TIMEOUT_MS);
      const found = await withIoTimeout(store.getWithMetadata(key, { type: "json" }), BLOB_TIMEOUT_MS, signal);
      if (!found) return { value: null, etag: null };
      return { value: found.data ?? null, etag: found.etag ?? null };
    },
    async setIfMatch(key, value, etag) {
      const { store, signal } = openBlobStore(BLOB_TIMEOUT_MS);
      const result = await withIoTimeout(store.setJSON(key, value, { onlyIfMatch: etag }), BLOB_TIMEOUT_MS, signal);
      return result.modified;
    },
    async delete(key) {
      const { store, signal } = openBlobStore(BLOB_TIMEOUT_MS);
      await withIoTimeout(store.delete(key), BLOB_TIMEOUT_MS, signal);
    },
  };
}

const BACKGROUND_PATH = "/.netlify/functions/scout-turn-background";

/** This site only: scoutdesk.co.uk, its subdomains, and the scoutdesk-app Netlify site. */
export function backgroundHostAllowed(host: string): boolean {
  const name = host.trim().toLowerCase().replace(/:\d+$/, "");
  if (name === "scoutdesk.co.uk" || name.endsWith(".scoutdesk.co.uk")) return true;
  if (name === "scoutdesk-app.netlify.app" || name.endsWith("--scoutdesk-app.netlify.app")) return true;
  return false;
}

function originFrom(value: string | null | undefined, host: string | null | undefined): string | null {
  if (!value || !host) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const headerHost = host.split(",")[0]?.trim().toLowerCase() ?? "";
  if (!headerHost || url.host.toLowerCase() !== headerHost) return null;
  if (!backgroundHostAllowed(url.hostname)) return null;
  return url.origin;
}

/**
 * Production uses URL. Every other context uses this request's own origin.
 * A branch function does not receive DEPLOY_PRIME_URL, and URL there is the
 * production site, so it is never used outside production.
 */
export function backgroundFunctionUrl(
  env: Record<string, string | undefined> = process.env,
  request?: { origin?: string | null; host?: string | null },
): string | null {
  const production = (env.CONTEXT || "").trim() === "production";
  if (production) {
    const base = env.URL?.replace(/\/$/, "");
    return base ? `${base}${BACKGROUND_PATH}` : null;
  }
  const origin = originFrom(request?.origin, request?.host);
  return origin ? `${origin}${BACKGROUND_PATH}` : null;
}

/** A bodyless or broken POST is not a job. Log once and let the caller stop. */
export async function readBackgroundPayload(req: { json: () => Promise<unknown> }): Promise<{ jobId?: string; accessToken?: string; body?: unknown } | null> {
  try {
    const body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    return body as { jobId?: string; accessToken?: string; body?: unknown };
  } catch {
    console.info("scout-turn-background: empty body");
    return null;
  }
}

export function newScoutJob(userId: string, now = Date.now()): ScoutJob {
  return { userId, status: "running", phase: "thinking", reply: "", createdAt: now, updatedAt: now };
}

export async function startBackgroundJob(
  payload: unknown,
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
  request?: { origin?: string | null; host?: string | null },
): Promise<boolean> {
  const url = backgroundFunctionUrl(env, request);
  if (!url) return false;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    redirect: "manual",
  });
  return response.status === 202;
}
