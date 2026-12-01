import { createClient as createSupabase } from "@supabase/supabase-js";
import { callRequestEnabled, REQUEST_CALL_RPC, requestCallArgs, requestCallOutcome } from "@/lib/scout/call-request";
import { scoutHttpError } from "@/lib/scout/http";
import { publicEnv } from "@/lib/supabase/env";
import { createClient as createCookieClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

function json(status: number, body: unknown) {
  return Response.json(body, { status });
}

export function GET() {
  return json(200, { enabled: callRequestEnabled() });
}

/** Calls sales.request_call only when SCOUT_CALL_REQUEST_ENABLED is on. */
export async function POST(request: Request) {
  if (!callRequestEnabled()) return json(404, { ok: false, message: "Call requests are not available." });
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
  if (userCall.error || !userCall.data.user?.id) return json(401, scoutHttpError("unauthorized").body);

  let phone = "";
  let preferredTime = "";
  let note: string | null = null;
  try {
    const body = await request.json() as { phone?: unknown; preferredTime?: unknown; note?: unknown };
    phone = typeof body.phone === "string" ? body.phone : "";
    preferredTime = typeof body.preferredTime === "string" ? body.preferredTime : "";
    note = typeof body.note === "string" ? body.note : null;
  } catch {
    return json(400, { ok: false, message: "That request was not sent." });
  }
  if (!phone.trim() || preferredTime.trim().length < 2) return json(400, { ok: false, message: "Add a number and a preferred time." });

  const { data, error } = await supabase.schema("sales").rpc(REQUEST_CALL_RPC, requestCallArgs({ phone, preferredTime, note }));
  const outcome = requestCallOutcome({ error, data });
  return json(outcome.ok ? 200 : 422, { ok: outcome.ok, message: outcome.message });
}
