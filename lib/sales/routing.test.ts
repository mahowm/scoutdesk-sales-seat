import assert from "node:assert/strict";
import test from "node:test";
import { isActAsHistoryRefused, postAuthDestination, staffMayOpen } from "./routing";

test("staff with no client row go to act-as, not onboarding or leads", () => {
  assert.equal(
    postAuthDestination({
      profileError: "not a client user",
      onboardingRequired: true,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/admin/act-as",
  );
  assert.equal(
    postAuthDestination({
      profileError: "NOT A CLIENT USER",
      onboardingRequired: false,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/admin/act-as",
  );
});

test("a client still reaches onboarding or leads", () => {
  assert.equal(
    postAuthDestination({
      profileError: null,
      onboardingRequired: true,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/onboarding",
  );
  assert.equal(
    postAuthDestination({
      profileError: null,
      onboardingRequired: true,
      onboardingSkipped: true,
      actAsActive: false,
    }),
    "/leads",
  );
  assert.equal(
    postAuthDestination({
      profileError: null,
      onboardingRequired: false,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/leads",
  );
});

test("an active act-as session opens the target's normal pages", () => {
  assert.equal(
    postAuthDestination({
      profileError: null,
      onboardingRequired: true,
      onboardingSkipped: false,
      actAsActive: true,
    }),
    "/onboarding",
  );
  assert.equal(
    postAuthDestination({
      profileError: null,
      onboardingRequired: false,
      onboardingSkipped: false,
      actAsActive: true,
    }),
    "/leads",
  );
});

test("staff without a session cannot open lead or onboarding paths", () => {
  assert.equal(staffMayOpen("/admin/act-as", true), true);
  assert.equal(staffMayOpen("/leads", true), false);
  assert.equal(staffMayOpen("/leads/abc", true), false);
  assert.equal(staffMayOpen("/onboarding", true), false);
  assert.equal(staffMayOpen("/queue", true), false);
  assert.equal(staffMayOpen("/admin/act-as/history", true), false);
  assert.equal(staffMayOpen("/leads", false), true);
});

test("act-as history is hidden when the call is refused", () => {
  assert.equal(isActAsHistoryRefused("client admins only"), true);
  assert.equal(isActAsHistoryRefused("not a client user"), true);
  assert.equal(isActAsHistoryRefused("lead not found"), false);
});
