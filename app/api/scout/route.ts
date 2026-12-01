import { createClient as createSupabase } from "@supabase/supabase-js";
import { scoutHttpError } from "@/lib/scout/http";
import { runScoutTurn } from "@/lib/scout/turn";
import { publicEnv } from "@/lib/supabase/env";
import { createClient as createCookieClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 60;

function json(status: number, body: unknown) {
  return Response.json(body, { status });
}

/**
 * Scout chat. The caller's access token is checked with the anon key.
 * The model key stays in server env and is never sent to the browser.
 */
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

  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const result = await runScoutTurn({ supabase, userId, body });
  return json(result.status, result.body);
}
