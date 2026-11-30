import assert from "node:assert/strict";
import test from "node:test";
import { allowedFromRefusal, localAllowedStages, stageMovePlan, stageMovedTitle } from "./stage-move";

test("open stages can move forward, back to New, and into a meeting", () => {
  assert.deepEqual(stageMovePlan("published", "accepted"), { action: "move", details: null });
  assert.deepEqual(stageMovePlan("accepted", "published"), { action: "move", details: null });
  assert.deepEqual(stageMovePlan("in_outreach", "accepted"), { action: "move", details: null });
  assert.deepEqual(stageMovePlan("meeting_arranged", "in_outreach"), { action: "move", details: null });
  assert.deepEqual(stageMovePlan("lost", "in_outreach"), { action: "move", details: null });
  assert.deepEqual(stageMovePlan("in_outreach", "meeting_arranged"), { action: "move", details: "when" });
  assert.deepEqual(stageMovePlan("accepted", "lost"), { action: "move", details: "reason" });
  assert.deepEqual(stageMovePlan("published", "rejected"), { action: "move", details: "reason" });
  assert.deepEqual(stageMovePlan("meeting_arranged", "won"), { action: "move", details: "deal" });
});

test("rejected, won and expired stays are locked, and the same column is ignored", () => {
  assert.equal(stageMovePlan("rejected", "accepted").action, "refuse");
  assert.equal(stageMovePlan("won", "lost").action, "refuse");
  assert.equal(stageMovePlan("expired", "published").action, "refuse");
  assert.deepEqual(stageMovePlan("accepted", "accepted"), { action: "ignore" });
  assert.deepEqual(localAllowedStages("rejected"), []);
  assert.deepEqual(localAllowedStages("won"), []);
});

test("a dry refusal list replaces the local rules", () => {
  assert.deepEqual(allowedFromRefusal(["published", "lost"]), ["published", "lost"]);
  assert.equal(allowedFromRefusal(null), null);
  assert.equal(stageMovePlan("accepted", "won", ["published"]).action, "refuse");
  assert.equal(stageMovePlan("accepted", "published", ["published"]).action, "move");
});

test("a stage_moved timeline entry names both stages", () => {
  assert.equal(stageMovedTitle("in_outreach", "published"), "Moved from In outreach to New");
  assert.equal(stageMovedTitle("published", "meeting_arranged"), "Moved from New to Meeting");
});
