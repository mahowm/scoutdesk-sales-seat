import assert from "node:assert/strict";
import test from "node:test";
import { triggerReference } from "@/lib/scout/prompt";
import { SCOUT_INTRO } from "@/lib/scout/suggestions";
import { guardClientText } from "@/lib/scout/v2/guard";
import { resolvePlaybook, scoutPlaybook, V2_LOCKED_INTRO, V2_SAVED_LINE } from "@/lib/scout/v2/playbook";
import { buildV2SystemPrompt } from "@/lib/scout/v2/prompt";
import { connectorStatusIssue, parseConnectorRegistry, parseSignalGaps } from "@/lib/scout/v2/registry";
import { reviewDecisionIssue } from "@/lib/scout/v2/review";
import { runEval, shortlistDropsPlanning } from "@/lib/scout/v2/eval";
import { industryShortlist, searchCapReached, searchSignals } from "@/lib/scout/v2/signals";
import { applySignalResolution, clientVisibleStep, submitCountIssue } from "@/lib/scout/v2/submit";
import { laneLabel, stepTypeLabel } from "@/lib/sequences/model";

test("a new v2 chat uses the locked intro once and an in-flight v1 chat stays on v1", () => {
  assert.equal(scoutPlaybook({}), "v1");
  assert.equal(scoutPlaybook({ SCOUT_PLAYBOOK: "v2" }), "v2");
  assert.equal(resolvePlaybook({ flag: "v1", sticky: null, hasPriorAssistant: false }), "v1");
  assert.equal(resolvePlaybook({ flag: "v1", sticky: "v2", hasPriorAssistant: true }), "v1");
  assert.equal(resolvePlaybook({ flag: "v2", sticky: "v1", hasPriorAssistant: true }), "v1");
  assert.equal(resolvePlaybook({ flag: "v2", sticky: null, hasPriorAssistant: true }), "v1");
  assert.equal(resolvePlaybook({ flag: "v2", sticky: null, hasPriorAssistant: false }), "v2");
  assert.equal(resolvePlaybook({ flag: "v2", sticky: "v2", hasPriorAssistant: true }), "v2");
  assert.equal(V2_LOCKED_INTRO.includes("signals we can track"), false);
  assert.equal(SCOUT_INTRO.includes(V2_LOCKED_INTRO), false);
  const labels = triggerReference().map((item) => item.client_label);
  assert.equal(labels.includes("Finance up for renewal"), false);
  assert.equal(labels.includes("Hiring"), true);
});

test("the v2 prompt fills every placeholder and leaves planning out of the shortlist", () => {
  const rows = [
    { signal_id: "sig_1", name: "Award", client_label: "New contract won", detects: "An award notice", roles: ["trigger"], lane: "buying_moments", coverage: { regions: ["UK"], note: null }, freshness: { cadence: "daily", lag_days: 1 }, source_type_id: "contract_awards", availability: "live", weight: 0.8 },
    { signal_id: "sig_plan", name: "Planning", client_label: "Planning approved", detects: "A planning decision", roles: ["trigger"], lane: "buying_moments", coverage: { regions: ["England"], note: null }, freshness: { cadence: "weekly", lag_days: 7 }, source_type_id: "planning_decisions", availability: "building", weight: 0.4 },
  ];
  const prompt = buildV2SystemPrompt({
    context: { client: { name: "Ada", website: "https://ada.example", area: "Leeds" } },
    websiteSummary: "",
    memory: "",
    draft: null,
    shortlist: rows,
    callRequest: false,
  });
  assert.equal(/\{\{[a-z0-9_]+\}\}/i.test(prompt), false);
  assert.equal(prompt.includes("{{trigger_library}}"), false);
  assert.equal(prompt.includes("{{filter_library}}"), false);
  assert.match(prompt, /Ada/);
  assert.match(prompt, /New contract won/);
  assert.equal(prompt.includes("planning_decisions"), false);
  assert.equal(prompt.includes("Planning approved"), false);
  assert.equal(industryShortlist(rows).length, 1);
  assert.equal(shortlistDropsPlanning(), true);
  assert.equal(industryShortlist(Array.from({ length: 20 }, (_, index) => ({
    signal_id: `sig_${index}`,
    name: `Signal ${index}`,
    client_label: `Moment ${index}`,
    detects: "A dated change",
    roles: ["trigger"],
    lane: "buying_moments",
    coverage: { regions: [], note: null },
    freshness: { cadence: "daily", lag_days: null },
    source_type_id: "company_filings",
    availability: "live",
    weight: null,
  }))).length, 15);
});

test("search_signals refuses a fifth call and does not show availability to the client", async () => {
  assert.equal(searchCapReached(4), true);
  const calls: string[] = [];
  const outcome = await searchSignals({
    supabase: { schema: () => ({ rpc: async (name: string) => { calls.push(name); return { data: null, error: null }; } }) } as never,
    callsSoFar: 4,
    query: "new care home opening",
  });
  assert.equal(outcome.calledRpc, false);
  assert.match(String(outcome.forModel.note), /cap reached/i);
  assert.equal(calls.length, 0);
  const missing = await searchSignals({
    supabase: {
      schema: () => ({
        rpc: async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function core.kb_search_signals" } }),
      }),
    } as never,
    callsSoFar: 0,
    query: "contractor just won a big job",
  });
  assert.equal(missing.calledRpc, false);
  assert.match(String(missing.forModel.note), /not available yet/);
  const found = await searchSignals({
    supabase: {
      schema: () => ({
        rpc: async () => ({
          data: {
            results: [{
              signal_id: "sig_award",
              name: "Award",
              client_label: "New contract won",
              detects: "An award",
              roles: ["trigger"],
              lane: "buying_moments",
              coverage: { regions: ["UK"], note: null },
              freshness: { cadence: "daily", lag_days: 1 },
              source_type_id: "contract_awards",
              availability: "live",
              weight: 0.8,
            }],
            total_matches: 1,
          },
          error: null,
        }),
      }),
    } as never,
    callsSoFar: 0,
    query: "contractor just won a big job",
  });
  const results = found.forModel.results as Array<{ availability: string; signal_id: string }>;
  assert.equal(results[0].signal_id, "sig_award");
  assert.equal(results[0].availability, "live");
  const shown = guardClientText(`Availability is ${results[0].availability}.`);
  assert.equal(/availability/i.test(shown.text), false);
});

test("one sequence is saved, a watchlist stays friendly, and an event-led draft needs no start mode", () => {
  assert.equal(submitCountIssue(2), "Exactly one sequence per call.");
  assert.equal(submitCountIssue(1), null);
  const watchlist = {
    type: "watchlist",
    client_label: "Care providers to watch",
    client_settings: { summary: "Ltd care providers in Yorkshire with 20 or more staff" },
    internal: { audience: { description: "internal" }, signal_ids: ["sig_1"] },
  };
  assert.equal(clientVisibleStep(watchlist), "Ltd care providers in Yorkshire with 20 or more staff");
  assert.equal(clientVisibleStep(watchlist).includes("internal"), false);
  const saved = applySignalResolution({ steps: [watchlist] }, {
    available: true,
    byId: { sig_1: { directory_codes: ["dir:cqc"], connector: "care" } },
  });
  const steps = saved.steps as Array<{ internal: { directory_codes: string[] } }>;
  assert.deepEqual(steps[0].internal.directory_codes, ["dir:cqc"]);
  const unresolved = applySignalResolution({ steps: [watchlist] }, { available: false, byId: {} });
  assert.equal(JSON.stringify(unresolved).includes("dir:cqc"), false);
  assert.equal(stepTypeLabel("watchlist"), "Watchlist");
  assert.equal(stepTypeLabel("not_a_type"), "not a type");
  assert.equal(laneLabel("buying_moments", "audience_led"), "Who we watch, and when");
  assert.equal(laneLabel("buying_moments", "event_led"), "Buying moments");
  assert.equal(laneLabel("buying_moments", null), "Buying moments");
  assert.equal(V2_SAVED_LINE, "I've sent it to the ScoutDesk team. They check every sequence before anything runs.");
});

test("request-changes and reject need one of the eight review reasons", () => {
  assert.equal(reviewDecisionIssue({ action: "changes", reason: "", note: "Please change the audience." }), "Pick a reason.");
  assert.equal(reviewDecisionIssue({ action: "reject", reason: "too_broad", note: "Too wide." }), null);
  assert.equal(reviewDecisionIssue({ action: "changes", reason: "other", note: "" }), "Other needs a note.");
  assert.equal(reviewDecisionIssue({ action: "approve", reason: "", note: "" }), null);
});

test("registry and gaps parse, and live or retired needs a confirmed note", () => {
  const registry = parseConnectorRegistry({
    connectors: [{ id: "ch", name: "Companies House", status: "live", owner: "Connectors", signals: ["Filings"], region: "UK", cadence: "daily", cost: "free", health: "green" }],
    uncovered: [{ name: "Operator licences" }],
  });
  assert.equal(registry.rows[0].name, "Companies House");
  assert.equal(registry.counts.live, 1);
  assert.deepEqual(registry.uncovered, ["Operator licences"]);
  assert.equal(parseSignalGaps({ gaps: [{ id: "g1", need_text: "Operator licences", times_seen: 4, status: "open" }] })[0].timesSeen, 4);
  assert.match(connectorStatusIssue({ status: "live", note: "", confirmed: false }) || "", /Compass/);
  assert.equal(connectorStatusIssue({ status: "live", note: "Compass agreed", confirmed: true }), null);
  assert.equal(connectorStatusIssue({ status: "building", note: "", confirmed: false }), null);
});

test("a leaked source name is rewritten before the client sees it", () => {
  const guarded = guardClientText("This comes from Companies House.");
  assert.equal(guarded.leaked, true);
  assert.equal(/companies house/i.test(guarded.text), false);
});

test("the eval harness passes its ten personas without a network call", () => {
  const result = runEval();
  assert.deepEqual(result.failures, []);
  assert.equal(result.passed, true);
});
