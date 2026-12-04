import assert from "node:assert/strict";
import test from "node:test";
import { forwardResendInvite, resendInviteOrigin, resendInviteResponse, takeInviteResend } from "./resend-invite";
import {
  AAL_WAIT_MESSAGE,
  authRedirect,
  clientAalFailureAction,
  EMAIL_NOT_FOUND,
  emailCodeError,
  afterRejectedCode,
  codeStepAfterSend,
  codeStepMessage,
  CODE_ALREADY_USED,
  CODE_BOX_FOOTER,
  INVITE_CODE_HINT,
  NEWEST_CODE,
  sendNewCodeLabel,
  otpSendFailure,
  RESEND_INVITE_FAILED,
  RESEND_INVITE_SENT,
  mfaMode,
  destinationFromAccess,
  pathAfterEmailCode,
  resendCooldownSeconds,
} from "./guard";

test("API routes skip the auth redirect so the handler can return JSON", async () => {
  assert.equal(authRedirect({ path: "/api/scout", aal: null }), null);
  assert.equal(authRedirect({ path: "/api/scout?x=1", aal: null }), null);
  assert.equal(authRedirect({ path: "/api/other", aal: null }), null);
  assert.equal(authRedirect({ path: "/api/scout", aal: "aal1" }), null);
  assert.equal(authRedirect({ path: "/api/scout", aal: "aal2" }), null);
  assert.equal(authRedirect({ path: "/today", aal: null }), "/login");
  assert.equal(authRedirect({ path: "/.netlify/functions/scout-turn-background", aal: null }), null);
  assert.equal(authRedirect({ path: "/.netlify/functions/scout-turn-background", aal: "aal1" }), null);
  assert.equal(authRedirect({ path: "/_next/static/chunk.js", aal: null }), null);
  assert.equal(authRedirect({ path: "/manifest.webmanifest", aal: null }), null);
  assert.equal(authRedirect({ path: "/sw.js", aal: null }), null);
  assert.equal(authRedirect({ path: "/pwa-policy.js", aal: null }), null);
  assert.equal(authRedirect({ path: "/icons/icon-192.png", aal: null }), null);
  assert.equal(authRedirect({ path: "/_next/image", aal: null }), null);
  const { readFile } = await import("node:fs/promises");
  const proxy = await readFile(new URL("../../proxy.ts", import.meta.url), "utf8");
  assert.match(proxy, /\\.netlify\//);
  assert.match(proxy, /_next\//);
});

test("anonymous visitors can open login, the email landing, and the auth callback", () => {
  assert.equal(authRedirect({ path: "/login", aal: null }), null);
  assert.equal(authRedirect({ path: "/", aal: null }), null);
  assert.equal(authRedirect({ path: "/auth/callback", aal: null }), null);
  assert.equal(authRedirect({ path: "/today", aal: null }), "/login");
  assert.equal(authRedirect({ path: "/admin", aal: null }), "/login");
});

test("aal1 can use the client seat and must step up for the admin console", () => {
  assert.equal(authRedirect({ path: "/today", aal: "aal1" }), null);
  assert.equal(authRedirect({ path: "/leads/abc", aal: "aal1" }), null);
  assert.equal(authRedirect({ path: "/sequences", aal: "aal1" }), null);
  assert.equal(authRedirect({ path: "/lead-pipelines", aal: "aal1" }), null);
  assert.equal(authRedirect({ path: "/lead-pipelines/SEQ-1", aal: "aal1" }), null);
  assert.equal(authRedirect({ path: "/preferences", aal: "aal1" }), null);
  assert.equal(authRedirect({ path: "/mfa", aal: "aal1" }), null);
  assert.equal(authRedirect({ path: "/login", aal: "aal1" }), "/");
  assert.equal(authRedirect({ path: "/admin", aal: "aal1" }), "/mfa?next=%2Fadmin");
  assert.equal(authRedirect({ path: "/admin/users", aal: "aal1" }), "/mfa?next=%2Fadmin%2Fusers");
});

test("aal2 leaves the login and authenticator screens", () => {
  assert.equal(authRedirect({ path: "/login", aal: "aal2" }), "/");
  assert.equal(authRedirect({ path: "/mfa", aal: "aal2" }), "/");
  assert.equal(authRedirect({ path: "/admin/review", aal: "aal2" }), null);
  assert.equal(authRedirect({ path: "/today", aal: "aal2" }), null);
});

test("an aal1 client call does not loop into enrolment when no factor exists", () => {
  assert.equal(clientAalFailureAction({ message: "aal2 required", hasVerifiedFactor: false }), "wait");
  assert.equal(clientAalFailureAction({ message: "mfa required", hasVerifiedFactor: true }), "challenge");
  assert.equal(clientAalFailureAction({ message: "lead not found", hasVerifiedFactor: false }), "other");
  assert.match(AAL_WAIT_MESSAGE, /email code/);
});

test("email code sign-in steps up only when an authenticator is already enrolled", () => {
  assert.equal(pathAfterEmailCode({ currentLevel: "aal1", hasVerifiedFactor: false }), "/");
  assert.equal(pathAfterEmailCode({ currentLevel: "aal1", hasVerifiedFactor: true }), "/mfa");
  assert.equal(pathAfterEmailCode({ currentLevel: "aal2", hasVerifiedFactor: true }), "/");
});

test("totp_required from my_access_status overrides the factor guess, and its absence falls back", () => {
  assert.equal(destinationFromAccess(null), null);
  assert.equal(destinationFromAccess({ next_step: "open_desk" }), null);
  assert.equal(destinationFromAccess({ totp_required: false, next_step: "open_desk" }), "/");
  assert.equal(destinationFromAccess({ totp_required: false, next_step: "contact_opshand" }), "/ready");
  assert.equal(destinationFromAccess({ totp_required: true, next_step: "verify_totp" }), "/mfa");
  assert.equal(destinationFromAccess({ totp_required: true, next_step: "set_up_totp" }), "/mfa?next=/admin");
});

test("the login screen is email-code only", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../../app/login/page.tsx", import.meta.url), "utf8");
  assert.match(source, /signInWithOtp/);
  assert.equal(source.includes("signInWithPassword"), false);
  assert.equal(source.includes('type="password"'), false);
  assert.equal(source.includes("shouldCreateUser: false"), true);
  assert.match(source, /type: "email"/);
  assert.equal(source.includes("verifyEmailCode"), false);
  assert.equal(source.includes('type: "invite"'), false);
  assert.equal(source.includes('type: "signup"'), false);
  assert.match(source, /Enter a code I've already received/);
  assert.equal(source.includes("I already have a code"), false);
  assert.match(source, /codeStepMessage/);
  assert.match(source, /sendNewCodeLabel/);
  assert.match(source, /CODE_BOX_FOOTER/);
  assert.match(source, /getSession/);
  assert.match(source, /afterRejectedCode/);
  assert.equal(source.includes("Resend code in"), false);
  assert.equal(source.includes("few minutes"), false);
  assert.match(source, /\/api\/auth\/resend-invite/);
  assert.match(source, /New to \{BRAND_NAME\}\?/);
  assert.match(source, />Get started</);
  assert.match(source, /href="https:\/\/scoutdesk\.co\.uk\/#offer"/);
  assert.equal(source.includes('target="_blank"'), false);
});

test("staff without a factor enrol, clients do not see a QR", () => {
  assert.equal(mfaMode({ hasVerifiedFactor: true, nextPath: "/admin" }), "challenge");
  assert.equal(mfaMode({ hasVerifiedFactor: false, nextPath: "/admin" }), "enroll");
  assert.equal(mfaMode({ hasVerifiedFactor: false, nextPath: null }), "optional");
});

test("signup_disabled does not open the code step until a new code is actually sent", () => {
  assert.equal(otpSendFailure({ code: "signup_disabled", message: "Signups not allowed for this instance" }), "invite");
  assert.equal(otpSendFailure({ message: "User not found" }), "missing");
  assert.equal(codeStepAfterSend({ failure: "invite", resendOk: false }), "stay");
  assert.equal(codeStepAfterSend({ failure: "invite", resendOk: true }), "resent");
  assert.equal(codeStepAfterSend({ failure: null }), "sent");
  assert.equal(codeStepAfterSend({ failure: "missing" }), "stay");
  assert.equal(codeStepMessage("resent", "ada@example.com"), `${INVITE_CODE_HINT} ${RESEND_INVITE_SENT} ${NEWEST_CODE}`);
  assert.match(codeStepMessage("resent", "ada@example.com"), /Enter the 6-digit code we emailed you/);
  assert.match(codeStepMessage("resent", "ada@example.com"), /new code is on its way/);
  assert.match(codeStepMessage("resent", "ada@example.com"), /newest code we sent/);
  assert.equal(codeStepMessage("have", "ada@example.com"), INVITE_CODE_HINT);
  assert.match(codeStepMessage("sent", "ada@example.com"), /Enter the 6-digit code we emailed you/);
  assert.match(codeStepMessage("sent", "ada@example.com"), /We sent it to ada@example.com/);
  assert.equal(EMAIL_NOT_FOUND.includes("couldn't find that email"), true);
  assert.match(RESEND_INVITE_FAILED, /couldn't send a code just now/);
  assert.equal(emailCodeError("User not found"), EMAIL_NOT_FOUND);
});

test("resend invite sends the email and the public origin, and no auth header", async () => {
  let called = false;
  const unset = await forwardResendInvite({ email: "ada@example.com", origin: "https://app.scoutdesk.co.uk", fetchImpl: async () => { called = true; return Response.json({ ok: true }); } });
  assert.equal(unset, "unset");
  assert.equal(called, false);
  const noOrigin = await forwardResendInvite({ email: "ada@example.com", url: "https://engine.example/resend", fetchImpl: async () => { called = true; return Response.json({ ok: true }); } });
  assert.equal(noOrigin, "failed");
  assert.equal(called, false);
  let headers: Record<string, string> = {};
  let body = "";
  const ok = await forwardResendInvite({
    email: "ada@example.com",
    url: "https://cwjfwoepwuqyusumwfqn.supabase.co/functions/v1/resend-invite",
    origin: "https://app.scoutdesk.co.uk",
    fetchImpl: async (_url, init) => {
      headers = init?.headers as Record<string, string>;
      body = String(init?.body);
      return Response.json({ ok: true, status: "received", message: "If that address has an invite, a code is on its way." });
    },
  });
  assert.equal(ok, "ok");
  assert.equal(headers.origin, "https://app.scoutdesk.co.uk");
  assert.equal(headers["content-type"], "application/json");
  assert.equal(headers.authorization, undefined);
  assert.equal(headers.apikey, undefined);
  assert.equal(JSON.stringify(headers).toLowerCase().includes("turnstile"), false);
  assert.equal(body, JSON.stringify({ email: "ada@example.com" }));
  assert.equal(Buffer.byteLength(body) <= 4096, true);
  const refused = await forwardResendInvite({
    email: "ada@example.com",
    url: "https://engine.example/resend",
    origin: "https://app.scoutdesk.co.uk",
    fetchImpl: async () => Response.json({ error: "origin_not_allowed" }, { status: 403 }),
  });
  assert.equal(refused, "failed");
  assert.equal(resendInviteOrigin({ siteUrl: "https://app.scoutdesk.co.uk/", origin: "https://preview.example" }), "https://app.scoutdesk.co.uk");
  assert.equal(resendInviteOrigin({ siteUrl: "http://localhost:3000", origin: "https://deploy-preview.netlify.app" }), "https://deploy-preview.netlify.app");
  assert.equal(resendInviteOrigin({ host: "app.scoutdesk.co.uk", proto: "https" }), "https://app.scoutdesk.co.uk");
  assert.equal(resendInviteResponse({ limited: false, forward: "unset" }).body.error, RESEND_INVITE_FAILED);
  assert.equal(resendInviteResponse({ limited: true, forward: "ok" }).status, 429);
  assert.equal(resendInviteResponse({ limited: false, forward: "ok" }).status, 200);
  const emailHits = new Map<string, number[]>();
  const ipHits = new Map<string, number[]>();
  const now = 1_700_000_000_000;
  assert.equal(takeInviteResend({ email: "Ada@Example.com", ip: "1.1.1.1", now, emailHits, ipHits }), true);
  assert.equal(takeInviteResend({ email: "ada@example.com", ip: "1.1.1.1", now: now + 30_000, emailHits, ipHits }), false);
  assert.equal(takeInviteResend({ email: "ada@example.com", ip: "1.1.1.1", now: now + 60_000, emailHits, ipHits }), true);
  assert.equal(takeInviteResend({ email: "ada@example.com", ip: "1.1.1.1", now: now + 120_000, emailHits, ipHits }), true);
  assert.equal(takeInviteResend({ email: "ada@example.com", ip: "1.1.1.1", now: now + 180_000, emailHits, ipHits }), false);
  const busyIp = new Map<string, number[]>();
  for (let i = 0; i < 20; i += 1) {
    assert.equal(takeInviteResend({ email: `person${i}@example.com`, ip: "2.2.2.2", now: now + i * 60_000, ipHits: busyIp }), true);
  }
  assert.equal(takeInviteResend({ email: "extra@example.com", ip: "2.2.2.2", now: now + 21 * 60_000, ipHits: busyIp }), false);
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(new URL("../../app/api/auth/resend-invite/route.ts", import.meta.url), "utf8");
  assert.equal(route.toLowerCase().includes("service_role"), false);
  assert.equal(route.includes("SUPABASE_SERVICE_ROLE_KEY"), false);
  assert.equal(route.includes("authorization"), false);
  assert.equal(route.toLowerCase().includes("turnstile"), false);
  assert.match(route, /resendInviteOrigin/);
});

test("a used code continues when the email link already signed them in", () => {
  assert.equal(afterRejectedCode({ message: "Token has expired or is invalid", hasSession: true }), "continue");
  assert.equal(afterRejectedCode({ message: "Invalid OTP", hasSession: false }), "used");
  assert.equal(afterRejectedCode({ message: "For security purposes, you can only request this once every 60 seconds", hasSession: false }), "other");
  assert.equal(CODE_ALREADY_USED, "That code has already been used (perhaps from the link in your email) or a newer one replaced it.");
  assert.equal(CODE_BOX_FOOTER, "Your code lasts 1 hour. Asking for a new one cancels the old one.");
  assert.equal(sendNewCodeLabel(12), "Send a new code (available in 12s)");
  assert.equal(sendNewCodeLabel(0), "Send a new code");
});

test("email code errors stay short", () => {
  assert.match(emailCodeError("Token has expired or is invalid"), /expired/);
  assert.match(emailCodeError("Invalid OTP"), /not right/);
  assert.match(emailCodeError("For security purposes, you can only request this once every 60 seconds"), /Too many attempts/);
  assert.equal(resendCooldownSeconds(1_000, 1_000 + 10_000), 50);
  assert.equal(resendCooldownSeconds(1_000, 1_000 + 70_000), 0);
});
