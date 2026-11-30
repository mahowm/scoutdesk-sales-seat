import assert from "node:assert/strict";
import test from "node:test";
import { PROFILE_BANNER, placeholderPrompt, profileGate } from "./profile-gate";

test("a first sign-in with placeholders or onboarding prompts before leads", () => {
  assert.equal(profileGate({ onboardingRequired: true, skipped: false, unfilled: [] }), "prompt");
  assert.equal(profileGate({ onboardingRequired: false, skipped: false, unfilled: ["[BDM name]"] }), "prompt");
  assert.equal(profileGate({ onboardingRequired: true, skipped: true, unfilled: [] }), "banner");
  assert.equal(profileGate({ onboardingRequired: false, skipped: false, unfilled: [] }), "clear");
  assert.match(PROFILE_BANNER, /drafts use it/i);
  assert.deepEqual(placeholderPrompt([" [BDM name] ", ""]), ["[BDM name]"]);
});
