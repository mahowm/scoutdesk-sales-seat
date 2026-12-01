import { RESEND_INVITE_FAILED } from "@/lib/auth/guard";
import { scoutLimits, sharedLimiter } from "@/lib/scout/limiter";

export type ResendForward = "ok" | "unset" | "failed";

/** Forwards the email to the engine function with the anon key. No service role. */
export async function forwardResendInvite(input: {
  email: string;
  url?: string;
  anonKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<ResendForward> {
  const url = input.url?.trim();
  const anonKey = input.anonKey?.trim();
  if (!url || !anonKey) return "unset";
  try {
    const response = await (input.fetchImpl ?? fetch)(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${anonKey}`,
        apikey: anonKey,
      },
      body: JSON.stringify({ email: input.email }),
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok ? "ok" : "failed";
  } catch {
    return "failed";
  }
}

export function resendInviteResponse(input: { limited: boolean; forward: ResendForward }): { status: number; body: { ok?: true; error?: string } } {
  if (input.limited) return { status: 429, body: { error: RESEND_INVITE_FAILED } };
  if (input.forward !== "ok") return { status: 503, body: { error: RESEND_INVITE_FAILED } };
  return { status: 200, body: { ok: true } };
}

export function takeInviteResend(email: string, env: Record<string, string | undefined> = process.env): boolean {
  const limits = scoutLimits(env);
  return sharedLimiter(limits).take(`invite:${email.trim().toLowerCase()}`).ok;
}
