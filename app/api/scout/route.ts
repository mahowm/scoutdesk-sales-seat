import { randomUUID } from "node:crypto";
import { createClient as createSupabase } from "@supabase/supabase-js";
import { scoutHttpError } from "@/lib/scout/http";
import { claimSessionJob, jobKey, netlifyBlobStore, newScoutJob, releaseSessionJob, startBackgroundJob } from "@/lib/scout/jobs";
import { openScoutTurn } from "@/lib/scout/turn";
import { scoutPlaybook } from "@/lib/scout/v2/playbook";
import { publicEnv } from "@/lib/supabase/env";
import { createClient as createCookieClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 60;

function json(status: number, body: unknown) {
  return Response.json(body, { status });
}

/**
 * Starts a Scout turn. The model runs in a background function so a long
 * save is not cut off at 60 seconds. The caller's access token is forwarded;
 * a service role is never used.
 */
export async function GET() {
  return json(200, { playbook: scoutPlaybook() });
}

export async function POST(request: Request) {
  const env = publicEnv();
  if (!env) return json(503, scoutHttpError("missing_key").body);

  const header = request.headers.get("authorization") || "";
  const bearer = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, "").trim() : "";
  const supabase = bearer
    ? createSupabase(env.url, env.anonKey, {
      global: { headers: { Authorization: `Bearer ${bearer}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    : await createCookieClient();
  if (!supabase) return json(503, scoutHttpError("missing_key").body);

  const userCall = bearer ? await supabase.auth.getUser(bearer) : await supabase.auth.getUser();
  const userId = userCall.data.user?.id;
  if (userCall.error || !userId) return json(401, scoutHttpError("unauthorized").body);
  const accessToken = bearer || (await supabase.auth.getSession()).data.session?.access_token || "";
  if (!accessToken) return json(401, scoutHttpError("unauthorized").body);

  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const opened = await openScoutTurn({ supabase, userId, body });
  if ("status" in opened) return json(opened.status, opened.body);

  const jobId = randomUUID();
  const sessionId = body && typeof body === "object" && typeof (body as { sessionId?: unknown }).sessionId === "string"
    ? (body as { sessionId: string }).sessionId
    : "";
  const job = { ...newScoutJob(userId), ...(sessionId ? { sessionId } : {}) };
  try {
    const store = netlifyBlobStore();
    if (sessionId && !(await claimSessionJob(store, userId, sessionId, jobId))) {
      return json(409, { error: "Scout is still replying to your last message." });
    }
    await store.set(jobKey(userId, jobId), job);
    const started = await startBackgroundJob({ jobId, accessToken, body }, process.env, fetch, {
      origin: new URL(request.url).origin,
      host: request.headers.get("host"),
    });
    if (!started) {
      if (sessionId) await releaseSessionJob(store, userId, sessionId, jobId);
      await store.set(jobKey(userId, jobId), { ...job, status: "error", phase: "done", error: "Scout could not reply just now. You can fill in the form instead.", manual: true });
      return json(503, scoutHttpError("missing_key").body);
    }
  } catch {
    return json(503, { error: "Scout could not reply just now. You can fill in the form instead.", manual: true });
  }
  return json(202, { jobId });
}
