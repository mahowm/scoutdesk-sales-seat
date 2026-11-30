import assert from "node:assert/strict";
import test from "node:test";
import { stageDrop } from "./stage-move";

test("a board drop uses the record_outcome event for that stage", () => {
  assert.deepEqual(stageDrop("published", "accepted"), { action: "move", event: "accepted", details: null });
  assert.deepEqual(stageDrop("accepted", "in_outreach"), { action: "move", event: "contacted", details: null });
  assert.deepEqual(stageDrop("in_outreach", "won"), { action: "move", event: "sale_done", details: null });
  assert.deepEqual(stageDrop("published", "lost"), { action: "move", event: "lost", details: "reason" });
  assert.deepEqual(stageDrop("accepted", "rejected"), { action: "move", event: "rejected", details: "reason" });
  assert.deepEqual(stageDrop("in_outreach", "meeting_arranged"), { action: "move", event: "meeting_arranged", details: "when" });
  assert.deepEqual(stageDrop("rejected", "accepted"), { action: "move", event: "accepted", details: null });
});

test("dropping on the same column does nothing", () => {
  assert.deepEqual(stageDrop("accepted", "accepted"), { action: "ignore" });
});

test("stages record_outcome cannot reach are refused", () => {
  assert.equal(stageDrop("meeting_arranged", "in_outreach").action, "refuse");
  assert.equal(stageDrop("in_outreach", "published").action, "refuse");
  assert.equal(stageDrop("published", "expired").action, "refuse");
  assert.equal(stageDrop("won", "lost").action, "refuse");
  assert.equal(stageDrop("lost", "accepted").action, "refuse");
  assert.equal(stageDrop("accepted", "accepted").action, "ignore");
});
