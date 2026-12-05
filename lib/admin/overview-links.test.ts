import assert from "node:assert/strict";
import test from "node:test";
import { failureHref, leadStateHref, londonMonthStart, overviewMetricHref } from "./overview-links";

const evening = new Date("2026-12-03T22:30:00Z");
const afterMidnightLondon = new Date("2026-04-01T00:30:00Z");

test("overview cards link to the existing admin pages, with the date filters those pages already have", () => {
  assert.equal(londonMonthStart(evening), "2026-12-01");
  assert.equal(overviewMetricHref("leads_today", evening), "/admin/leads?from=2026-12-03&to=2026-12-03");
  assert.equal(overviewMetricHref("leads_month", evening), "/admin/leads?from=2026-12-01&to=2026-12-03");
  assert.equal(overviewMetricHref("spend_today", evening), "/admin/spend?from=2026-12-03&to=2026-12-03");
  assert.equal(overviewMetricHref("spend_month", afterMidnightLondon), "/admin/spend?from=2026-04-01&to=2026-04-01");
  assert.equal(overviewMetricHref("awaiting_signoff"), "/admin/review?state=awaiting_signoff");
  assert.equal(overviewMetricHref("approved_unpublished"), "/admin/review?state=approved_unpublished");
  assert.equal(overviewMetricHref("company_checks"), "/admin/company-checks");
  assert.equal(overviewMetricHref("clients"), "/admin/clients");
  assert.equal(overviewMetricHref("sequences"), "/admin/lead-pipelines");
});

test("each lead state row opens the leads list on that state", () => {
  assert.equal(leadStateHref("new"), "/admin/leads?states=new");
  assert.equal(leadStateHref("on_hold"), "/admin/leads?states=on_hold");
  assert.equal(leadStateHref("ready_to_publish"), "/admin/leads?states=ready_to_publish");
  assert.equal(leadStateHref("in_outreach"), "/admin/leads?states=in_outreach");
  assert.equal(leadStateHref("discarded"), "/admin/leads?states=discarded");
  assert.equal(leadStateHref("enriching"), "/admin/leads?states=enriching");
  assert.equal(leadStateHref("published"), "/admin/leads?states=published");
  assert.equal(leadStateHref("not a state"), null);
});

test("failure rows link only where connections already shows that section", () => {
  assert.equal(failureHref("agent_runs_failed"), "/admin/connections#agents");
  assert.equal(failureHref("provider_jobs_failed"), "/admin/connections#providers");
  assert.equal(failureHref("cron_runs_failed"), "/admin/connections#cron");
  assert.equal(failureHref("work_items_dead_lettered"), null);
  assert.equal(failureHref("work_items_with_error"), null);
  assert.equal(failureHref("stage_tokens_submit_errors"), null);
});
