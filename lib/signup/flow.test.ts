import assert from "node:assert/strict";
import test from "node:test";
import { isMissingRpc, parseMyAccess } from "./api";
import {
  approveSignupArgs,
  banChecklist,
  canResendInvite,
  captchaSiteKey,
  inviteNotice,
  invitedLabel,
  isSelfSignup,
  isSignupAlert,
  isWebsiteBooking,
  loginErrorText,
  matchSignupClient,
  routeForNextStep,
  safeFormReset,
  signupChoiceError,
  signupCompanyName,
  signupDashboard,
  suspensionNoteError,
} from "./flow";

test("the login page never shows Signups not allowed", () => {
  assert.equal(loginErrorText("Signups not allowed"), null);
  assert.equal(loginErrorText("Email rate limit exceeded"), "Email rate limit exceeded");
});

test("sign-up routing follows next_step", () => {
  assert.equal(routeForNextStep("set_up_profile"), "/signup/profile");
  assert.equal(routeForNextStep("request_access"), "/signup/request");
  assert.equal(routeForNextStep("set_up_totp"), "/mfa");
  assert.equal(routeForNextStep("verify_totp"), "/mfa");
  assert.equal(routeForNextStep("wait_for_approval"), "/ready");
  assert.equal(routeForNextStep("contact_opshand"), "/ready");
  assert.equal(routeForNextStep("open_desk"), null);
  assert.equal(routeForNextStep(null), null);
  assert.equal(parseMyAccess({ status: "pending", next_step: "set_up_profile", profile: { display_name: null } })?.next_step, "set_up_profile");
});

test("a pre-register queues an invite and a failed status can be resent", () => {
  assert.deepEqual(inviteNotice({ invite_sent: true, email: "ada@client.example" }, "ada@client.example"), {
    state: "queued",
    message: "Invite queued for ada@client.example",
  });
  assert.deepEqual(inviteNotice({ invite_status: "failed", invite_sent: false }, "ada@client.example"), {
    state: "failed",
    message: "Invite failed",
  });
  assert.equal(inviteNotice({ invite_status: "not_needed", linked: true }, "ada@client.example").state, "live");
  assert.equal(canResendInvite({ type: "pending", signup: false }), true);
  assert.equal(canResendInvite({ type: "pending", signup: true }), false);
  assert.equal(isSelfSignup({ type: "pending", status: "awaiting_approval", signup: true }), true);
  assert.equal(isWebsiteBooking({ source: "website_pilot" }), true);
  assert.equal(isSelfSignup({ type: "pending", status: "awaiting_approval", signup: true, source: "website_pilot" }), false);
});

test("resetting the pre-register form after a null target does not throw", () => {
  assert.doesNotThrow(() => safeFormReset(null));
  let called = false;
  safeFormReset({
    reset() {
      called = true;
    },
  });
  assert.equal(called, true);
});

test("pending rows show when the invite was sent", () => {
  const now = new Date("2026-11-30T12:00:00.000Z");
  assert.equal(invitedLabel("2026-11-30T11:00:00.000Z", now), "Invited 1 hour ago");
  assert.equal(invitedLabel(null, now), null);
});

test("approval takes one branch or all branches", () => {
  assert.deepEqual(approveSignupArgs({ userId: "user-1", clientId: "client-1", branchId: "branch-1", allBranches: false, role: "member" }), {
    p_user_id: "user-1",
    p_client_id: "client-1",
    p_all_branches: false,
    p_role: "member",
    p_branch_ids: ["branch-1"],
  });
  const all = approveSignupArgs({ userId: "user-1", clientId: "client-1", branchId: "branch-1", allBranches: true, role: "admin" });
  assert.equal(all.p_branch_ids, undefined);
  assert.equal(all.p_all_branches, true);
  assert.equal(signupChoiceError({ clientId: "c", branchId: "", allBranches: false, role: "member" }), "Choose a branch, or all branches.");
  assert.equal(signupChoiceError({ clientId: "c", branchId: "", allBranches: true, role: "member" }), null);
});

test("sign-up alerts name the workspace and a suspension note is required", () => {
  assert.equal(isSignupAlert("new_signup"), true);
  assert.equal(isSignupAlert("link_changed"), false);
  assert.equal(
    signupCompanyName("New sign-up: Northwind (Ada)", "Booking SD-1. Ada <a@b.co>. New workspace Northwind Pilot (code NP1, status onboarding)."),
    "Northwind Pilot",
  );
  assert.equal(signupCompanyName("Sign-up for existing account: Depot Co (Sam)", "This e-mail is already pre-registered for client Depot Co."), "Depot Co");
  assert.equal(matchSignupClient("Northwind Pilot", [{ id: "c1", name: "Northwind Pilot" }]), "c1");
  assert.equal(matchSignupClient("Missing", [{ id: "c1", name: "Northwind Pilot" }]), null);
  assert.equal(suspensionNoteError("no"), "A note of at least 3 characters is required.");
  assert.equal(suspensionNoteError("spam"), null);
  assert.equal(banChecklist([{ user_id: "u1", email: "a@b.co", ban_status: "manual_required" }])[0].email, "a@b.co");
});

test("the overview card reads the dashboard signup counts", () => {
  assert.deepEqual(
    signupDashboard({ users: { pending_signups: 4, pending_signups_with_request: 2, signups_today: 1, oldest_pending_signup_at: "2026-11-30T09:00:00Z" } }),
    { pending: 4, withRequest: 2, today: 1, oldest: "2026-11-30T09:00:00Z" },
  );
  assert.equal(signupDashboard({}).pending, null);
  assert.equal(captchaSiteKey("  "), null);
  assert.equal(captchaSiteKey("site-key"), "site-key");
});

test("a missing signup function is recognised and a real error is not", () => {
  assert.equal(isMissingRpc({ code: "PGRST202", message: "Could not find the function sales.my_access_status in the schema cache" }), true);
  assert.equal(isMissingRpc({ code: "42501", message: "Sign in to continue." }), false);
});
