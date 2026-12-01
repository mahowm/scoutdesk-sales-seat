/** Sign-in assurance. Client routes stay open at aal1. The admin console does not. */

export type Assurance = "aal1" | "aal2" | null;

export const AAL_WAIT_MESSAGE =
  "You're signed in. The seat is still being opened for accounts that use only the email code. Try again shortly.";

export const STAFF_AUTHENTICATOR_PATH = "/mfa?next=/admin";

export function isAalStepUpMessage(message: string | null | undefined): boolean {
  return /aal2|mfa|authenticator/i.test(message ?? "");
}

/** A verified authenticator must be checked. No factor must not bounce back to enrolment. */
export function clientAalFailureAction(input: {
  message: string;
  hasVerifiedFactor: boolean;
}): "challenge" | "wait" | "other" {
  if (!isAalStepUpMessage(input.message)) return "other";
  return input.hasVerifiedFactor ? "challenge" : "wait";
}

export function pathAfterEmailCode(input: { currentLevel: string | null | undefined; hasVerifiedFactor: boolean }): "/" | "/mfa" {
  if (input.currentLevel === "aal2") return "/";
  if (input.hasVerifiedFactor) return "/mfa";
  return "/";
}

export type AccessHint = { totp_required?: boolean; next_step?: string } | null;

/**
 * Staging my_access_status().totp_required. Null means the field is absent
 * (live, before 0070) and the caller should keep the factor check.
 */
export function destinationFromAccess(status: AccessHint): "/" | "/mfa" | "/mfa?next=/admin" | "/ready" | "/signup/profile" | "/signup/request" | null {
  if (!status || typeof status.totp_required !== "boolean") return null;
  if (status.next_step === "contact_opshand") return "/ready";
  if (status.next_step === "set_up_totp") return STAFF_AUTHENTICATOR_PATH;
  if (status.totp_required || status.next_step === "verify_totp") return "/mfa";
  if (status.next_step === "set_up_profile") return "/signup/profile";
  if (status.next_step === "request_access") return "/signup/request";
  if (status.next_step === "wait_for_approval") return "/ready";
  return "/";
}

export function mfaMode(input: { hasVerifiedFactor: boolean; nextPath: string | null }): "challenge" | "enroll" | "optional" {
  if (input.hasVerifiedFactor) return "challenge";
  if (input.nextPath && isAdminPath(input.nextPath)) return "enroll";
  return "optional";
}

export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return null;
  return value;
}

function isAdminPath(path: string): boolean {
  return path === "/admin" || path.startsWith("/admin/");
}

function isApiPath(path: string): boolean {
  return path === "/api" || path.startsWith("/api/");
}

/**
 * Where the proxy should send this request.
 * Null means the request can continue.
 */
export function authRedirect(input: { path: string; aal: Assurance }): string | null {
  const path = input.path.split("?")[0] || "/";
  if (isApiPath(path)) return null;
  const isAuth = path.startsWith("/auth");
  const isLogin = path === "/login";
  const isMfa = path === "/mfa";

  if (!input.aal) {
    if (isAuth || isLogin) return null;
    return "/login";
  }

  if (input.aal === "aal1") {
    if (isLogin) return "/";
    if (isAdminPath(path)) return `${STAFF_AUTHENTICATOR_PATH.split("?")[0]}?next=${encodeURIComponent(path)}`;
    return null;
  }

  if (isLogin || isMfa) return "/";
  return null;
}

export const INVITE_CODE_HINT = "Use the 6-digit code from your ScoutDesk invite email.";
export const EMAIL_NOT_FOUND = "We couldn't find that email. Use the address you were invited with.";
export const RESEND_INVITE_FAILED = "We couldn't send a code just now. Please try again in a minute, or reply to your ScoutDesk invite email and we'll sort it.";

export type CodeNote = "sent" | "resent" | "have";

/** Open the code step only after a code was actually sent, or when the person already has one. */
export function codeStepAfterSend(input: { failure: OtpSendFailure | null; resendOk?: boolean }): "stay" | CodeNote {
  if (input.failure === null) return "sent";
  if (input.failure === "invite" && input.resendOk) return "resent";
  return "stay";
}

export function codeStepMessage(note: CodeNote, email: string): string {
  if (note === "have") return INVITE_CODE_HINT;
  if (note === "resent") return `We've sent a new code to ${email}.`;
  return `We sent a 6-digit code to ${email}.`;
}

export const VERIFY_CODE_TYPES = ["invite", "email", "signup"] as const;

export type OtpSendFailure = "invite" | "missing" | "message";

/** An invited person who is not confirmed yet cannot be sent a new code while sign-ups are off. */
export function otpSendFailure(error: { message?: string | null; code?: string | null }): OtpSendFailure {
  const code = (error.code || "").toLowerCase();
  const lower = (error.message || "").trim().toLowerCase();
  if (
    code === "signup_disabled"
    || /signup_disabled|signups not allowed|not confirmed|unconfirmed|email_not_confirmed/.test(lower)
    || (/exist/.test(lower) && /confirm/.test(lower))
  ) return "invite";
  if (code === "user_not_found" || /user not found|email not found|not registered/.test(lower)) return "missing";
  return "message";
}

export async function verifyEmailCode(
  verify: (type: (typeof VERIFY_CODE_TYPES)[number]) => Promise<{ error: { message: string } | null }>,
): Promise<{ error: { message: string } | null }> {
  let last: { message: string } | null = null;
  for (const type of VERIFY_CODE_TYPES) {
    const result = await verify(type);
    if (!result.error) return { error: null };
    last = result.error;
  }
  return { error: last };
}

export function emailCodeError(message: string | null | undefined): string {
  const text = message?.trim() || "";
  const lower = text.toLowerCase();
  if (!text) return "The code could not be checked.";
  if (/rate|too many|once every|limit/.test(lower)) return "Too many attempts. Wait a minute, then send a new code.";
  if (/expir/.test(lower)) return "That code has expired. Send a new one.";
  if (/invalid|otp|token|not match/.test(lower)) return "That code is not right. Check the email and try again.";
  if (otpSendFailure({ message: text }) === "missing") return EMAIL_NOT_FOUND;
  return text;
}

export const RESEND_COOLDOWN_SECONDS = 30;

export function resendCooldownSeconds(sentAt: number, now: number): number {
  const left = RESEND_COOLDOWN_SECONDS - Math.floor((now - sentAt) / 1000);
  return left > 0 ? left : 0;
}
