import assert from "node:assert/strict";
import test from "node:test";
import { linkedInInputIssue, profileRequiredIssues } from "@/lib/compliance";
import { PROFILE_BANNER, deskBanner, placeholderPrompt, profileGate } from "./profile-gate";

test("a first sign-in with placeholders or onboarding prompts before leads", () => {
  assert.equal(profileGate({ onboardingRequired: true, skipped: false, unfilled: [] }), "prompt");
  assert.equal(profileGate({ onboardingRequired: false, skipped: false, unfilled: ["[BDM name]"] }), "prompt");
  assert.equal(profileGate({ onboardingRequired: true, skipped: true, unfilled: [] }), "banner");
  assert.equal(profileGate({ onboardingRequired: false, skipped: false, unfilled: [] }), "clear");
  assert.match(PROFILE_BANNER, /name, job title and area/i);
  assert.equal(PROFILE_BANNER.includes("[BDM name]"), false);
  const missing = profileRequiredIssues({ display_name: "", job_title: "A", area_covered: "Leeds" });
  assert.equal(missing.display_name, "Add your name.");
  assert.equal(missing.job_title, "Add your job title.");
  assert.equal("area_covered" in missing, false);
  assert.equal("linkedin_url" in missing, false);
  assert.equal(deskBanner({ acting: false, profile: true, authenticator: true }), "profile");
  assert.equal(deskBanner({ acting: false, profile: false, authenticator: true }), "authenticator");
  assert.equal(deskBanner({ acting: true, profile: true, authenticator: true }), "acting");
  assert.equal(deskBanner({ acting: false, profile: false, authenticator: false }), null);
  assert.equal(linkedInInputIssue(""), null);
  assert.match(linkedInInputIssue("not a link") || "", /LinkedIn profile link/);
  assert.deepEqual(placeholderPrompt([" [BDM name] ", ""]), ["[BDM name]"]);
});
