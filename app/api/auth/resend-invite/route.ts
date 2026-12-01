import { forwardResendInvite, resendInviteResponse, takeInviteResend } from "@/lib/auth/resend-invite";
import { RESEND_INVITE_FAILED } from "@/lib/auth/guard";
import { publicEnv } from "@/lib/supabase/env";

export const runtime = "nodejs";

function json(status: number, body: unknown) {
  return Response.json(body, { status });
}

/**
 * Asks the engine to email a fresh invite code.
 * The anon key is the only credential. The engine always answers with a generic 200.
 */
export async function POST(request: Request) {
  let email = "";
  try {
    const body = await request.json() as { email?: unknown };
    email = typeof body.email === "string" ? body.email.trim() : "";
  } catch {
    email = "";
  }
  if (!email.includes("@") || /\s/.test(email)) return json(400, { error: RESEND_INVITE_FAILED });
  if (!takeInviteResend(email)) return json(429, { error: RESEND_INVITE_FAILED });

  const env = publicEnv();
  const forward = await forwardResendInvite({
    email,
    url: process.env.SCOUT_RESEND_INVITE_URL,
    anonKey: env?.anonKey,
  });
  const result = resendInviteResponse({ limited: false, forward });
  return json(result.status, result.body);
}
