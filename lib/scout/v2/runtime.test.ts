import assert from "node:assert/strict";
import test from "node:test";
import { triggerReference } from "@/lib/scout/prompt";
import { SCOUT_INTRO } from "@/lib/scout/suggestions";
import { guardClientText } from "@/lib/scout/v2/guard";
import { resolvePlaybook, scoutPlaybook, V2_LOCKED_INTRO, V2_SAVED_LINE } from "@/lib/scout/v2/playbook";
import { buildV2SystemPrompt } from "@/lib/scout/v2/prompt";
import { connectorStatusIssue, parseConnectorRegistry, parseSignalGaps } from "@/lib/scout/v2/registry";
import { reviewDecisionIssue } from "@/lib/scout/v2/review";
import { runEval, shortlistKeepsUnconnected } from "@/lib/scout/v2/eval";
import { clientSetupLine, SETTING_UP_LINE, staffBuildBadge } from "@/lib/scout/v2/setup";
import { industryShortlist, searchCapReached, searchSignals } from "@/lib/scout/v2/signals";
import { alignHandoff, applySignalResolution, clientVisibleStep, submitCountIssue } from "@/lib/scout/v2/submit";
import { V2_TOOLS } from "@/lib/scout/v2/tools";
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

test("the v2 prompt fills every placeholder and keeps a not-connected planning row", () => {
  const rows = [
    { signal_id: "sig_1", name: "Award", client_label: "New contract won", detects: "An award notice", roles: ["trigger"], lane: "buying_moments", coverage: { regions: ["UK"], note: null }, freshness: { cadence: "daily", lag_days: 1 }, source_type_id: "contract_awards", connection_status: "connected", weight: 0.4 },
    { signal_id: "sig_plan", name: "Planning", client_label: "Planning approved", detects: "A planning decision", roles: ["trigger"], lane: "buying_moments", coverage: { regions: ["England"], note: null }, freshness: { cadence: "weekly", lag_days: 7 }, source_type_id: "planning_decisions", connection_status: "not_connected", weight: 0.9 },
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
  assert.match(prompt, /planning_decisions/);
  assert.match(prompt, /not_connected/);
  assert.equal(prompt.includes("availability"), false);
  assert.equal(industryShortlist(rows)[0].signal_id, "sig_plan");
  assert.equal(shortlistKeepsUnconnected(), true);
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
    connection_status: "not_connected",
    weight: null,
  }))).length, 15);
});

test("search_signals refuses a fifth call and does not show connection status to the client", async () => {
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
        rpc: async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function sales.scout_search_signals" } }),
      }),
    } as never,
    clientId: "client-1",
    callsSoFar: 0,
    query: "contractor just won a big job",
  });
  assert.equal(missing.calledRpc, false);
  assert.match(String(missing.forModel.note), /not available yet/);
  const seen: Array<{ name: string; args: Record<string, unknown> }> = [];
  const found = await searchSignals({
    supabase: {
      schema: () => ({
        rpc: async (name: string, args: Record<string, unknown>) => {
          seen.push({ name, args });
          return {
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
                connection_status: "not_connected",
                directory_codes: ["dir:contracts_finder"],
                connectors: ["contracts"],
                weight: 0.8,
              }],
              total_matches: 1,
            },
            error: null,
          };
        },
      }),
    } as never,
    clientId: "client-1",
    sessionId: "session-1",
    actAs: "act-1",
    callsSoFar: 0,
    query: "contractor just won a big job",
  });
  assert.equal(seen[0]?.name, "scout_search_signals");
  assert.equal(seen[0]?.args.p_client_id, "client-1");
  assert.equal(seen[0]?.args.p_session_id, "session-1");
  assert.equal(seen[0]?.args.p_act_as_session, "act-1");
  const results = found.forModel.results as Array<{ connection_status: string; signal_id: string }>;
  assert.equal(results[0].signal_id, "sig_award");
  assert.equal(results[0].connection_status, "not_connected");
  const rawHit = (found.forModel.results as Array<Record<string, unknown>>)[0];
  assert.equal("availability" in rawHit, false);
  assert.equal("directory_codes" in rawHit, false);
  assert.equal("connectors" in rawHit, false);
  const shown = guardClientText(`The connection_status is ${results[0].connection_status}.`);
  assert.equal(/connection_status|not_connected/i.test(shown.text), false);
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
  const audience = alignHandoff({
    settings: { start_mode: "audience_led", watchlist_action: "wait_for_signal" },
    steps: [{ type: "watchlist", lane: "good_fit", client_label: "Care providers", client_settings: { summary: "Yorkshire care providers" }, internal: { audience: { description: "Ltd care providers" } } }],
  });
  assert.equal(audience.error, null);
  assert.equal((audience.sequence.steps as Array<{ lane: string }>)[0].lane, "buying_moments");
  assert.equal(alignHandoff({ settings: {}, steps: [{ type: "signal", client_label: "Hiring" }] }).error, null);
  assert.match(alignHandoff({ settings: { start_mode: "soon" }, steps: [] }).error || "", /start_mode/);
  assert.match(String(V2_TOOLS.find((tool) => tool.name === "submit_sequences")?.description), /watchlist/);
});

test("request-changes and reject need one of the eight review reasons", () => {
  assert.equal(reviewDecisionIssue({ action: "changes", reason: "", note: "Please change the audience." }), "Pick a reason.");
  assert.equal(reviewDecisionIssue({ action: "reject", reason: "too_broad", note: "Too wide." }), null);
  assert.equal(reviewDecisionIssue({ action: "changes", reason: "other", note: "" }), "Other needs a note.");
  assert.equal(reviewDecisionIssue({ action: "approve", reason: "", note: "" }), null);
});

test("registry and gaps parse, and live or retired needs a confirmed note", () => {
  const registry = parseConnectorRegistry({
    connectors: [{ id: "ch", name: "Companies House", connection_status: "connected", owner: "Connectors", signals: ["Filings"], region: "UK", cadence: "daily", cost: "free", health: "green" }],
    uncovered: [{ name: "Operator licences" }],
  });
  assert.equal(registry.rows[0].name, "Companies House");
  assert.equal(registry.counts.connected, 1);
  assert.deepEqual(registry.uncovered, ["Operator licences"]);
  assert.equal(parseSignalGaps({ gaps: [{ id: "g1", need_text: "Operator licences", times_seen: 4, status: "open" }] })[0].timesSeen, 4);
  assert.match(connectorStatusIssue({ status: "connected", note: "", confirmed: false }) || "", /Compass/);
  assert.equal(connectorStatusIssue({ status: "connected", note: "Compass agreed", confirmed: true }), null);
  assert.equal(connectorStatusIssue({ status: "building", note: "", confirmed: false }), null);
  assert.match(connectorStatusIssue({ status: "retired", note: "", confirmed: true }) || "", /note/i);
});

test("a waiting step tells the client it is setting up, and staff see the key", () => {
  const waiting = {
    key: "s_cqc",
    client_label: "Inspection rating dropped",
    connection_status: "not_connected",
    queue_request: "dir:cqc_api",
    key_needed: "Free CQC API key needed",
    internal: { signal_ids: ["sig_cqc"] },
  };
  assert.equal(clientVisibleStep(waiting), `Inspection rating dropped — ${SETTING_UP_LINE}`);
  assert.equal(/cqc|not_connected|key/i.test(clientVisibleStep(waiting)), false);
  const badge = staffBuildBadge(waiting);
  assert.equal(badge?.status, "not_connected");
  assert.equal(badge?.queue, "dir:cqc_api");
  assert.equal(badge?.keyNeeded, "Free CQC API key needed");
  assert.equal(clientSetupLine({ ...waiting, connection_status: "connected" }), null);
  assert.equal(clientVisibleStep({ ...waiting, connection_status: "connected" }), "Inspection rating dropped");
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
