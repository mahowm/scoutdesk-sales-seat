import assert from "node:assert/strict";
import test from "node:test";
import {
  AAL_WAIT_MESSAGE,
  authRedirect,
  clientAalFailureAction,
  emailCodeError,
  mfaMode,
  pathAfterEmailCode,
  resendCooldownSeconds,
} from "./guard";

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

test("staff without a factor enrol, clients do not see a QR", () => {
  assert.equal(mfaMode({ hasVerifiedFactor: true, nextPath: "/admin" }), "challenge");
  assert.equal(mfaMode({ hasVerifiedFactor: false, nextPath: "/admin" }), "enroll");
  assert.equal(mfaMode({ hasVerifiedFactor: false, nextPath: null }), "optional");
});

test("email code errors stay short", () => {
  assert.match(emailCodeError("Token has expired or is invalid"), /expired/);
  assert.match(emailCodeError("Invalid OTP"), /not right/);
  assert.match(emailCodeError("For security purposes, you can only request this once every 60 seconds"), /Too many attempts/);
  assert.equal(resendCooldownSeconds(1_000, 1_000 + 10_000), 20);
  assert.equal(resendCooldownSeconds(1_000, 1_000 + 40_000), 0);
});
