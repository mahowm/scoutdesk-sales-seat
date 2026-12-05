import { getStore } from "@netlify/blobs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseWithSignal } from "@/lib/scout/abort";
import { turnClock, TURN_BUDGET_MS, TURN_WATCHDOG_MS } from "@/lib/scout/deadline";
import { hashJobId } from "@/lib/scout/log-id";
import { saveMemoryFrom, websiteMemoryFrom, type ScoutStore } from "@/lib/scout/idempotency";
import { TIME_CAP_REPLY } from "@/lib/scout/llm";
import { stripForClient } from "@/lib/scout/vendor-redact";
import { splitSuggestions } from "@/lib/scout/suggestions";
import { assistantClientMsgId, getMessagesArgs, parseMessagePage, recordAssistantTurn, SCOUT_HISTORY_RPC, scoutHistoryEnabled } from "@/lib/scout/history";
import { isFailedReply, shouldPersistAssistantReply } from "@/lib/scout/recover";
import { finishScoutTurn, openScoutTurn, savedReviewConfirmation, type ScoutTurnResult } from "@/lib/scout/turn";
import { appendDraftFence } from "@/lib/scout/v2/draft";
import { homeworkMemoryFrom } from "@/lib/scout/v2/homework";
import { publicEnv } from "@/lib/supabase/env";

/** The assistant text we store. Issue lines are not part of it. */
export function storedAssistantContent(reply: string, draft: Parameters<typeof appendDraftFence>[1]): string {
  return appendDraftFence(reply, draft ?? null);
}

export const BUILDING_DRAFT = "Building your draft lead pipeline…";
export { TURN_BUDGET_MS, TURN_WATCHDOG_MS };
export const STALE_JOB_MS = 120_000;
const IO_TIMEOUT_MS = 8_000;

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
  return {
    async get(key) {
      return withIoTimeout(Promise.resolve().then(() => store.get(key)), IO_TIMEOUT_MS, signal);
    },
    async set(key, value) {
      await withIoTimeout(Promise.resolve().then(() => store.set(key, value)), IO_TIMEOUT_MS, signal);
    },
  };
}
export const STALE_JOB_ERROR = "Scout could not reply just now. You can fill in the form instead.";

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

/** One running turn per chat. A second start is refused until this one finishes or goes stale. */
export async function claimSessionJob(store: ScoutStore, userId: string, sessionId: string, jobId: string, now = Date.now()): Promise<boolean> {
  const key = sessionJobKey(userId, sessionId);
  const currentId = await store.get(key);
  if (typeof currentId === "string" && currentId && currentId !== jobId) {
    const existing = await store.get(jobKey(userId, currentId)) as ScoutJob | null;
    const running = existing?.status === "running" && existing.cancelled !== true && now - (existing.updatedAt ?? 0) <= STALE_JOB_MS;
    if (running) return false;
  }
  await store.set(key, jobId);
  return true;
}

export async function releaseSessionJob(store: ScoutStore, userId: string, sessionId: string, jobId: string): Promise<void> {
  const key = sessionJobKey(userId, sessionId);
  if ((await store.get(key)) === jobId) await store.set(key, "");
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
export function createJobWriter(store: ScoutStore, key: string, userId: string, onCancel?: () => void) {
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
        const current = (await store.get(key) as ScoutJob | null) ?? blank();
        if (closed(current)) {
          finished = true;
          noteCancel(current);
          return;
        }
        if (sealed) return;
        await store.set(key, { ...blank(), ...current, ...patch, userId, status: "running", updatedAt: Date.now() });
        if (sealed) {
          await store.set(key, {
            ...blank(),
            ...current,
            userId,
            status: "error",
            phase: "done",
            manual: true,
            error: TIME_CAP_REPLY,
            reply: TIME_CAP_REPLY,
            updatedAt: Date.now(),
          });
        }
      }).catch(() => undefined);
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
      }).catch(() => undefined);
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
  const expire = () => {
    controller.abort();
    if (writer) void writer.seal();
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
  cancelTimer = setInterval(() => {
    void input.store.get(key).then((row) => {
      if ((row as ScoutJob | null)?.cancelled) noteCancel();
    }).catch(() => undefined);
  }, 1_000);
  writer = createJobWriter(store, key, userId, noteCancel);
  const jobWriter = writer;

  const opened = await openScoutTurn({
    supabase,
    userId,
    body: input.body,
    env,
    fetchImpl: input.fetchImpl,
    saveMemory: saveMemoryFrom(input.store),
    websiteMemory: websiteMemoryFrom(input.store),
    homeworkMemory: homeworkMemoryFrom(input.store),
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
  opened.deadlineAt = clock.deadlineAt;
  opened.signal = controller.signal;
  opened.cancelled = async () => {
    const row = await input.store.get(key) as ScoutJob | null;
    if (!row?.cancelled) return false;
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
        void input.store.get(key).then((row) => {
          if ((row as ScoutJob | null)?.cancelled) {
            noteCancel();
            return;
          }
          void writer?.progress({ status: "running", phase: "thinking", reply: stripForClient(reply) });
        }).catch(() => undefined);
      },
    });
  } catch {
    await writer.terminal({
      status: "error",
      phase: "done",
      error: STALE_JOB_ERROR,
      manual: true,
      reply: STALE_JOB_ERROR,
    });
    return;
  }
  if (writer.sealed) return;
  const sequences = result.body.sequences ?? [];
  const saved = sequences.length > 0 && !result.body.blocking;
  const split = splitSuggestions(stripForClient(result.body.reply || (saved ? savedReviewConfirmation(sequences) : result.body.error || "")));
  const storedReply = split.reply;
  if (scoutHistoryEnabled(env) && opened.sessionId && storedReply && !isFailedReply(storedReply)) {
    const loaded = await supabase.schema("sales").rpc(
      SCOUT_HISTORY_RPC.get,
      getMessagesArgs(opened.sessionId, opened.actAs, 40, null),
    );
    const stored = loaded.error ? null : parseMessagePage(loaded.data).messages;
    const mayStore = stored ? shouldPersistAssistantReply(stored, storedReply) : true;
    if (mayStore) {
      const latest = await store.get(key) as ScoutJob | null;
      if (latest?.cancelled || writer.sealed) return;
      const recorded = await recordAssistantTurn({
        supabase,
        sessionId: opened.sessionId,
        actAs: opened.actAs,
        clientMsgId: assistantClientMsgId(input.jobId),
        content: storedAssistantContent(storedReply, result.body.draft ?? null),
        suggestions: result.body.suggestions?.length ? result.body.suggestions : split.suggestions,
      });
      if (!recorded.ok) console.error(`scout history append failed: ${String(recorded.code || "unknown").slice(0, 40)}`);
    }
  }
  await writer.terminal({
    status: saved || result.status === 200 ? "done" : "error",
    phase: "done",
    reply: split.reply,
    suggestions: result.body.suggestions?.length ? result.body.suggestions : split.suggestions,
    error: saved ? undefined : result.body.error,
    manual: saved ? false : result.body.manual,
    handoff: saved ? true : result.body.handoff,
    playbook: opened.playbook,
    sequences: result.body.sequences,
    draft: result.body.draft ?? null,
    ...(result.body.blocking ? { blocking: result.body.blocking } : {}),
  });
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
  if (current.cancelled || current.status !== "running") return true;
  liveTurns.get(jobId)?.abort();
  await store.set(jobKey(userId, jobId), {
    ...current,
    cancelled: true,
    status: "error",
    phase: "done",
    updatedAt: Date.now(),
  });
  return true;
}

export function netlifyBlobStore(): ScoutStore {
  const store = getStore({ name: "scout-turns", consistency: "strong" });
  return storeWithTimeout({
    async get(key) {
      return store.get(key, { type: "json" });
    },
    async set(key, value) {
      await store.setJSON(key, value);
    },
  });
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
