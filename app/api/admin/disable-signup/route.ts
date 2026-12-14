import { createClient as createSupabase } from "@supabase/supabase-js";
import { disableClientSignup } from "@/lib/admin/disable-signup";
import { scoutHttpError } from "@/lib/scout/http";
import { publicEnv } from "@/lib/supabase/env";
import { createClient as createCookieClient } from "@/lib/supabase/server";
import { withErrorReport } from "@/lib/errors/with-report";

export const runtime = "nodejs";

/** Staff turn sign-up off. The RPC name stays on the server. */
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
  if (userCall.error || !userCall.data.user) return Response.json(scoutHttpError("unauthorized_plain").body, { status: 401 });
  const body = await request.json().catch(() => null) as { clientId?: unknown; note?: unknown } | null;
  const clientId = typeof body?.clientId === "string" ? body.clientId.trim() : "";
  const note = typeof body?.note === "string" ? body.note : "";
  if (!clientId) return Response.json({ error: "Sign-up was not disabled." }, { status: 422 });
  try {
    const result = await disableClientSignup(supabase, { clientId, note });
    return Response.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Sign-up was not disabled.";
    return Response.json({ error: message }, { status: 400 });
  }
}

export const POST = withErrorReport("admin_disable_signup", postHandler);
