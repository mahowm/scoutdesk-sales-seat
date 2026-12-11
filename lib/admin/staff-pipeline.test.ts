import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { draftVersionSettings } from "@/lib/admin/match-strictness";
import { readStoredCoverage } from "@/lib/scout/v2/coverage";
import { parseSteps } from "@/lib/sequences/model";
import {
  asStaffSteps,
  definitionForStaffSave,
  editBeforeApproving,
  hiddenSetupRows,
  newDraftLabel,
  openDraftForEdit,
  parseJsonObject,
  parseStaffSteps,
  pipelineCardCounts,
  pipelineCardItems,
  pipelineCardVersion,
  removalReasonIssue,
  reviewInternalSettings,
  reviewRawSettings,
  staffEditMode,
  stepInternalForSave,
  audienceSizeText,
  withAudienceSize,
  withPipelineTabs,
  WITHDRAW_NOTE,
  chainTriggers,
  confirmingWindowDays,
  groupSetupSteps,
  parseWindowDays,
  requireConfirming,
  signalChainIssue,
  startModeOf,
  stepAngle,
  stepRole,
  withConfirmingGate,
  withTriggerEdit,
  withoutDanglingTriggers,
  withoutTrigger,
  withTriggerRestored,
  type StaffDraftCalls,
} from "@/lib/admin/staff-pipeline";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const reviewVersion = {
  version_id: "v-3",
  status: "draft",
  settings: { start_mode: "watchlist", pipeline_settings: { match_strictness: "strict" }, qualification_rules: { list_spec: { sic: ["49410"] } }, internal_note_hidden: "keep" },
  internal: {
    content_hash: "abc",
    internal_settings: { scout_rationale: "Fleet buyers", coverage: { level: "good" }, open_questions: ["Region?"], thin_coverage: { level: "thin", uncovered_steps: [] } },
  },
  steps: [
    {
      key: "watch",
      lane: "buying_moments",
      position: 1,
      type: "watchlist",
      client_label: "Watch fleet operators",
      client_settings: { region: "North West", internal_hint: "x" },
      internal: {
        audience: { max_size: 250, sic: ["49410"] },
        role: "Fleet manager",
        scout_rationale: "Growing fleets",
        readiness: "ready",
        sources: [
          { position: 1, kind: "directory", adapter_status: "live", directory_source: { id: "d-1", code: "companies_house", name: "Companies House" } },
          { position: 2, kind: "custom", custom_source: { name: "Trade list", url: "https://example.org" } },
          { position: 3, kind: "provider", provider: "apollo" },
        ],
      },
      connection_status: "connected",
      queue_id: "q-1",
      key_needed: "None",
    },
    { key: "qualify", lane: "qualify", position: 2, type: "qualify", client_label: "Check fit", client_settings: {}, internal: { rules: ["10+ vans"], signal_ids: ["s1"] } },
  ],
};

test("internal_settings is read from review_version.internal", () => {
  assert.equal(reviewInternalSettings(reviewVersion).scout_rationale, "Fleet buyers");
  assert.deepEqual(reviewInternalSettings({ internal_settings: { older: true } }), { older: true });
  assert.deepEqual(reviewInternalSettings(null), {});
  assert.equal(reviewRawSettings(reviewVersion).internal_note_hidden, "keep");
});

test("match strictness and coverage read the nested internal_settings", () => {
  const pending = draftVersionSettings({ draft_version: { status: "draft", settings: {}, internal: { internal_settings: { staff_strict_preserved: true } } } }, "live");
  assert.equal(pending?.internal.staff_strict_preserved, true);
  assert.equal(readStoredCoverage(reviewVersion)?.thin, true);
});

test("staff step parse keeps the whole internal and the build status; the client parse is unchanged", () => {
  const steps = parseStaffSteps(reviewVersion.steps);
  assert.equal(steps.length, 2);
  assert.equal(steps[0].position, 1);
  assert.equal((steps[0].internal?.audience as { max_size: number }).max_size, 250);
  assert.equal(steps[0].internal?.scout_rationale, "Growing fleets");
  assert.equal(steps[0].client_settings.internal_hint, "x");
  assert.equal(steps[0].setup.connectionStatus, "connected");
  assert.equal(steps[0].setup.queueId, "q-1");
  assert.equal(steps[1].internal?.rules instanceof Array, true);
  const client = parseSteps(reviewVersion.steps);
  assert.equal("internal" in client[0], false);
  const fresh = asStaffSteps([{ key: "new", lane: "qualify", type: "qualify", client_label: "New", client_settings: {} }]);
  assert.equal(fresh[0].internal, null);
});

test("staff save keeps internal_settings and step internal", () => {
  const steps = parseStaffSteps(reviewVersion.steps);
  const hidden = reviewInternalSettings(reviewVersion);
  const settings = reviewRawSettings(reviewVersion);
  const carry = definitionForStaffSave({ steps, settings, internalSettings: hidden, mode: "carry" });
  assert.equal((carry.internal_settings as Record<string, unknown>).scout_rationale, "Fleet buyers");
  assert.equal((carry.settings as Record<string, unknown>).internal_note_hidden, "keep");
  const carried = carry.steps as Array<Record<string, unknown>>;
  assert.equal("internal" in carried[0], false, "unedited internal is left to the engine");

  const explicit = definitionForStaffSave({ steps, settings, internalSettings: hidden, mode: "explicit" });
  const watch = (explicit.steps as Array<Record<string, unknown>>)[0].internal as Record<string, unknown>;
  assert.equal(watch.scout_rationale, "Growing fleets");
  assert.deepEqual(watch.audience, { max_size: 250, sic: ["49410"] });
  assert.deepEqual(watch.directory_source_ids, ["d-1"]);
  assert.deepEqual(watch.custom_sources, [{ name: "Trade list", url: "https://example.org" }]);
  assert.deepEqual(watch.providers, ["apollo"]);
  assert.equal("sources" in watch, false);
  assert.equal("readiness" in watch, false);
  assert.deepEqual((explicit.steps as Array<Record<string, unknown>>)[1].internal, { rules: ["10+ vans"], signal_ids: ["s1"] });

  const edited = definitionForStaffSave({
    steps,
    settings,
    internalSettings: hidden,
    mode: "carry",
    editedInternal: { watch: { audience: { max_size: 100 }, role: "Ops director" } },
  });
  const editedWatch = (edited.steps as Array<Record<string, unknown>>)[0].internal as Record<string, unknown>;
  assert.equal(editedWatch.role, "Ops director");
  assert.deepEqual(editedWatch.directory_source_ids, ["d-1"], "editing a step keeps its sources");
  assert.equal("internal" in (edited.steps as Array<Record<string, unknown>>)[1], false);
});

test("removals carry a reason and only for steps that are gone", () => {
  const steps = parseStaffSteps(reviewVersion.steps);
  const out = definitionForStaffSave({
    steps: steps.filter((step) => step.key !== "qualify"),
    settings: {},
    internalSettings: {},
    mode: "carry",
    removals: [{ key: "qualify", reason: "  Duplicate check  " }, { key: "watch", reason: "still here" }],
  });
  assert.deepEqual(out.removals, [{ key: "qualify", reason: "Duplicate check" }]);
  assert.equal(removalReasonIssue("no"), "Give a reason of at least 5 characters.");
  assert.equal(removalReasonIssue("x".repeat(501)), "Keep the reason to 500 characters or fewer.");
  assert.equal(removalReasonIssue("Not needed"), null);
});

test("admin-written source inputs are sent as they are", () => {
  const out = stepInternalForSave({ sources: [{ directory_source: { id: "d-1" } }] }, { directory_source_ids: ["d-9"] });
  assert.deepEqual(out, { directory_source_ids: ["d-9"] });
});

test("companies-to-watch editor accepts 1..2000 or No limit only", () => {
  assert.equal(audienceSizeText({ audience: { max_size: 250 } }), "250");
  assert.equal(audienceSizeText(null), "");
  const ok = withAudienceSize({ audience: { sic: ["1"] } }, "2000");
  assert.equal(ok.ok && (ok.internal.audience as Record<string, unknown>).max_size, 2000);
  const none = withAudienceSize({}, "No limit");
  assert.equal(none.ok, true);
  assert.equal(audienceSizeText(none.ok ? none.internal : null), "No limit");
  const cleared = withAudienceSize({ audience: { max_size: 5 } }, "");
  assert.deepEqual(cleared.ok && cleared.internal.audience, {});
  for (const bad of ["0", "2001", "12.5", "-3", "lots", "1e3"]) {
    const result = withAudienceSize({}, bad);
    assert.equal(result.ok, false, bad);
    assert.equal(!result.ok && result.error, "Use a whole number from 1 to 2,000, or No limit.");
  }
});

test("JSON editors refuse invalid JSON, non-objects and a bad max_size", () => {
  assert.equal(parseJsonObject("{", "internal").ok, false);
  assert.equal(parseJsonObject("[1]", "internal").ok, false);
  assert.equal(parseJsonObject('{"audience":{"max_size":5000}}', "internal").ok, false);
  assert.equal(parseJsonObject('{"audience":{"max_size":0}}', "internal").ok, false);
  const fine = parseJsonObject('{"audience":{"max_size":"300"}}', "internal");
  assert.equal(fine.ok && (fine.value.audience as Record<string, unknown>).max_size, 300);
  assert.deepEqual(parseJsonObject("", "internal_settings"), { ok: true, value: {} });
});

test("hidden setup lists internal_settings and staff settings", () => {
  const rows = hiddenSetupRows(reviewInternalSettings(reviewVersion), reviewRawSettings(reviewVersion));
  const labels = rows.map((row) => row.label);
  assert.equal(labels[0], "coverage");
  assert.ok(labels.includes("scout_rationale"));
  assert.ok(labels.includes("thin_coverage"));
  assert.ok(labels.includes("settings.pipeline_settings"));
  assert.ok(labels.includes("settings.qualification_rules.list_spec"));
});

test("admin edit mode follows the version state", () => {
  assert.equal(staffEditMode({ canEdit: true, versionStatus: "draft", sequenceStatus: "draft" }), "edit");
  assert.equal(staffEditMode({ canEdit: true, versionStatus: "changes_requested", sequenceStatus: "live" }), "edit");
  assert.equal(staffEditMode({ canEdit: true, versionStatus: "awaiting_approval", sequenceStatus: "draft" }), "edit_before_approving");
  assert.equal(staffEditMode({ canEdit: true, versionStatus: "live", sequenceStatus: "live" }), "new_draft");
  assert.equal(staffEditMode({ canEdit: true, versionStatus: "live", sequenceStatus: "paused" }), "new_draft");
  assert.equal(staffEditMode({ canEdit: false, versionStatus: "draft", sequenceStatus: "draft" }), "none");
  assert.equal(staffEditMode({ canEdit: true, versionStatus: "live", sequenceStatus: "archived" }), "none");
  assert.equal(newDraftLabel("paused"), "Edit lead pipeline");
  assert.equal(newDraftLabel("draft"), "Open as a draft");
});

function fakeCalls(options: { withdrawFails?: boolean; saveFails?: boolean } = {}) {
  const seen: Array<{ call: string; args: unknown }> = [];
  const calls: StaffDraftCalls = {
    withdraw: async (versionId, note) => {
      seen.push({ call: "withdraw", args: { versionId, note } });
      if (options.withdrawFails) throw new Error("refused");
      return { applied: true, sequence: { latest_version: { version_id: versionId, version: 4, status: "withdrawn" } } };
    },
    save: async (input) => {
      seen.push({ call: "save", args: input });
      if (options.saveFails) throw new Error("conflict");
      return { applied: true, version_id: "v-5", version: 5 };
    },
  };
  return { calls, seen };
}

test("edit before approving withdraws, then saves the full definition", async () => {
  const { calls, seen } = fakeCalls();
  const definition = { steps: [], internal_settings: { scout_rationale: "kept" } };
  const out = await editBeforeApproving(calls, { versionId: "v-4", version: 4, sequenceId: "s-1", definition });
  assert.deepEqual(out, { versionId: "v-5" });
  assert.deepEqual(seen.map((row) => row.call), ["withdraw", "save"]);
  assert.deepEqual(seen[0].args, { versionId: "v-4", note: WITHDRAW_NOTE });
  const saved = seen[1].args as { expectedVersion: number; definition: unknown };
  assert.equal(saved.expectedVersion, 4);
  assert.equal(saved.definition, definition);
});

test("edit before approving reports each partial failure plainly", async () => {
  const first = fakeCalls({ withdrawFails: true });
  await assert.rejects(editBeforeApproving(first.calls, { versionId: "v-4", version: 4, sequenceId: "s-1", definition: {} }), /nothing changed/);
  assert.deepEqual(first.seen.map((row) => row.call), ["withdraw"]);
  const second = fakeCalls({ saveFails: true });
  await assert.rejects(editBeforeApproving(second.calls, { versionId: "v-4", version: 4, sequenceId: "s-1", definition: {} }), /pulled back from approval, but the editable draft could not be opened/);
});

test("editing a live pipeline goes to the open draft, or saves a new one", async () => {
  const open = fakeCalls();
  const existing = await openDraftForEdit(open.calls, {
    sequence: { latest_version: { version_id: "v-9", version: 9, status: "draft" } },
    currentVersionId: "v-8",
    fallbackVersion: 8,
    sequenceId: "s-1",
    definition: {},
  });
  assert.deepEqual(existing, { versionId: "v-9", existing: true });
  assert.equal(open.seen.length, 0);
  const fresh = fakeCalls();
  const made = await openDraftForEdit(fresh.calls, {
    sequence: { latest_version: { version_id: "v-8", version: 8, status: "live" } },
    currentVersionId: "v-8",
    fallbackVersion: 1,
    sequenceId: "s-1",
    definition: {},
  });
  assert.deepEqual(made, { versionId: "v-5", existing: false });
  assert.equal((fresh.seen[0].args as { expectedVersion: number }).expectedVersion, 8);
});

test("admin list: Paused and All views from admin_sequences", () => {
  const result = {
    sequences: [
      { sequence_id: "a", client_id: "c1", status: "live", latest_version: { version_id: "a2", version: 2, status: "draft" }, live_version: { version_id: "a1", version: 1 } },
      { sequence_id: "b", client_id: "c1", status: "paused", latest_version: { version_id: "b3", version: 3, status: "live" }, live_version: { version_id: "b3", version: 3 } },
      { sequence_id: "c", client_id: "c2", status: "draft", latest_version: { version_id: "c1", version: 1, status: "awaiting_approval" } },
      { sequence_id: "d", client_id: "c2", status: "archived", latest_version: { version_id: "d1", version: 1, status: "live" } },
    ],
  };
  assert.deepEqual(pipelineCardItems(result, "paused").map((item) => item.versionId), ["b3"]);
  const all = pipelineCardItems(result, "all");
  assert.deepEqual(all.map((item) => item.versionId), ["a2", "b3", "c1"]);
  assert.equal(pipelineCardVersion(all[0]), 2);
  assert.deepEqual(pipelineCardItems(result, "all", "c2").map((item) => item.sequenceId), ["c"]);
  assert.deepEqual(pipelineCardCounts(result), { paused: 1, all: 3 });
  const tabs = withPipelineTabs([{ id: "awaiting_approval", label: "Awaiting approval", count: 1 }, { id: "live", label: "Live", count: 2 }, { id: "withdrawn", label: "Withdrawn", count: 0 }], { paused: 1, all: 3 });
  assert.deepEqual(tabs.map((tab) => tab.id), ["awaiting_approval", "live", "paused", "withdrawn", "all"]);
});

test("client screens do not import the Admin setup view", () => {
  for (const file of ["components/sequences/sequence-detail.tsx", "components/sequences/sequence-list.tsx", "components/sequences/step-editor.tsx"]) {
    const source = readFileSync(path.join(root, file), "utf8");
    assert.equal(source.includes("staff-pipeline"), false, file);
    assert.equal(source.includes("staff-setup"), false, file);
  }
});

function sig(key: string, extra: Record<string, unknown> = {}, lane = "buying_moments", type = "signal") {
  return { key, lane, type, client_label: key, client_settings: {}, ...extra };
}

const eventSteps = parseStaffSteps([
  sig("s_move", { internal: { role: "main" } }),
  sig("s_award"),
  sig("s_epc", { client_settings: { role: "confirming" } }),
  sig("s_planning"),
  sig("x_insolvency", { internal: { role: "suppressor" } }),
  sig("research", {}, "get_to_know_them", "research"),
  sig("contacts", {}, "get_to_know_them", "find_contacts"),
  sig("fit", {}, "good_fit", "qualify"),
  sig("email", {}, "reach_out", "email_draft"),
]);
const eventSettings = (extra: Record<string, unknown> = {}) => ({
  start_mode: "event_led",
  signal_chain: {
    window_days: 60,
    require_confirming: false,
    triggers: [
      { step_key: "s_move", role: "main", why_now: { angle: "New premises" } },
      { step_key: "s_planning", role: "confirming" },
    ],
    ...extra,
  },
});

function groupIds(result: ReturnType<typeof groupSetupSteps>) {
  return result.groups.map((group) => [group.id, group.items.map((entry) => entry.step.key)]);
}

test("signal role resolves from internal, then client_settings, then triggers, then main", () => {
  const settings = eventSettings();
  const byKey = (key: string) => eventSteps.find((step) => step.key === key)!;
  assert.equal(stepRole(byKey("s_move"), settings), "main");
  assert.equal(stepRole(byKey("x_insolvency"), settings), "suppressor");
  assert.equal(stepRole(byKey("s_epc"), settings), "confirming");
  assert.equal(stepRole(byKey("s_planning"), settings), "confirming");
  assert.equal(stepRole(byKey("s_award"), settings), "main");
  const both = { key: "k", internal: { role: "suppressor" }, client_settings: { role: "confirming" } };
  assert.equal(stepRole(both, { signal_chain: { triggers: [{ step_key: "k", role: "main" }] } }), "suppressor");
  assert.equal(stepRole({ key: "k", internal: null, client_settings: { role: "monitor" } }, {}), "monitor");
  assert.equal(stepRole({ key: "k", internal: { role: "nonsense" }, client_settings: {} }, { signal_chain: [{ step_key: "k", role: "confirming" }] }), "confirming");
  assert.equal(stepAngle(settings, "s_move"), "New premises");
  assert.equal(stepAngle(settings, "s_award"), null);
  assert.equal(chainTriggers({ signal_chain: [{ step_key: "a" }, "bad"] }).length, 1);
  assert.equal(startModeOf({}), "event_led");
  assert.equal(startModeOf({ start_mode: "audience_led" }), "audience_led");
});

test("event-led grouping: OR entry triggers, confirming gate off, exclusions, sequential steps", () => {
  const result = groupSetupSteps(eventSteps, eventSettings());
  assert.equal(result.startMode, "event_led");
  assert.deepEqual(groupIds(result), [
    ["main", ["s_move", "s_award"]],
    ["confirming", ["s_epc", "s_planning"]],
    ["suppressor", ["x_insolvency"]],
    ["sequence", ["research", "contacts", "fit", "email"]],
  ]);
  const [main, confirming, suppressor, sequence] = result.groups;
  assert.equal(main.badge, "OR");
  assert.equal(main.title, "Entry triggers (OR — any match creates a lead)");
  assert.equal(main.items[0].angle, "New premises");
  assert.equal(confirming.title, "Confirming signals (AND gate OFF — informational only)");
  assert.equal(confirming.badge, null);
  assert.equal(suppressor.badge, "NOT");
  assert.equal(sequence.title, "Sequential steps (run in order)");
  assert.deepEqual(sequence.items.map((entry) => entry.order), [1, 2, 3, 4]);
});

test("event-led grouping: AND gate on names the window and the 90 day cap", () => {
  const on = groupSetupSteps(eventSteps, eventSettings({ require_confirming: true }));
  const confirming = on.groups.find((group) => group.id === "confirming")!;
  assert.equal(confirming.title, "Confirming signals (AND gate ON — requires one within 60 days)");
  assert.equal(confirming.badge, "AND");
  assert.equal(confirming.note, "An entry trigger AND any one of these.");
  const long = groupSetupSteps(eventSteps, eventSettings({ require_confirming: true, window_days: 120 }));
  assert.match(long.groups.find((group) => group.id === "confirming")!.note ?? "", /capped at 90 days/);
  const short = groupSetupSteps(eventSteps, eventSettings({ require_confirming: true, window_days: 14 }));
  assert.equal(short.groups.find((group) => group.id === "confirming")!.title, "Confirming signals (AND gate ON — requires one within 14 days)");
  const defaulted = groupSetupSteps(eventSteps, { start_mode: "event_led", signal_chain: { require_confirming: true } });
  assert.match(defaulted.groups.find((group) => group.id === "confirming")!.title, /within 30 days/);
  const noConfirming = groupSetupSteps(eventSteps.filter((step) => step.key !== "s_epc" && step.key !== "s_planning"), eventSettings({ require_confirming: true }));
  assert.equal(noConfirming.groups.some((group) => group.id === "confirming"), false);
  assert.match(noConfirming.groups[0].note ?? "", /no confirming steps/);
  const legacy = groupSetupSteps(eventSteps, { signal_chain: [{ step_key: "s_epc", role: "confirming" }] });
  assert.match(legacy.groups.find((group) => group.id === "confirming")!.title, /AND gate OFF/);
});

test("audience-led grouping: watchlist, monitoring signals (OR), exclusions (NOT), sequential", () => {
  const steps = parseStaffSteps([
    sig("watch", {}, "buying_moments", "watchlist"),
    sig("m1", { internal: { role: "monitor" } }),
    sig("m2", { internal: { role: "monitor" } }),
    sig("x_insolvency", { internal: { role: "suppressor" } }),
    sig("fit", {}, "good_fit", "qualify"),
    sig("email", {}, "reach_out", "email_draft"),
  ]);
  const result = groupSetupSteps(steps, { start_mode: "audience_led", signal_chain: { require_confirming: true } });
  assert.equal(result.startMode, "audience_led");
  assert.deepEqual(groupIds(result), [
    ["watchlist", ["watch"]],
    ["monitor", ["m1", "m2"]],
    ["suppressor", ["x_insolvency"]],
    ["sequence", ["fit", "email"]],
  ]);
  assert.equal(result.groups[0].title, "Watchlist");
  assert.equal(result.groups[1].title, "Monitoring signals (OR — any hit promotes a watching firm)");
  assert.equal(result.groups[1].badge, "OR");
  assert.equal(result.groups[2].title, "Exclusions (NOT — suppressor)");
  assert.deepEqual(result.groups[3].items.map((entry) => entry.order), [1, 2]);
});

test("confirming window accepts whole days 1..365 only", () => {
  assert.deepEqual(parseWindowDays("30"), { ok: true, value: 30 });
  assert.deepEqual(parseWindowDays(" 1 "), { ok: true, value: 1 });
  assert.deepEqual(parseWindowDays("365"), { ok: true, value: 365 });
  for (const bad of ["0", "366", "12.5", "-3", "", "abc", "1e2", "30 days"]) assert.equal(parseWindowDays(bad).ok, false, bad);
  assert.equal(confirmingWindowDays({}), 30);
  assert.equal(confirmingWindowDays({ signal_chain: { window_days: 45 } }), 45);
  assert.equal(confirmingWindowDays({ signal_chain: { window_days: 400 } }), 30);
  assert.equal(signalChainIssue({ signal_chain: { window_days: 0 } }) !== null, true);
  assert.equal(signalChainIssue({ signal_chain: { window_days: 366 } }) !== null, true);
  assert.equal(signalChainIssue({ signal_chain: { window_days: 1.5 } }) !== null, true);
  assert.equal(signalChainIssue({ signal_chain: { require_confirming: "yes" } }) !== null, true);
  assert.equal(signalChainIssue({ signal_chain: { window_days: 90, require_confirming: null } }), null);
  assert.equal(signalChainIssue({ signal_chain: [] }), null);
  assert.equal(signalChainIssue({}), null);
});

test("the confirming gate is off by default and keeps existing triggers", () => {
  assert.equal(requireConfirming({}), false);
  assert.equal(requireConfirming({ signal_chain: { require_confirming: null } }), false);
  assert.equal(requireConfirming({ signal_chain: [{ step_key: "a" }] }), false);
  const turnedOn = withConfirmingGate(eventSettings(), { requireConfirming: true });
  assert.equal((turnedOn.signal_chain as Record<string, unknown>).require_confirming, true);
  assert.equal((turnedOn.signal_chain as Record<string, unknown>).window_days, 60);
  assert.equal(chainTriggers(turnedOn).length, 2);
  const fromLegacy = withConfirmingGate({ start_mode: "event_led", signal_chain: [{ step_key: "a", role: "main" }] }, { requireConfirming: true });
  assert.deepEqual(fromLegacy.signal_chain, { window_days: 30, require_confirming: true, triggers: [{ step_key: "a", role: "main" }] });
  const fromNothing = withConfirmingGate({ start_mode: "event_led" }, { windowDays: 45 });
  assert.deepEqual(fromNothing.signal_chain, { window_days: 45, require_confirming: false, triggers: [] });
  assert.equal(requireConfirming(withConfirmingGate(eventSettings({ require_confirming: true }), { requireConfirming: false })), false);
});

test("a role change syncs the trigger entry; a legacy chain is left alone", () => {
  const settings = eventSettings();
  const changed = withTriggerEdit(settings, "s_move", { role: "confirming", angle: "  Moved in  " });
  const entry = chainTriggers(changed).find((item) => item.step_key === "s_move")!;
  assert.equal(entry.role, "confirming");
  assert.deepEqual(entry.why_now, { angle: "Moved in" });
  assert.equal(chainTriggers(settings)[0].role, "main", "the original is not mutated");
  const added = withTriggerEdit(settings, "s_award", { role: "suppressor" });
  assert.deepEqual(chainTriggers(added).at(-1), { step_key: "s_award", role: "suppressor" });
  const cleared = withTriggerEdit(settings, "s_move", { angle: "" });
  assert.equal("why_now" in chainTriggers(cleared)[0], false);
  const legacy = { signal_chain: [{ step_key: "a", role: "main" }] };
  assert.equal(withTriggerEdit(legacy, "a", { role: "confirming" }), legacy);
  assert.equal(withTriggerEdit({}, "a", { role: "confirming" }) !== null, true);
});

test("a staff save keeps the signal chain, the gate, the window and the updated step role", () => {
  const steps = eventSteps.map((step) => (step.key === "s_award" ? { ...step, internal: { role: "confirming" } } : step));
  const settings = withTriggerEdit(withConfirmingGate(eventSettings(), { requireConfirming: true, windowDays: 45 }), "s_award", { role: "confirming" });
  const definition = definitionForStaffSave({
    steps,
    settings,
    internalSettings: { scout_rationale: "kept" },
    mode: "carry",
    editedInternal: { s_award: { role: "confirming" } },
  });
  const chain = (definition.settings as Record<string, unknown>).signal_chain as Record<string, unknown>;
  assert.equal(chain.require_confirming, true);
  assert.equal(chain.window_days, 45);
  assert.equal((chain.triggers as unknown[]).length, 3);
  assert.deepEqual((chain.triggers as Array<Record<string, unknown>>)[0].why_now, { angle: "New premises" });
  assert.equal((definition.internal_settings as Record<string, unknown>).scout_rationale, "kept");
  const award = (definition.steps as Array<Record<string, unknown>>).find((step) => step.key === "s_award")!;
  assert.equal((award.internal as Record<string, unknown>).role, "confirming");
  const untouched = (definition.steps as Array<Record<string, unknown>>).find((step) => step.key === "s_move")!;
  assert.equal("internal" in untouched, false);
  const explicit = definitionForStaffSave({ steps, settings, internalSettings: {}, mode: "explicit" });
  assert.equal(((explicit.steps as Array<Record<string, unknown>>).find((step) => step.key === "x_insolvency")!.internal as Record<string, unknown>).role, "suppressor");
});

test("client screens import no admin modules", () => {
  const clientFiles = [
    "components/sequences/sequence-detail.tsx",
    "components/sequences/sequence-list.tsx",
    "components/sequences/step-editor.tsx",
    "lib/sequences/model.ts",
  ];
  for (const file of clientFiles) {
    const source = readFileSync(path.join(root, file), "utf8");
    assert.equal(/from\s+["'][^"']*(components\/admin|lib\/admin)/.test(source), false, file);
    assert.equal(source.includes("staff-pipeline"), false, file);
    assert.equal(source.includes("staff-setup"), false, file);
  }
});

const chainSettings = (): Record<string, unknown> => ({
  start_mode: "event_led",
  signal_chain: {
    window_days: 30,
    require_confirming: false,
    triggers: [
      { step_key: "s_a", role: "main", why_now: { angle: "New licence" } },
      { step_key: "s_b", role: "main" },
      { step_key: "x_insolvency", role: "suppressor" },
    ],
  },
});

test("removing a signal step takes its entry out of signal_chain.triggers, and Undo puts it back", () => {
  const saved = chainSettings();
  const removed = withoutTrigger(saved, "s_b");
  assert.deepEqual(chainTriggers(removed).map((item) => item.step_key), ["s_a", "x_insolvency"]);
  assert.equal(chainTriggers(saved).length, 3, "the original settings are not changed");
  assert.equal(withoutTrigger(saved, "s_missing"), saved);
  const back = withTriggerRestored(removed, saved, "s_b");
  assert.deepEqual(chainTriggers(back).map((item) => item.step_key), ["s_a", "x_insolvency", "s_b"]);
  assert.equal(withTriggerRestored(back, saved, "s_b"), back, "no second copy");
  assert.equal(withTriggerRestored(removed, saved, "s_none"), removed);
  const legacy = { signal_chain: [{ step_key: "s_a", role: "main" }] };
  assert.equal(withoutTrigger(legacy, "s_a"), legacy);
  assert.equal(withTriggerRestored(legacy, legacy, "s_a"), legacy);
});

test("a staff save never sends a trigger for a step that is not in the save", () => {
  const steps = parseStaffSteps([
    { key: "s_a", lane: "buying_moments", type: "signal", client_label: "A", internal: { role: "main" } },
    { key: "x_insolvency", lane: "buying_moments", type: "signal", client_label: "Insolvency", internal: { role: "suppressor" } },
  ]);
  const settings = chainSettings();
  const definition = definitionForStaffSave({ steps, settings, internalSettings: {}, mode: "explicit", removals: [{ key: "s_b", reason: "Not needed any more" }] });
  const sent = definition.settings as Record<string, unknown>;
  assert.deepEqual(chainTriggers(sent).map((item) => item.step_key), ["s_a", "x_insolvency"]);
  assert.deepEqual(definition.removals, [{ key: "s_b", reason: "Not needed any more" }]);
  assert.equal(chainTriggers(settings).length, 3, "the settings on screen are not changed");
  const kept = withoutDanglingTriggers(settings, new Set(["s_a", "s_b", "x_insolvency"]));
  assert.equal(chainTriggers(kept).length, 3);
  assert.equal((kept.signal_chain as Record<string, unknown>).window_days, 30);
  assert.deepEqual(withoutDanglingTriggers({ start_mode: "audience_led" }, new Set()), { start_mode: "audience_led" });
});

test("an audience-led pipeline awaiting approval can be pulled back with its whole definition", () => {
  const settings = { start_mode: "audience_led", signal_chain: { triggers: [{ role: "suppressor", why_now: null, step_key: "x_insolvency" }], window_days: 90 } };
  const steps = parseStaffSteps([
    { key: "w_audience", lane: "buying_moments", type: "watchlist", sources: [], position: 1, client_label: "TUPE advisers", client_settings: { summary: "TUPE advisers" }, internal: { audience: { max_size: "no limit", sic_prefixes: ["6910", "7022"] } } },
    { key: "x_insolvency", lane: "buying_moments", type: "signal", sources: [], position: 2, client_label: "Leave out companies in insolvency", client_settings: {}, internal: { role: "suppressor" } },
  ]);
  assert.equal(staffEditMode({ canEdit: true, versionStatus: "awaiting_approval", sequenceStatus: "awaiting_approval" }), "edit_before_approving");
  const definition = definitionForStaffSave({ steps, settings, internalSettings: { coverage: { level: "thin" } }, mode: "explicit" });
  const sent = definition.steps as Array<Record<string, unknown>>;
  assert.deepEqual(sent.map((step) => step.key), ["w_audience", "x_insolvency"]);
  assert.deepEqual((sent[0].internal as Record<string, unknown>).audience, { max_size: "no limit", sic_prefixes: ["6910", "7022"] });
  assert.deepEqual(chainTriggers(definition.settings as Record<string, unknown>).map((item) => item.step_key), ["x_insolvency"]);
});
