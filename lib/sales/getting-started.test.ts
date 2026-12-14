import assert from "node:assert/strict";
import test from "node:test";
import { profileGate } from "./profile-gate";
import { gettingStartedCards, openGettingStartedCards, profileStartDone, stillNeededLabels } from "./getting-started";

test("get started cards link to existing actions and skip a LinkedIn step", () => {
  const open = gettingStartedCards({ profileDone: false, toldScout: false });
  assert.deepEqual(open.map((card) => card.id), ["profile", "scout", "leads"]);
  assert.equal(open.some((card) => /linkedin/i.test(card.title)), false);
  assert.equal(open[0].href, "/profile");
  assert.equal(open[1].href, "/lead-pipelines?scout=1");
  assert.equal(open[1].action, "Start a new lead pipeline");
  assert.equal(open[2].href, "/leads");
  assert.deepEqual(open.map((card) => card.done), [false, false, false]);

  const underway = gettingStartedCards({ profileDone: true, toldScout: true });
  assert.equal(underway[0].done, true);
  assert.equal(underway[1].done, true);
  assert.equal(underway[2].done, false);

  const remaining = openGettingStartedCards({ profileDone: true, toldScout: false, hasLeads: false });
  assert.deepEqual(remaining.map((card) => card.id), ["scout", "leads"]);
  assert.deepEqual(openGettingStartedCards({ profileDone: false, toldScout: true, hasLeads: true }).map((card) => card.id), ["profile"]);
  assert.deepEqual(openGettingStartedCards({ profileDone: true, toldScout: true, hasLeads: true }), []);
});

test("skipping onboarding is a banner, and the setup list names only required fields", () => {
  assert.deepEqual(stillNeededLabels(["display_name", "linkedin_url", "job_title", "area_covered", "phone"]), ["name", "job title", "area"]);
  assert.deepEqual(stillNeededLabels(["LinkedIn profile", "name"]), ["name"]);
  assert.equal(profileStartDone({ onboardingRequired: true, missingRequired: [] }), false);
  assert.equal(profileStartDone({ onboardingRequired: false, missingRequired: ["linkedin_url"] }), true);
  assert.equal(profileStartDone({ onboardingRequired: false, missingRequired: ["job_title"] }), false);
  assert.equal(profileGate({ onboardingRequired: true, skipped: true, unfilled: ["[BDM name]"] }), "banner");
  assert.equal(profileGate({ onboardingRequired: true, skipped: false, unfilled: [] }), "prompt");
});
