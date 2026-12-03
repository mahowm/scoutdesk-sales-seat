import assert from "node:assert/strict";
import test from "node:test";
import { onboardingSkipCookie } from "@/lib/act-as";
import { deskOnboardingRedirect } from "./onboarding-gate";

test("an unfinished profile is sent to setup before the desk page is shown", () => {
  assert.equal(deskOnboardingRedirect({ onboardingRequired: true, skipped: false }), "/onboarding");
  assert.equal(deskOnboardingRedirect({ onboardingRequired: true, skipped: true }), null);
  assert.equal(deskOnboardingRedirect({ onboardingRequired: false, skipped: false }), null);
  assert.equal(deskOnboardingRedirect({ onboardingRequired: null, skipped: false }), null);
  assert.equal(onboardingSkipCookie("sd_onboarding_skip=1"), true);
  assert.equal(onboardingSkipCookie("other=1"), false);
  assert.equal(onboardingSkipCookie(null), false);
});
