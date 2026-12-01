import { getStore } from "@netlify/blobs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { saveMemoryFrom, type ScoutStore } from "@/lib/scout/idempotency";
import { stripForClient } from "@/lib/scout/redact";
import { finishScoutTurn, openScoutTurn, savedReviewConfirmation, type ScoutTurnResult } from "@/lib/scout/turn";
import { publicEnv } from "@/lib/supabase/env";

export const BUILDING_DRAFT = "Building your draft sequence…";

export type ScoutJob = {
  userId: string;
  status: "running" | "done" | "error";
  phase: "thinking" | "building" | "done";
  reply: string;
  error?: string;
  manual?: boolean;
  handoff?: boolean;
  sequences?: Array<{ ref: string; label: string; steps: string[] }>;
};

export function jobKey(userId: string, jobId: string): string {
  return `job/${userId}/${jobId}`;
}

export async function readScoutJob(store: ScoutStore, userId: string, jobId: string): Promise<ScoutJob | null> {
  const job = await store.get(jobKey(userId, jobId)) as ScoutJob | null;
  if (!job || job.userId !== userId) return null;
  return { ...job, reply: stripForClient(job.reply || "") };
}

export function scoutJobResponse(job: ScoutJob): Omit<ScoutJob, "userId"> {
  const { userId, ...rest } = job;
  void userId;
  return rest;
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
  const env = input.env ?? process.env;
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim() || publicEnv()?.url || "";
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || publicEnv()?.anonKey || "";
  const supabase = input.supabase ?? createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${input.accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const userCall = await supabase.auth.getUser(input.accessToken);
  const userId = userCall.data.user?.id;
  if (userCall.error || !userId) return;

  const key = jobKey(userId, input.jobId);
  const write = async (patch: Partial<ScoutJob>) => {
    const current = (await input.store.get(key) as ScoutJob | null) ?? {
      userId,
      status: "running" as const,
      phase: "thinking" as const,
      reply: "",
    };
    await input.store.set(key, { ...current, ...patch, userId });
  };

  const opened = await openScoutTurn({
    supabase,
    userId,
    body: input.body,
    env,
    fetchImpl: input.fetchImpl,
    saveMemory: saveMemoryFrom(input.store),
    skipRateLimit: true,
  });
  if ("status" in opened) {
    await write({
      status: "error",
      phase: "done",
      error: opened.body.error,
      manual: opened.body.manual,
      reply: stripForClient(opened.body.error || ""),
    });
    return;
  }

  await write({ status: "running", phase: "thinking", reply: "" });
  let reply = "";
  let lastWrite = 0;
  const result: ScoutTurnResult = await finishScoutTurn(opened, {
    onText: (delta) => {
      reply += delta;
      const now = Date.now();
      if (now - lastWrite < 800) return;
      lastWrite = now;
      void write({ status: "running", phase: "thinking", reply: stripForClient(reply) });
    },
    onPhase: (phase) => {
      void write({ status: "running", phase, reply: phase === "building" ? BUILDING_DRAFT : stripForClient(reply) });
    },
  });
  const sequences = result.body.sequences ?? [];
  const saved = sequences.length > 0;
  const finalReply = stripForClient(result.body.reply || (saved ? savedReviewConfirmation(sequences) : result.body.error || ""));
  await write({
    status: saved || result.status === 200 ? "done" : "error",
    phase: "done",
    reply: finalReply,
    error: saved ? undefined : result.body.error,
    manual: saved ? false : result.body.manual,
    handoff: saved ? true : result.body.handoff,
    sequences: result.body.sequences,
  });
}

export function netlifyBlobStore(): ScoutStore {
  const store = getStore({ name: "scout-turns", consistency: "strong" });
  return {
    async get(key) {
      return store.get(key, { type: "json" });
    },
    async set(key, value) {
      await store.setJSON(key, value);
    },
  };
}

export function backgroundFunctionUrl(env: Record<string, string | undefined> = process.env): string | null {
  const base = env.URL || env.DEPLOY_PRIME_URL || env.DEPLOY_URL;
  if (!base) return null;
  return `${base.replace(/\/$/, "")}/.netlify/functions/scout-turn-background`;
}

export async function startBackgroundJob(payload: unknown, env: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const url = backgroundFunctionUrl(env);
  if (!url) return false;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    redirect: "manual",
  });
  return response.status === 202;
}
