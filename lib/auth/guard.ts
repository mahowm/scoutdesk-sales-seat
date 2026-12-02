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

function isPlatformPath(path: string): boolean {
  return path === "/.netlify" || path.startsWith("/.netlify/") || path.startsWith("/_next/");
}

/** The manifest, worker, and icons must load before a session exists. */
function isInstallAsset(path: string): boolean {
  return path === "/sw.js"
    || path === "/pwa-policy.js"
    || path === "/manifest.webmanifest"
    || path === "/apple-touch-icon.png"
    || path.startsWith("/icons/");
}

/**
 * Where the proxy should send this request.
 * Null means the request can continue.
 */
export function authRedirect(input: { path: string; aal: Assurance }): string | null {
  const path = input.path.split("?")[0] || "/";
  if (isApiPath(path) || isPlatformPath(path) || isInstallAsset(path)) return null;
  const isAuth = path.startsWith("/auth");
  const isLogin = path === "/login";
  const isMfa = path === "/mfa";

  if (!input.aal) {
    // / is the Site URL. Invite links land here with a hash the server cannot see.
    // Bouncing to /login first drops that hash, so the page must load and adopt the session.
    if (isAuth || isLogin || path === "/") return null;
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
export const RESEND_INVITE_SENT = "If that address has a ScoutDesk invite, a new code is on its way. Check your email (and spam).";
export const NEWEST_CODE = "Use the newest code we sent. The previous one stops working.";
export const CODE_BOX_FOOTER = "Your code lasts 1 hour. Asking for a new one cancels the old one.";
export const CODE_ALREADY_USED = "That code has already been used (perhaps from the link in your email) or a newer one replaced it.";

export function sendNewCodeLabel(cooldownSeconds: number): string {
  if (cooldownSeconds > 0) return `Send a new code (available in ${cooldownSeconds}s)`;
  return "Send a new code";
}

/** Expired and invalid codes are the ones an invite link may already have used. */
export function rejectedCodeMayBeUsed(message: string | null | undefined): boolean {
  const lower = (message || "").toLowerCase();
  return /expir|invalid|otp|token|not match/.test(lower);
}

export function afterRejectedCode(input: { message: string | null | undefined; hasSession: boolean }): "continue" | "used" | "other" {
  if (!rejectedCodeMayBeUsed(input.message)) return "other";
  return input.hasSession ? "continue" : "used";
}

export type CodeNote = "sent" | "resent" | "have";

/** Open the code step only after a code was actually sent, or when the person already has one. */
export function codeStepAfterSend(input: { failure: OtpSendFailure | null; resendOk?: boolean }): "stay" | CodeNote {
  if (input.failure === null) return "sent";
  if (input.failure === "invite" && input.resendOk) return "resent";
  return "stay";
}

export function codeStepMessage(note: CodeNote, email: string): string {
  if (note === "have") return `${INVITE_CODE_HINT} ${NEWEST_CODE}`;
  if (note === "resent") return `${RESEND_INVITE_SENT} ${NEWEST_CODE}`;
  return `We sent a 6-digit code to ${email}. ${NEWEST_CODE}`;
}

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

export const RESEND_COOLDOWN_SECONDS = 60;

export function resendCooldownSeconds(sentAt: number, now: number): number {
  const left = RESEND_COOLDOWN_SECONDS - Math.floor((now - sentAt) / 1000);
  return left > 0 ? left : 0;
}
