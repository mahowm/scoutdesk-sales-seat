import { createClient as createSupabase } from "@supabase/supabase-js";
import { scoutHttpError } from "@/lib/scout/http";
import { encodePing, encodeSse } from "@/lib/scout/sse";
import { finishScoutTurn, openScoutTurn } from "@/lib/scout/turn";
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

  const opened = await openScoutTurn({ supabase, userId, body });
  if ("status" in opened) return json(opened.status, opened.body);

  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream({
    start(controller) {
      const write = (chunk: string) => controller.enqueue(encoder.encode(chunk));
      write(encodePing());
      timer = setInterval(() => write(encodePing()), 8000);
      finishScoutTurn(opened, {
        onText: (text) => write(encodeSse("delta", { text })),
      }).then((result) => {
        write(encodeSse(result.status === 200 ? "done" : "error", result.body));
        if (timer) clearInterval(timer);
        controller.close();
      }).catch(() => {
        write(encodeSse("error", { error: "Scout could not reply just now. You can fill in the form instead.", manual: true }));
        if (timer) clearInterval(timer);
        controller.close();
      });
    },
    cancel() {
      if (timer) clearInterval(timer);
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
