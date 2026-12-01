import assert from "node:assert/strict";
import test from "node:test";
import { forwardResendInvite, resendInviteResponse, takeInviteResend } from "./resend-invite";
import {
  AAL_WAIT_MESSAGE,
  authRedirect,
  clientAalFailureAction,
  EMAIL_NOT_FOUND,
  emailCodeError,
  codeStepAfterSend,
  codeStepMessage,
  INVITE_CODE_HINT,
  otpSendFailure,
  RESEND_INVITE_FAILED,
  verifyEmailCode,
  mfaMode,
  destinationFromAccess,
  pathAfterEmailCode,
  resendCooldownSeconds,
} from "./guard";

test("API routes skip the auth redirect so the handler can return JSON", () => {
  assert.equal(authRedirect({ path: "/api/scout", aal: null }), null);
  assert.equal(authRedirect({ path: "/api/scout?x=1", aal: null }), null);
  assert.equal(authRedirect({ path: "/api/other", aal: null }), null);
  assert.equal(authRedirect({ path: "/api/scout", aal: "aal1" }), null);
  assert.equal(authRedirect({ path: "/api/scout", aal: "aal2" }), null);
  assert.equal(authRedirect({ path: "/today", aal: null }), "/login");
});

test("anonymous visitors can open login and the auth callback only", () => {
  assert.equal(authRedirect({ path: "/login", aal: null }), null);
  assert.equal(authRedirect({ path: "/auth/callback", aal: null }), null);
  assert.equal(authRedirect({ path: "/today", aal: null }), "/login");
  assert.equal(authRedirect({ path: "/admin", aal: null }), "/login");
});

test("aal1 can use the client seat and must step up for the admin console", () => {
  assert.equal(authRedirect({ path: "/today", aal: "aal1" }), null);
  assert.equal(authRedirect({ path: "/leads/abc", aal: "aal1" }), null);
  assert.equal(authRedirect({ path: "/sequences", aal: "aal1" }), null);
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
  assert.match(source, /verifyEmailCode/);
  assert.match(source, /Enter a code I've already received/);
  assert.equal(source.includes("I already have a code"), false);
  assert.match(source, /codeStepMessage/);
  assert.match(source, /\/api\/auth\/resend-invite/);
  assert.match(source, /New to ScoutDesk\?/);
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
  assert.equal(codeStepMessage("resent", "ada@example.com"), "We've sent a new code to ada@example.com.");
  assert.equal(codeStepMessage("have", "ada@example.com"), INVITE_CODE_HINT);
  assert.equal(codeStepMessage("sent", "ada@example.com"), "We sent a 6-digit code to ada@example.com.");
  assert.equal(EMAIL_NOT_FOUND.includes("couldn't find that email"), true);
  assert.match(RESEND_INVITE_FAILED, /couldn't send a code just now/);
  assert.equal(emailCodeError("User not found"), EMAIL_NOT_FOUND);
});

test("resend invite uses only the anon key and stays quiet when it cannot send", async () => {
  let called = false;
  const unset = await forwardResendInvite({ email: "ada@example.com", fetchImpl: async () => { called = true; return new Response(null, { status: 200 }); } });
  assert.equal(unset, "unset");
  assert.equal(called, false);
  let auth = "";
  let body = "";
  const ok = await forwardResendInvite({
    email: "ada@example.com",
    url: "https://engine.example/resend",
    anonKey: "anon-key",
    fetchImpl: async (_url, init) => {
      auth = String((init?.headers as Record<string, string>).authorization);
      body = String(init?.body);
      return new Response("{}", { status: 200 });
    },
  });
  assert.equal(ok, "ok");
  assert.equal(auth, "Bearer anon-key");
  assert.equal(body, JSON.stringify({ email: "ada@example.com" }));
  const failed = await forwardResendInvite({
    email: "ada@example.com",
    url: "https://engine.example/resend",
    anonKey: "anon-key",
    fetchImpl: async () => new Response("no", { status: 500 }),
  });
  assert.equal(failed, "failed");
  assert.equal(resendInviteResponse({ limited: false, forward: "unset" }).body.error, RESEND_INVITE_FAILED);
  assert.equal(resendInviteResponse({ limited: true, forward: "ok" }).status, 429);
  assert.equal(resendInviteResponse({ limited: false, forward: "ok" }).status, 200);
  assert.equal(takeInviteResend("Ada@Example.com", { SCOUT_RATE_PER_HOUR: "1", SCOUT_RATE_PER_DAY: "1" }), true);
  assert.equal(takeInviteResend("ada@example.com", { SCOUT_RATE_PER_HOUR: "1", SCOUT_RATE_PER_DAY: "1" }), false);
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(new URL("../../app/api/auth/resend-invite/route.ts", import.meta.url), "utf8");
  assert.equal(route.toLowerCase().includes("service_role"), false);
  assert.equal(route.includes("SUPABASE_SERVICE_ROLE_KEY"), false);
});

test("a code is checked as an invite, then an email code, then a signup code", async () => {
  const tried: string[] = [];
  const done = await verifyEmailCode(async (type) => {
    tried.push(type);
    return { error: type === "signup" ? null : { message: "invalid" } };
  });
  assert.deepEqual(tried, ["invite", "email", "signup"]);
  assert.equal(done.error, null);
  const stopped = await verifyEmailCode(async (type) => {
    if (type === "email") return { error: null };
    return { error: { message: "no" } };
  });
  assert.equal(stopped.error, null);
});

test("email code errors stay short", () => {
  assert.match(emailCodeError("Token has expired or is invalid"), /expired/);
  assert.match(emailCodeError("Invalid OTP"), /not right/);
  assert.match(emailCodeError("For security purposes, you can only request this once every 60 seconds"), /Too many attempts/);
  assert.equal(resendCooldownSeconds(1_000, 1_000 + 10_000), 20);
  assert.equal(resendCooldownSeconds(1_000, 1_000 + 40_000), 0);
});
