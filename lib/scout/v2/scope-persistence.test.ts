import assert from "node:assert/strict";
import test from "node:test";
import { mergeDraftPatch } from "@/lib/scout/turn";
import { finishAlignment } from "@/lib/scout/v2/align";
import { applySignalResolution, dedupeStepSources, ensureInsolvencySources, placeContactsAfterQualify } from "@/lib/scout/v2/submit";
import { withCoverageSnapshot } from "@/lib/scout/v2/coverage";
import { handoffPayloads, type HandoffSequence } from "@/lib/scout/handoff";
import { emptyEditState, proposeSequenceEdits, submitSequenceEdits, type EditOp } from "@/lib/scout/v2/edit-ops";
import { definitionForStaffSave, parseStaffSteps } from "@/lib/admin/staff-pipeline";
import { fallbackVocabulary } from "@/lib/scout/v2/vocabulary";

const SCOPE = {
  keywords: ["roof", "cladding"],
  cpv_codes: ["45261000", "45262000"],
  exclude_terms: ["domestic"],
  regions: ["Yorkshire", "North West"],
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function scopeOf(sequence: unknown, key: string): unknown {
  const steps = Array.isArray(record(sequence)?.steps) ? record(sequence)!.steps as unknown[] : [];
  const step = steps.map(record).find((row) => row?.key === key);
  return record(step?.internal)?.scope;
}

function tenderSequence(): HandoffSequence {
  return {
    client_label: "Roof contracts",
    settings: {
      start_mode: "event_led",
      pipeline_settings: { refuse_insolvent: true, match_strictness: "signals_only" },
      qualification_rules: { list_spec: { sic_prefixes: ["4391"], regions: ["Yorkshire"] } },
    },
    steps: [
      { key: "s_award", lane: "buying_moments", type: "signal", client_label: "Wins a roofing contract", internal: { role: "main", signal_ids: ["sig_award"], scope: structuredClone(SCOPE) } },
      { key: "s_filings", lane: "buying_moments", type: "signal", client_label: "Files new accounts", internal: { role: "confirming", signal_ids: ["sig_filings"] } },
      { key: "f_fit", lane: "good_fit", type: "qualify", client_label: "Check they fit" },
      { key: "r_contacts", lane: "reach_out", type: "find_contacts", client_label: "Find the right person" },
      { key: "r_stop", lane: "reach_out", type: "stop", client_label: "Finish" },
    ],
  } as HandoffSequence;
}

const resolved = {
  available: true,
  byId: { sig_award: { source_refs: ["dir:contracts_finder"] }, sig_filings: { source_refs: ["dir:companies_house"] } },
};

test("update_draft keeps internal.scope through the merge and the draft alignment", async () => {
  const first = await finishAlignment(mergeDraftPatch(null, tenderSequence()), { vocabulary: fallbackVocabulary(), mode: "draft" });
  assert.equal(first.error, null);
  assert.deepEqual(scopeOf(first.sequence, "s_award"), SCOPE);
  assert.equal(scopeOf(first.sequence, "s_filings"), undefined, "a filings step gets no scope");
  // A later patch that only renames the step leaves the stored scope alone.
  const patched = mergeDraftPatch(first.sequence, { steps: [{ key: "s_award", client_label: "Wins a council roofing contract" }] } as HandoffSequence);
  const second = await finishAlignment(patched, { vocabulary: fallbackVocabulary(), mode: "draft" });
  assert.deepEqual(scopeOf(second.sequence, "s_award"), SCOPE);
  // A patch that narrows the keywords replaces that list only.
  const narrowed = mergeDraftPatch(second.sequence, { steps: [{ key: "s_award", internal: { scope: { keywords: ["flat roof"] } } }] } as HandoffSequence);
  assert.deepEqual(scopeOf(narrowed, "s_award"), { ...SCOPE, keywords: ["flat roof"] });
});

test("submit_sequences keeps internal.scope on the saved step", async () => {
  const aligned = await finishAlignment(tenderSequence(), { vocabulary: fallbackVocabulary(), mode: "save" });
  assert.equal(aligned.error, null);
  const prepared = withCoverageSnapshot(
    ensureInsolvencySources(dedupeStepSources(applySignalResolution(aligned.sequence, resolved)), true),
    { listSpecUsable: aligned.listSpecUsable },
  );
  const payload = handoffPayloads([prepared]).map((body) => ({ sequences: body.sequences.map(placeContactsAfterQualify) }))[0];
  const saved = payload.sequences[0];
  assert.deepEqual(scopeOf(saved, "s_award"), SCOPE);
  const award = (saved.steps as Array<Record<string, unknown>>).find((step) => step.key === "s_award");
  assert.deepEqual(record(award?.internal)?.directory_codes, ["dir:contracts_finder"], "sources still attach beside the scope");
  assert.equal(scopeOf(saved, "s_filings"), undefined);
});

test("an edit-chat add sends internal.scope to the engine unchanged, in the dry run and the submit", async () => {
  const seen: Array<{ name: string; ops: EditOp[] }> = [];
  const rpc = async (name: string, args: Record<string, unknown>) => {
    seen.push({ name, ops: (args.p_ops as EditOp[]) ?? [] });
    if (name === "submit_sequence_for_approval") return { data: { applied: true }, error: null };
    return { data: { ok: true, version_id: "ver-1", content_hash: "hash-1", actions: [], steps: [], unexplained_removals: [] }, error: null };
  };
  const proposed = await proposeSequenceEdits({
    rpc,
    state: emptyEditState("seq-1", "ver-1", "hash-1"),
    actAs: null,
    vocabulary: fallbackVocabulary(),
    lookup: async () => resolved,
    toolInput: {
      change_summary: "Add council roofing tenders as another way in",
      ops: [{
        op: "add",
        lane: "buying_moments",
        position: "first",
        step: { key: "s_tender", type: "signal", client_label: "Council puts roofing out to tender", internal: { role: "main", signal_ids: ["sig_award"], scope: structuredClone(SCOPE) } },
      }],
    },
  });
  assert.equal(proposed.forModel.ok, true);
  const dry = record(seen[0].ops[0].step);
  assert.deepEqual(record(dry?.internal)?.scope, SCOPE);
  assert.deepEqual(record(dry?.internal)?.directory_codes, ["dir:contracts_finder"]);
  const submitted = await submitSequenceEdits({ rpc, state: proposed.state, actAs: null, reload: async () => ({ versionId: "ver-1", contentHash: "hash-1" }) });
  assert.equal(submitted.saved, true);
  const applied = seen.filter((call) => call.name === "apply_sequence_edits").pop();
  assert.deepEqual(record(record(applied?.ops[0].step)?.internal)?.scope, SCOPE);
});

test("a staff save keeps internal.scope when the step's internal is sent", () => {
  const steps = parseStaffSteps([
    { key: "s_award", lane: "buying_moments", type: "signal", client_label: "Wins a roofing contract", internal: { role: "main", scope: structuredClone(SCOPE), readiness: { ok: true }, sources: [] } },
  ]);
  const explicit = definitionForStaffSave({ steps, settings: {}, internalSettings: {}, mode: "explicit" });
  assert.deepEqual(scopeOf(explicit, "s_award"), SCOPE);
  const edited = definitionForStaffSave({ steps, settings: {}, internalSettings: {}, mode: "carry", editedInternal: { s_award: { role: "monitor", scope: structuredClone(SCOPE) } } });
  assert.deepEqual(scopeOf(edited, "s_award"), SCOPE);
});
