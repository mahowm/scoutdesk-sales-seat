import assert from "node:assert/strict";
import test from "node:test";
import { reviewFilterHref, reviewQueueParam, reviewRowMatches } from "./review-filter";

const rows = [
  { queue: "awaiting_signoff" },
  { queue: "awaiting_signoff" },
  { queue: "approved_awaiting_publish" },
  { queue: "on_hold" },
];

test("the review query selects the queue value the row already has", () => {
  assert.equal(reviewQueueParam("awaiting_signoff"), "awaiting_signoff");
  assert.equal(reviewQueueParam("approved_unpublished"), "approved_unpublished");
  assert.equal(reviewQueueParam("approved_awaiting_publish"), "approved_unpublished");
  assert.equal(reviewQueueParam("nope"), "");
  assert.equal(reviewFilterHref("awaiting_signoff"), "/admin/review?state=awaiting_signoff");
  assert.equal(reviewFilterHref("approved_unpublished"), "/admin/review?state=approved_unpublished");
  assert.equal(rows.filter((row) => reviewRowMatches(row.queue, "awaiting_signoff")).length, 2);
  assert.equal(rows.filter((row) => reviewRowMatches(row.queue, "approved_unpublished")).length, 1);
  assert.equal(rows.filter((row) => reviewRowMatches(row.queue, "")).length, 4);
});
