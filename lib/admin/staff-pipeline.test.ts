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
