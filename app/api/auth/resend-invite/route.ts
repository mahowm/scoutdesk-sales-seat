import { clientIp, forwardResendInvite, RESEND_BODY_MAX_BYTES, resendInviteOrigin, resendInviteResponse, takeInviteResend } from "@/lib/auth/resend-invite";
import { RESEND_INVITE_FAILED } from "@/lib/auth/guard";
import { withErrorReport } from "@/lib/errors/with-report";

export const runtime = "nodejs";

function json(status: number, body: unknown) {
  return Response.json(body, { status });
}

/**
 * Asks the engine to email a fresh invite code.
 * No auth header. The engine checks Origin and always answers 200 when it accepts the call.
 */
async function postHandler(request: Request) {
  const raw = await request.text();
  if (Buffer.byteLength(raw) > RESEND_BODY_MAX_BYTES) return json(413, { error: RESEND_INVITE_FAILED });
  let email = "";
  try {
    const body = JSON.parse(raw) as { email?: unknown };
    email = typeof body.email === "string" ? body.email.trim() : "";
  } catch {
    email = "";
  }
  if (!email.includes("@") || /\s/.test(email) || email.length > 320) return json(400, { error: RESEND_INVITE_FAILED });
  if (!takeInviteResend({ email, ip: clientIp(request) })) return json(429, { error: RESEND_INVITE_FAILED });

  const forward = await forwardResendInvite({
    email,
    url: process.env.SCOUT_RESEND_INVITE_URL,
    origin: resendInviteOrigin({
      siteUrl: process.env.NEXT_PUBLIC_SITE_URL,
      origin: request.headers.get("origin"),
      forwardedHost: request.headers.get("x-forwarded-host"),
      host: request.headers.get("host"),
      proto: request.headers.get("x-forwarded-proto"),
    }),
  });
  const result = resendInviteResponse({ limited: false, forward });
  return json(result.status, result.body);
}

export const POST = withErrorReport("auth_resend_invite", postHandler);
