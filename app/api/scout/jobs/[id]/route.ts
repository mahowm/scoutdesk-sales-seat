import { createClient as createSupabase } from "@supabase/supabase-js";
import { scoutHttpError } from "@/lib/scout/http";
import { cancelScoutJob, netlifyBlobStore, readScoutJob, scoutJobResponse } from "@/lib/scout/jobs";
import { publicEnv } from "@/lib/supabase/env";
import { createClient as createCookieClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

function json(status: number, body: unknown) {
  return Response.json(body, { status });
}

/** The caller can read only their own job. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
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

  const { id } = await context.params;
  if (!id || !/^[\w-]+$/.test(id)) return json(404, { error: "That conversation could not be found." });
  try {
    const job = await readScoutJob(netlifyBlobStore(), userId, id);
    if (!job) return json(404, { error: "That conversation could not be found." });
    return json(200, scoutJobResponse(job));
  } catch {
    return json(503, { error: "Scout could not reply just now. You can fill in the form instead.", manual: true });
  }
}

/** The client started a new chat. The running turn must not write into the old one. */
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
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
  const { id } = await context.params;
  if (!id || !/^[\w-]+$/.test(id)) return json(404, { error: "That conversation could not be found." });
  try {
    const cancelled = await cancelScoutJob(netlifyBlobStore(), userId, id);
    if (!cancelled) return json(404, { error: "That conversation could not be found." });
    return json(200, { cancelled: true });
  } catch {
    return json(503, { error: "Scout could not reply just now. You can fill in the form instead.", manual: true });
  }
}
