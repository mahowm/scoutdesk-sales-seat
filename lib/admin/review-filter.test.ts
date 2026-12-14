import assert from "node:assert/strict";
import test from "node:test";
import {
  reviewClientOptions,
  reviewPipelineOptions,
  reviewFilterHref,
  reviewFiltersFromSearch,
  reviewQueueParam,
  reviewRowMatches,
  reviewRowVisible,
  reviewSearchFromFilters,
  sortReviewRows,
} from "./review-filter";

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

test("review filters use the columns the queue already returns", () => {
  const now = Date.parse("2026-12-08T12:00:00.000Z");
  const queue = [
    { client_id: "c1", client_name: "Qualintro", company_name: "North Roofs", queue: "awaiting_signoff", qa_verdict: "fit", ready_since: "2026-11-01T12:00:00.000Z" },
    { client_id: "c1", client_name: "Qualintro", company_name: "South Glass", queue: "approved_awaiting_publish", qa_verdict: "fit", ready_since: "2026-12-07T12:00:00.000Z" },
    { client_id: "c2", client_name: "CPS", company_name: "North Care", queue: "awaiting_signoff", qa_verdict: "hold", ready_since: "2026-10-01T12:00:00.000Z" },
  ];
  const filters = reviewFiltersFromSearch(new URLSearchParams("client=c1&q=north&older=7&sort=newest&verdict=fit&state=awaiting_signoff"));
  assert.equal(filters.client, "c1");
  assert.equal(filters.olderThan, 7);
  assert.equal(filters.sort, "newest");
  const shown = sortReviewRows(queue.filter((row) => reviewRowVisible(row, filters, now)), filters.sort);
  assert.deepEqual(shown.map((row) => row.company_name), ["North Roofs"]);
  assert.deepEqual(reviewClientOptions(queue).map((item) => `${item.name}:${item.count}`), ["CPS:1", "Qualintro:2"]);
  assert.equal(reviewSearchFromFilters(filters).includes("q=north"), true);
  assert.equal(reviewSearchFromFilters({ ...filters, sort: "oldest", olderThan: null, search: "", verdict: "", client: "", state: "" }), "");
});

test("the lead pipeline filter keeps named pipelines and rows with none", () => {
  const seq = "11111111-1111-4111-8111-111111111111";
  const queue = [
    { client_id: "c1", sequence_id: seq, sequence_name: "Care homes", sequence_ref: "SEQ-CLI1-0002", company_name: "North" },
    { client_id: "c1", sequence_id: seq, sequence_name: "Care homes", sequence_ref: "SEQ-CLI1-0002", company_name: "South" },
    { client_id: "c1", sequence_id: null, sequence_name: null, sequence_ref: null, company_name: "Loose" },
    { client_id: "c2", sequence_id: "22222222-2222-4222-8222-222222222222", sequence_name: "Vans", sequence_ref: "SEQ-CLI2-0001", company_name: "Fleet" },
  ];
  const options = reviewPipelineOptions(queue.filter((row) => row.client_id === "c1"));
  assert.deepEqual(options.map((item) => `${item.name}:${item.ref}:${item.count}`), ["Care homes:SEQ-CLI1-0002:2", "No lead pipeline::1"]);
  const named = reviewFiltersFromSearch(new URLSearchParams(`pipeline=${seq}&client=c1`));
  assert.deepEqual(queue.filter((row) => reviewRowVisible(row, named)).map((row) => row.company_name), ["North", "South"]);
  const none = reviewFiltersFromSearch(new URLSearchParams("pipeline=none"));
  assert.deepEqual(queue.filter((row) => reviewRowVisible(row, none)).map((row) => row.company_name), ["Loose"]);
  assert.equal(reviewFiltersFromSearch(new URLSearchParams("pipeline=not-an-id")).pipeline, "");
});
