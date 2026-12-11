import { createClient as createSupabase } from "@supabase/supabase-js";
import { getMessagesArgs, isScoutSessionId, SCOUT_HISTORY_RPC, scoutHistoryEnabled } from "@/lib/scout/history";
import { scoutHttpError } from "@/lib/scout/http";
import { redactHistoryPayload } from "@/lib/scout/vendor-redact";
import { publicEnv } from "@/lib/supabase/env";
import { createClient as createCookieClient } from "@/lib/supabase/server";
import { withErrorReport } from "@/lib/errors/with-report";

export const runtime = "nodejs";

/** Tells the panel whether to use the sales chat RPCs. Off until the engine has migration 0076. */
export function GET() {
  return Response.json({ enabled: scoutHistoryEnabled() });
}

/** Reads one page of the chat and redacts assistant text before it reaches the browser. */
async function postHandler(request: Request) {
  const env = publicEnv();
  if (!env) return Response.json(scoutHttpError("missing_key").body, { status: 503 });
  const header = request.headers.get("authorization") || "";
  const bearer = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, "").trim() : "";
  const supabase = bearer
    ? createSupabase(env.url, env.anonKey, {
      global: { headers: { Authorization: `Bearer ${bearer}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    : await createCookieClient();
  if (!supabase) return Response.json(scoutHttpError("missing_key").body, { status: 503 });
  const userCall = bearer ? await supabase.auth.getUser(bearer) : await supabase.auth.getUser();
  if (userCall.error || !userCall.data.user) return Response.json(scoutHttpError("unauthorized").body, { status: 401 });
  const body = await request.json().catch(() => null) as { sessionId?: unknown; actAs?: unknown; limit?: unknown; before?: unknown } | null;
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
  if (!isScoutSessionId(sessionId)) return Response.json({ error: "Scout could not find this chat." }, { status: 422 });
  const actAs = typeof body?.actAs === "string" && body.actAs ? body.actAs : null;
  const limit = typeof body?.limit === "number" && body.limit > 0 ? Math.min(50, Math.floor(body.limit)) : 50;
  const before = typeof body?.before === "string" ? body.before : null;
  const loaded = await supabase.schema("sales").rpc(SCOUT_HISTORY_RPC.get, getMessagesArgs(sessionId, actAs, limit, before));
  if (loaded.error) {
    return Response.json({ error: { code: loaded.error.code, message: loaded.error.message, hint: loaded.error.hint } }, { status: 200 });
  }
  return Response.json({ data: redactHistoryPayload(loaded.data) });
}

export const POST = withErrorReport("scout_history", postHandler);
