import { createClient as createSupabase } from "@supabase/supabase-js";
import { callRequestEnabled, callRequestFieldIssue, REQUEST_CALL_RPC, requestCallArgs, requestCallOutcome } from "@/lib/scout/call-request";
import { scoutHttpError } from "@/lib/scout/http";
import { publicEnv } from "@/lib/supabase/env";
import { createClient as createCookieClient } from "@/lib/supabase/server";
import { withErrorReport } from "@/lib/errors/with-report";

export const runtime = "nodejs";

function json(status: number, body: unknown) {
  return Response.json(body, { status });
}

export function GET() {
  return json(200, { enabled: callRequestEnabled() });
}

/** Calls sales.request_call only when SCOUT_CALL_REQUEST_ENABLED is on. */
async function postHandler(request: Request) {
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
  let clientId: string | null = null;
  try {
    const body = await request.json() as { phone?: unknown; preferredTime?: unknown; note?: unknown; clientId?: unknown };
    phone = typeof body.phone === "string" ? body.phone : "";
    preferredTime = typeof body.preferredTime === "string" ? body.preferredTime : "";
    note = typeof body.note === "string" ? body.note : null;
    clientId = typeof body.clientId === "string" ? body.clientId : null;
  } catch {
    return json(400, { ok: false, message: "That request was not sent." });
  }
  const issues = callRequestFieldIssue({ phone, preferredTime, note });
  if (issues.phone || issues.time || issues.note) {
    const field = issues.phone ? "phone" : issues.note ? "note" : "time";
    return json(400, { ok: false, field, message: issues[field] });
  }

  const profile = await supabase.schema("sales").rpc("get_my_profile", {});
  const memberships = Array.isArray((profile.data as { memberships?: unknown } | null)?.memberships)
    ? ((profile.data as { memberships: { client_id?: string }[] }).memberships)
    : [];
  const ids = memberships.map((item) => item.client_id).filter((id): id is string => Boolean(id));
  const chosen = ids.length > 1 && clientId && ids.includes(clientId) ? clientId : ids.length > 1 ? ids[0] : null;

  const { data, error } = await supabase.schema("sales").rpc(REQUEST_CALL_RPC, requestCallArgs({ phone, preferredTime, note, clientId: chosen }));
  const outcome = requestCallOutcome({
    error: error ? { message: error.message, code: error.code, hint: error.hint } : null,
    data,
  });
  const status = error?.code === "PT429" ? 429 : outcome.ok ? 200 : 422;
  return json(status, { ok: outcome.ok, field: outcome.field, message: outcome.message });
}

export const POST = withErrorReport("scout_call_request", postHandler);
