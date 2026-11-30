import assert from "node:assert/strict";
import test from "node:test";
import { isMissingRpc, parseAccessStatus, signupRequestsFrom } from "./api";
import {
  afterAuthDestination,
  approveSignupArgs,
  inviteNotice,
  invitedLabel,
  loginErrorText,
  safeFormReset,
  signupChoiceError,
} from "./flow";

test("the login page never shows Signups not allowed", () => {
  assert.equal(loginErrorText("Signups not allowed"), null);
  assert.equal(loginErrorText("signups not allowed for this instance"), null);
  assert.equal(loginErrorText("Email rate limit exceeded"), "Email rate limit exceeded");
});

test("a pending account finishes profile setup and never opens the seat", () => {
  assert.equal(
    afterAuthDestination({
      access: "pending",
      profileError: "not a client user",
      onboardingRequired: true,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/onboarding",
  );
  assert.equal(
    afterAuthDestination({
      access: "pending",
      profileError: null,
      onboardingRequired: false,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/ready",
  );
  assert.equal(
    afterAuthDestination({
      access: "rejected",
      profileError: null,
      onboardingRequired: false,
      onboardingSkipped: true,
      actAsActive: false,
    }),
    "/ready",
  );
  assert.notEqual(
    afterAuthDestination({
      access: "pending",
      profileError: null,
      onboardingRequired: false,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/today",
  );
});

test("an approved account and a missing access function keep the existing routes", () => {
  assert.equal(
    afterAuthDestination({
      access: "approved",
      profileError: null,
      onboardingRequired: false,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/today",
  );
  assert.equal(
    afterAuthDestination({
      access: null,
      profileError: "not a client user",
      onboardingRequired: true,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/admin",
  );
});

test("a successful pre-register says the invite was sent, and a failed send can be retried", () => {
  assert.deepEqual(inviteNotice({ invite_sent: true, email: "ada@client.example" }, "ada@client.example"), {
    sent: true,
    message: "Invite sent to ada@client.example",
  });
  assert.deepEqual(inviteNotice({}, "ada@client.example"), {
    sent: true,
    message: "Invite sent to ada@client.example",
  });
  assert.deepEqual(inviteNotice({ invite_sent: false }, "ada@client.example"), {
    sent: false,
    message: "Invite couldn't be sent",
  });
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

test("pending rows show when the invite was sent, and skip the line when sent_at is absent", () => {
  const now = new Date("2026-11-30T12:00:00.000Z");
  assert.equal(invitedLabel("2026-11-30T11:00:00.000Z", now), "Invited 1 hour ago");
  assert.equal(invitedLabel(null, now), null);
  assert.equal(invitedLabel(undefined, now), null);
});

test("approval calls use names in the form and ids only as arguments", () => {
  assert.deepEqual(
    approveSignupArgs({ userId: "user-1", clientId: "client-1", branchIds: ["branch-1", "branch-2"], allBranches: false, role: "member" }),
    {
      p_user_id: "user-1",
      p_client_id: "client-1",
      p_branch_ids: ["branch-1", "branch-2"],
      p_all_branches: false,
      p_role: "member",
    },
  );
  assert.deepEqual(approveSignupArgs({ userId: "user-1", clientId: "client-1", branchIds: ["branch-1"], allBranches: true, role: "admin" }).p_branch_ids, []);
  assert.equal(signupChoiceError({ clientId: "", branchIds: [], allBranches: false, role: "member" }), "Choose a client.");
  assert.equal(signupChoiceError({ clientId: "c", branchIds: [], allBranches: true, role: "member" }), null);
});

test("a missing signup function is recognised and a real error is not", () => {
  assert.equal(isMissingRpc({ code: "PGRST202", message: "Could not find the function sales.admin_list_signups in the schema cache" }), true);
  assert.equal(isMissingRpc({ code: "42883", message: "function sales.my_access_status() does not exist" }), true);
  assert.equal(isMissingRpc({ code: "42501", message: "Sign in to continue." }), false);
  assert.equal(parseAccessStatus({ status: "pending", client_name: "Dawsongroup" }), "pending");
  assert.equal(parseAccessStatus({ status: "later" }), null);
  assert.deepEqual(signupRequestsFrom([{ user_id: "u", email: "a@b.c", display_name: "Ada", company_name: "Depot", created_at: "2026-11-30T10:00:00Z" }]), [
    { userId: "u", email: "a@b.c", name: "Ada", company: "Depot", signedUpAt: "2026-11-30T10:00:00Z" },
  ]);
});
