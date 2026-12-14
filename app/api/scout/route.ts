import { randomUUID } from "node:crypto";
import { createClient as createSupabase } from "@supabase/supabase-js";
import { scoutHttpError } from "@/lib/scout/http";
import { EMPTY_REPLY } from "@/lib/scout/recover";
import { reportPortalError, turnCrashedReport } from "@/lib/errors/report";
import { beginScoutJob, clientJobId, errorCode, netlifyBlobStore, newScoutJob, startBackgroundJob } from "@/lib/scout/jobs";
import { openScoutTurn } from "@/lib/scout/turn";
import { scoutPlaybook } from "@/lib/scout/v2/playbook";
import { publicEnv } from "@/lib/supabase/env";
import { createClient as createCookieClient } from "@/lib/supabase/server";
import { withErrorReport } from "@/lib/errors/with-report";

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

async function postHandler(request: Request) {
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
  const record = body && typeof body === "object" ? body as { sessionId?: unknown; clientMsgId?: unknown } : {};
  const sessionId = typeof record.sessionId === "string" ? record.sessionId : "";
  const clientMsgId = typeof record.clientMsgId === "string" ? record.clientMsgId : "";
  const job = { ...newScoutJob(userId), ...(sessionId ? { sessionId } : {}) };
  const outcome = await beginScoutJob({
    store: netlifyBlobStore(),
    userId,
    sessionId,
    jobId,
    job,
    ...(clientMsgId ? { clientMsgId } : {}),
    onFailure: async (stage, err) => {
      await reportPortalError(supabase, turnCrashedReport({ where: `route_start_${stage}`, code: errorCode(err), actAsSession: typeof (body as { actAsSession?: unknown })?.actAsSession === "string" ? (body as { actAsSession: string }).actAsSession : null }));
    },
    start: () => startBackgroundJob({ jobId, accessToken, body }, process.env, fetch, {
      origin: new URL(request.url).origin,
      host: request.headers.get("host"),
    }),
  });
  if (outcome.status === 409) return json(409, { error: "Scout is still replying to your last message." });
  if (outcome.status === 503) return json(503, { error: EMPTY_REPLY, manual: true });
  return json(202, { jobId: clientJobId(outcome, jobId) });
}

export const POST = withErrorReport("scout_post", postHandler, { ignoreStatus: [503] });
