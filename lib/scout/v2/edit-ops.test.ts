import assert from "node:assert/strict";
import test from "node:test";
import { EDIT_CONFLICT_LINE } from "@/lib/scout/edit-save";
import { runScoutTurn } from "@/lib/scout/turn";
import {
  applyEditArgs,
  applyLabelReplace,
  attachResolvedSources,
  contentHashFromConflict,
  editOpLog,
  emptyEditState,
  modelViewFromEngine,
  normaliseOutgoingOp,
  proposeSequenceEdits,
  submitSequenceEdits,
  validateEditOps,
  type EditOp,
} from "@/lib/scout/v2/edit-ops";
import { fallbackPipelineFull, loadEditMaterials, loadScoutPipelineClientView, pipelineAsBuiltText, redactSourceNames } from "@/lib/scout/v2/pipeline-full";
import { scoutPromptParts } from "@/lib/scout/v2/prompt";
import { toolsForScoutChat } from "@/lib/scout/v2/tools";
import { fallbackVocabulary } from "@/lib/scout/v2/vocabulary";

const SESSION = "11111111-1111-4111-8111-111111111111";

test("a dry run records each op kind and whether it had a reason", () => {
  assert.deepEqual(editOpLog([
    { op: "replace", key: "r_email", client_label: "Intro" },
    { op: "remove", key: "r_call", reason: "We never phone." },
  ]), [
    { kind: "replace", reason: false },
    { kind: "remove", reason: true },
  ]);
});

test("a settings-only change is an object, and its keys reach Scout", () => {
  const empty = modelViewFromEngine({ ok: true, settings_changed: {}, actions: [], steps: [] }, 1);
  assert.deepEqual(empty.forModel.settings_changed, []);
  const changed = modelViewFromEngine({
    ok: true,
    settings_changed: { daily_intake_limit: { from: 50, to: 20 } },
    actions: [],
    steps: [],
  }, 1);
  assert.deepEqual(changed.forModel.settings_changed, ["daily_intake_limit"]);
  const listed = modelViewFromEngine({ ok: true, settings_changed: ["tone"], actions: [], steps: [] }, 0);
  assert.deepEqual(listed.forModel.settings_changed, ["tone"]);
});

test("edit tools replace the full-save tools, and a new chat keeps them", () => {
  const editing = toolsForScoutChat(undefined, true).map((tool) => tool.name);
  const fresh = toolsForScoutChat(undefined, false).map((tool) => tool.name);
  assert.equal(editing.includes("propose_edits"), true);
  assert.equal(editing.includes("submit_edits"), true);
  assert.equal(editing.includes("update_draft"), false);
  assert.equal(editing.includes("submit_sequences"), false);
  assert.deepEqual(fresh.filter((name) => name === "update_draft" || name === "submit_sequences"), ["update_draft", "submit_sequences"]);
});

test("a remove or a cleared source needs a reason, and staff fields are refused before the engine", () => {
  const removed = validateEditOps({ change_summary: "Drop the call", ops: [{ op: "remove", key: "r_call" }] });
  assert.match(removed.issues.join(" "), /reason/);
  const kept = validateEditOps({ change_summary: "Drop the call", ops: [{ op: "remove", key: "r_call", reason: "We never phone." }] });
  assert.equal(kept.issues.length, 0);
  const staff = validateEditOps({
    change_summary: "Notes",
    ops: [{ op: "set_setting", path: ["internal_settings", "source_notes"], value: { note: "secret" } }],
  });
  assert.match(staff.issues.join(" "), /Staff notes/);
  const strict = validateEditOps({
    change_summary: "Stricter",
    ops: [{ op: "set_setting", path: ["settings", "pipeline_settings", "match_strictness"], value: "strict" }],
  });
  assert.match(strict.issues.join(" "), /strict is not available/);
  const sourced = validateEditOps({
    change_summary: "Other sources",
    ops: [{ op: "replace", key: "m_inspection", sources: { directory_codes: ["src_new"] }, reason: "Use the other feed." }],
  });
  assert.equal(sourced.issues.length, 0);
  const stripped = validateEditOps({
    change_summary: "Drop a source",
    ops: [{ op: "replace", key: "m_inspection", sources: { directory_codes: [] } }],
  });
  assert.match(stripped.issues.join(" "), /reason/);
  const staffReplace = validateEditOps({
    change_summary: "Change the role",
    ops: [{ op: "replace", key: "m_inspection", internal: { role: "main", signal_ids: ["sig_new"] } }],
  });
  assert.match(staffReplace.issues.join(" "), /directory sources/);
  const added = validateEditOps({
    change_summary: "Add a moment",
    ops: [{
      op: "add",
      lane: "buying_moments",
      step: {
        key: "s_new",
        type: "signal",
        client_label: "New contract won",
        internal: { role: "main", signal_ids: ["sig_new"], audience: { description: "Care providers" } },
      },
    }],
  });
  assert.equal(added.issues.length, 0);
  assert.deepEqual((added.ops[0].step as { internal: unknown }).internal, { role: "main", signal_ids: ["sig_new"], audience: { description: "Care providers" } });
  const sent = normaliseOutgoingOp(sourced.ops[0]);
  assert.deepEqual(sent.sources, { directory_codes: ["src_new"] });
  assert.equal("internal" in sent, false);
  assert.equal("signal_ids" in sent, false);
  const sentAdd = normaliseOutgoingOp(added.ops[0]);
  assert.deepEqual((sentAdd.step as { internal: unknown }).internal, { role: "main", signal_ids: ["sig_new"], audience: { description: "Care providers" } });
  const named = validateEditOps({
    change_summary: "Rename a step",
    ops: [{ op: "replace", key: "s_award", client_label: "Care register notice" }],
  }, { sourceNames: ["Care register"] });
  assert.equal(named.issues[0], "That label names a source. Use a plain description.");
});

test("a dry run that returns ok false does not store the change, and a real apply retries one PT409", async () => {
  const state = emptyEditState("seq-1", "ver-1", "hash-1");
  const refused = await proposeSequenceEdits({
    rpc: async () => ({ data: { ok: false, error: { sqlstate: "22023", message: "op 1 (remove): remove needs a reason of 5 to 500 characters" } }, error: null }),
    state,
    actAs: null,
    toolInput: { change_summary: "Drop the wait", ops: [{ op: "remove", key: "r_wait", reason: "No wait between emails." }] },
  });
  assert.equal(refused.forModel.ok, false);
  assert.match(String((refused.forModel.issues as string[])[0]), /Change 1 \(remove\)/);
  assert.equal(refused.state.pendingOps.length, 0);

  let applies = 0;
  const saved = await submitSequenceEdits({
    rpc: async (name, args) => {
      if (name === "submit_sequence_for_approval") return { data: { applied: true }, error: null };
      applies += 1;
      if (applies === 1) return { data: null, error: { code: "PT409", message: "stale", details: "hash-2", hint: "current_content_hash=hash-2" } };
      assert.equal(args.p_expected_hash, "hash-2");
      assert.equal(args.p_dry_run, applies === 2);
      return { data: { ok: true, already_applied: applies > 2, version_id: "ver-2", content_hash: "hash-2", actions: [], steps: [], unexplained_removals: [] }, error: null };
    },
    state: { ...state, pendingOps: [{ op: "replace", key: "r_email", client_label: "Intro email" }], changeSummary: "Clearer email" },
    actAs: "act-1",
    reload: async () => ({ versionId: "ver-2", contentHash: "hash-2" }),
  });
  assert.equal(saved.saved, true);
  assert.equal(saved.forModel.submitted, true);
  assert.equal(saved.state.pendingOps.length, 0);
  assert.equal(contentHashFromConflict({ details: "hash-9", hint: "" }), "hash-9");
});

test("a stale dry run retries once with the content_hash from the response", async () => {
  const hashes: string[] = [];
  const outcome = await proposeSequenceEdits({
    rpc: async (_name, args) => {
      hashes.push(String(args.p_expected_hash));
      if (args.p_expected_hash === "hash-1") {
        return {
          data: {
            ok: false,
            content_hash: "hash-2",
            errors: [{ sqlstate: "PT409", message: "stale hash", hint: "current_content_hash=hash-2", op_index: 1 }],
            error: { sqlstate: "PT409", message: "stale hash" },
          },
          error: null,
        };
      }
      return { data: { ok: true, actions: [], steps: [], unexplained_removals: [], content_hash: "hash-2" }, error: null };
    },
    state: emptyEditState("seq-1", "ver-1", "hash-1"),
    actAs: null,
    toolInput: { change_summary: "Clearer email", ops: [{ op: "replace", key: "r_email", client_label: "Intro email" }] },
  });
  assert.deepEqual(hashes, ["hash-1", "hash-2"]);
  assert.equal(outcome.forModel.ok, true);
  assert.equal(outcome.state.contentHash, "hash-2");
  assert.equal(outcome.state.pendingOps.length, 1);
});

test("a second PT409 keeps the pending changes and says the pipeline changed", async () => {
  const state = { ...emptyEditState("seq-1", "ver-1", "hash-1"), pendingOps: [{ op: "move", key: "r_linkedin", before: "r_wait" }] as EditOp[], changeSummary: "Move LinkedIn" };
  let applies = 0;
  const blocked = await submitSequenceEdits({
    rpc: async (name, args) => {
      if (name !== "apply_sequence_edits") return { data: { applied: true }, error: null };
      applies += 1;
      if (args.p_dry_run === true) return { data: { ok: true, actions: [], steps: [], unexplained_removals: [] }, error: null };
      return { data: null, error: { code: "PT409", message: "stale", details: "hash-3", hint: "current_content_hash=hash-3" } };
    },
    state,
    actAs: null,
    reload: async () => ({ versionId: "ver-3", contentHash: "hash-3" }),
  });
  assert.equal(blocked.saved, false);
  assert.equal((blocked.forModel.issues as string[])[0], EDIT_CONFLICT_LINE);
  assert.equal(blocked.state.pendingOps.length, 1);
  assert.equal(blocked.state.stale, true);
  assert.ok(applies >= 2);
});

test("a conflict that then applies is logged as replayed, with the batch and version", async () => {
  let applies = 0;
  const saved = await submitSequenceEdits({
    rpc: async (name, args) => {
      if (name === "submit_sequence_for_approval") return { data: { applied: true }, error: null };
      if (name !== "apply_sequence_edits") return { data: null, error: null };
      applies += 1;
      if (applies === 1) return { data: null, error: { code: "PT409", message: "stale", details: "hash-9", hint: null } };
      return {
        data: {
          ok: true,
          version_id: "ver-9",
          content_hash: "hash-9",
          batch_id: "batch-9",
          actions: [],
          steps: [],
          settings_changed: {},
          dry_run: args.p_dry_run === true,
        },
        error: null,
      };
    },
    state: { ...emptyEditState("seq-1", "ver-1", "hash-1"), pendingOps: [{ op: "replace", key: "r_email", reason: "Clearer label" }], changeSummary: "Clearer" },
    actAs: null,
  });
  assert.equal(saved.saved, true);
  assert.equal(saved.submitLog?.outcome, "conflict_replayed");
  assert.equal(saved.submitLog?.batchId, "batch-9");
  assert.equal(saved.submitLog?.versionId, "ver-9");
});

test("already applied still submits once", async () => {
  const calls: string[] = [];
  const saved = await submitSequenceEdits({
    rpc: async (name) => {
      calls.push(name);
      if (name === "apply_sequence_edits") return { data: { ok: true, already_applied: true, version_id: "ver-4", content_hash: "hash-4", actions: [], steps: [], unexplained_removals: [] }, error: null };
      return { data: { applied: true }, error: null };
    },
    state: { ...emptyEditState("seq-1", "ver-4", "hash-4"), pendingOps: [{ op: "set_meta", name: "Care homes" }], changeSummary: "Rename" },
    actAs: null,
  });
  assert.equal(saved.saved, true);
  assert.equal(saved.submitLog?.outcome, "applied");
  assert.equal(saved.submitLog?.versionId, "ver-4");
  assert.equal(saved.submitLog?.batchId, null);
  assert.deepEqual(calls, ["apply_sequence_edits", "submit_sequence_for_approval"]);
  assert.equal(applyEditArgs({ versionId: "ver-4", ops: [], hash: "hash-4", summary: "Rename", dryRun: true, actAs: null }).p_dry_run, true);
});

test("a missing client view falls back, and a refused start never calls it", async () => {
  const calls: string[] = [];
  const client = {
    schema: () => ({
      rpc: async (name: string) => {
        calls.push(name);
        return { data: null, error: { code: "PGRST202", message: "Could not find the function sales.scout_pipeline_client_view" } };
      },
    }),
  };
  const context = {
    pipeline_context: {
      sequence: { sequence_id: "seq-1", name: "Care", client_label: "Care", settings: { tone: { voice: "calm" } } },
      structure: { latest: { steps: [{ key: "s_award", lane: "buying_moments", type: "signal", client_label: "Award", internal: { signal_ids: ["sig_secret"] }, directory_sources: [{ name: "Award notices" }] }] } },
    },
  };
  const missing = await loadEditMaterials({ supabase: client, sequenceId: "seq-1", actAs: null, context, start: { version_id: "ver-1", content_hash: "hash-1" }, startFailed: false });
  assert.equal(missing.blocked, null);
  assert.equal(missing.text.includes("Award notices"), false);
  assert.equal(missing.text.includes("sig_secret"), false);
  assert.match(missing.text, /s_award/);
  const fallback = fallbackPipelineFull(context);
  assert.equal(JSON.stringify(fallback).includes("Award notices"), false);
  const refusedCalls: string[] = [];
  const refused = await loadEditMaterials({
    supabase: { schema: () => ({ rpc: async (name: string) => { refusedCalls.push(name); return { data: { steps: [] }, error: null }; } }) },
    sequenceId: "seq-1",
    actAs: null,
    context,
    start: null,
    startFailed: true,
  });
  assert.match(refused.blocked || "", /can't open this lead pipeline/);
  assert.equal(refusedCalls.includes("scout_pipeline_client_view"), false);
  const present = await loadScoutPipelineClientView({
    schema: () => ({ rpc: async () => ({ data: { steps: [{ key: "s_award", source_kinds: ["directory"], source_count: 1, sources: [{ category: "Public contracts", status: "connected" }], state: "runs_now", required: true, runs_now: true }], coverage: { level: "good" }, readiness_status: "ready", redacted: ["internal", "source names"], version_id: "ver-1", content_hash: "hash-1" }, error: null }) }),
  }, { sequenceId: "seq-1", actAs: "act-1" });
  assert.equal(present.ok, true);
  if (present.ok) {
    const built = pipelineAsBuiltText(present.view);
    assert.match(built.text, /Redacted: internal, source names/);
    assert.match(built.text, /source_kinds/);
    assert.match(built.text, /Public contracts/);
    assert.match(built.text, /readiness_status/);
    assert.equal(built.text.includes("content_hash"), false);
  }
});

test("pending changes sit in the turn block, and the built pipeline sits in the stable block", () => {
  const parts = scoutPromptParts({
    pipelineContext: "{\"sequence\":1}",
    pipelineAsBuilt: "Staff only.\n{\"steps\":[]}",
    pendingChanges: "- Intro email: change (client_label)",
    editTurnNote: "The lead pipeline changed since the last message.",
  });
  assert.match(parts.stable, /PIPELINE AS BUILT/);
  assert.equal(parts.stable.includes("PENDING CHANGES"), false);
  assert.match(parts.turn, /PENDING CHANGES/);
  assert.match(parts.turn, /changed since the last message/);
  assert.equal(parts.turn.includes("PIPELINE AS BUILT"), false);
});

function richPipeline() {
  const inspection = {
    key: "m_inspection",
    lane: "buying_moments",
    type: "signal",
    client_label: "Inspection rating changed",
    client_settings: { summary: "A care rating has just changed." },
    condition: "rating moved down within 90 days",
    rationale: "They need help while the rating is fresh.",
    internal: {
      signal_ids: ["sig_cqc_a", "sig_cqc_b", "sig_jobs"],
      directory_sources: [
        { code: "src_cqc", name: "Care register", url: "https://example.test/cqc" },
        { code: "src_awards", name: "Award notices", url: "https://example.test/awards" },
        { code: "src_jobs", name: "Job adverts", url: "https://example.test/jobs" },
      ],
      custom_sources: [{ name: "Local board", url: "https://example.test/board", kind: "register", access_method: "public" }],
    },
  };
  const other = ["s_award", "s_hiring", "g_company", "f_fit", "f_assign", "r_contacts", "r_email", "r_wait", "r_call", "r_linkedin", "r_stop", "g_research"].map((key, index) => ({
    key,
    lane: index < 2 ? "buying_moments" : index < 6 ? "good_fit" : "reach_out",
    type: key.startsWith("r_") ? "email_draft" : "signal",
    client_label: `Step ${key}`,
    client_settings: { summary: `Summary for ${key}` },
    condition: `Condition for ${key}`,
    rationale: `Rationale for ${key}`,
  }));
  const steps = [inspection, ...other];
  assert.equal(steps.length, 13);
  const settings = {
    tone: { voice: "calm", formality: "plain" },
    signal_chain: { window_days: 90, triggers: [{ step_key: "s_award", role: "main", why_now: { angle: "Just won the work", first_touch_within_days: 14 } }] },
    exclusions: { rules: ["No NHS trusts"] },
    pipeline_settings: { refuse_insolvent: false, match_strictness: "signals_only" },
    internal_settings: {
      source_notes: ["n1", "n2", "n3", "n4", "n5", "n6"],
      open_questions: ["q1", "q2", "q3", "q4", "q5", "q6", "q7", "q8", "q9"],
      readiness: { note: "Most steps still need a feed." },
    },
  };
  return { steps, settings, inspection };
}

test("one label change leaves every other step of a 13-step pipeline byte-identical", () => {
  const { steps, settings, inspection } = richPipeline();
  const next = applyLabelReplace(steps, "r_email", "Intro email to the operations lead");
  assert.equal(next.length, 13);
  assert.deepEqual(next.map((step) => step.key), steps.map((step) => step.key));
  assert.equal(next.some((step) => step.key === "x_insolvency"), false);
  for (const before of steps) {
    if (before.key === "r_email") continue;
    assert.equal(JSON.stringify(next.find((step) => step.key === before.key)), JSON.stringify(before));
  }
  const after = next.find((step) => step.key === "m_inspection");
  assert.equal(JSON.stringify(after), JSON.stringify(inspection));
  assert.ok(after && "internal" in after);
  const internal = after.internal as typeof inspection.internal;
  assert.equal(internal.directory_sources.length, 3);
  assert.equal(internal.custom_sources[0].url, "https://example.test/board");
  assert.equal(internal.custom_sources[0].kind, "register");
  assert.equal(internal.custom_sources[0].access_method, "public");
  assert.deepEqual(internal.signal_ids, ["sig_cqc_a", "sig_cqc_b", "sig_jobs"]);
  assert.equal(after?.condition, inspection.condition);
  assert.equal(after?.rationale, inspection.rationale);
  assert.equal(after?.client_settings.summary, inspection.client_settings.summary);
  assert.equal(JSON.stringify(settings), JSON.stringify(settings));
  assert.equal(settings.internal_settings.source_notes.length, 6);
  assert.equal(settings.internal_settings.open_questions.length, 9);
  assert.equal(settings.tone.voice, "calm");
  assert.equal(settings.signal_chain.triggers[0].why_now.angle, "Just won the work");
});

test("an edit chat sends one op through apply_sequence_edits and never a full definition", async () => {
  const { steps, settings } = richPipeline();
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let request = "";
  let rounds = 0;
  const result = await runScoutTurn({
    supabase: {
      schema: () => ({
        rpc: async (name: string, args: Record<string, unknown> = {}) => {
          calls.push({ name, args });
          if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
          if (name === "scout_get_context") {
            return {
              data: {
                client: { website: null },
                purpose: "edit_sequence",
                playbook_version: 2,
                pipeline_context: {
                  sequence: { sequence_id: "seq-13", name: "Care homes", client_label: "Care homes", settings },
                  structure: { latest: { version: 4, version_id: "ver-4", steps } },
                  edit_contract: { rpc: "sales.apply_sequence_edits", content_hash: "hash-1" },
                },
                history: { messages: [{ message_id: 1, role: "user", content: "Make the email label clearer.", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false },
              },
              error: null,
            };
          }
          if (name === "start_sequence_edit") {
            assert.deepEqual(Object.keys(args).sort(), ["p_act_as_session", "p_sequence_id"]);
            return { data: { applied: true, scout_session_id: SESSION, version: 4, version_id: "ver-4", content_hash: "hash-1" }, error: null };
          }
          if (name === "scout_pipeline_client_view") {
            return {
              data: {
                version_id: "ver-4",
                content_hash: "hash-1",
                redacted: ["internal", "source names"],
                steps: steps.map((step) => ({ key: step.key, lane: step.lane, type: step.type, client_label: step.client_label, source_kinds: ["directory"], state: "runs_now" })),
              },
              error: null,
            };
          }
          if (name === "apply_sequence_edits") {
            return {
              data: {
                ok: true,
                dry_run: true,
                actions: [{ key: "r_email", label: "Intro email to the operations lead", action: "change", changed_fields: ["client_label"], reason: null }],
                steps: steps.map((step) => ({ key: step.key, lane: step.lane, type: step.type, label: step.key === "r_email" ? "Intro email to the operations lead" : step.client_label, state: "runs_now" })),
                settings_changed: [],
                unexplained_removals: [],
                warnings: ["staff warning that must stay out of the model view"],
              },
              error: null,
            };
          }
          return { data: null, error: null };
        },
      }),
    } as never,
    userId: "edit-ops-13",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async (_url, init) => {
      rounds += 1;
      if (!request) request = String(init?.body || "");
      if (rounds > 1) return new Response(JSON.stringify({ content: [{ type: "text", text: "I'll show you that change." }] }), { headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({
        content: [{
          type: "tool_use",
          id: "toolu_edit",
          name: "propose_edits",
          input: {
            change_summary: "Clearer email label",
            ops: [{ op: "replace", key: "r_email", client_label: "Intro email to the operations lead" }],
          },
        }],
      }), { headers: { "content-type": "application/json" } });
    },
    body: { messages: [], clientId: "c1", sessionId: SESSION, playbook: "v1" },
  });
  const names = calls.map((item) => item.name);
  assert.equal(names.includes("save_sequence_draft"), false);
  assert.equal(names.includes("scout_create_sequence"), false);
  assert.equal(names.includes("start_sequence_edit"), true);
  assert.equal(names.includes("scout_pipeline_client_view"), true);
  assert.equal(names.includes("scout_pipeline_full"), false);
  const applied = calls.filter((item) => item.name === "apply_sequence_edits");
  const logged = calls.find((item) => item.name === "scout_log_tool_call");
  assert.equal(logged?.args.p_tool, "propose_edits");
  assert.deepEqual(Object.keys(logged?.args.p_meta as object).sort(), ["blocking_count", "issue_count", "shown"]);
  assert.equal(applied.length, 1);
  assert.equal(applied[0].args.p_dry_run, true);
  assert.equal(applied[0].args.p_expected_hash, "hash-1");
  assert.equal(applied[0].args.p_version_id, "ver-4");
  const ops = applied[0].args.p_ops as EditOp[];
  assert.equal(ops.length, 1);
  assert.equal(ops[0].op, "replace");
  assert.equal(ops[0].key, "r_email");
  const payload = JSON.stringify(ops);
  assert.equal(payload.includes("sig_cqc_a"), false);
  assert.equal(payload.includes("rating moved down"), false);
  assert.equal(payload.includes("https://example.test/board"), false);
  assert.equal(payload.includes("x_insolvency"), false);
  assert.equal(payload.includes("source_notes"), false);
  assert.match(request, /PIPELINE AS BUILT/);
  assert.equal(request.includes("Care register"), false);
  assert.equal(request.includes("sig_cqc_a"), false);
  assert.equal(request.includes("rating moved down within 90 days"), false);
  assert.match(request, /"name":"propose_edits"/);
  assert.equal(request.includes("\"name\":\"update_draft\""), false);
  assert.equal(request.includes("\"name\":\"submit_sequences\""), false);
  assert.notEqual(result.body.handoff, true);
});

test("x_insolvency added in an edit chat attaches Gazette and Companies House only when insolvency_sources_active is true", async () => {
  const addInsolvency = (): EditOp[] => [{ op: "add", key: "x_insolvency", lane: "buying_moments", step: { key: "x_insolvency", type: "signal", client_label: "Leave out companies in insolvency" } } as EditOp];
  const noLookup = async () => { throw new Error("lookup should not run without signal ids"); };
  const codesOf = (ops: EditOp[]) => {
    const step = ops[0]?.step as Record<string, unknown> | undefined;
    const internal = step?.internal as Record<string, unknown> | undefined;
    return internal?.directory_codes;
  };
  const on = await attachResolvedSources(addInsolvency(), noLookup, true);
  assert.deepEqual(codesOf(on), ["the_gazette", "companies_house_streaming_api"]);
  assert.equal((on[0].step as Record<string, unknown>).role, "suppressor");
  const off = await attachResolvedSources(addInsolvency(), noLookup, false);
  assert.equal(codesOf(off), undefined);
  const defaulted = await attachResolvedSources(addInsolvency(), noLookup);
  assert.equal(codesOf(defaulted), undefined);

  for (const active of [true, false]) {
    const sent: EditOp[][] = [];
    await proposeSequenceEdits({
      rpc: async (_name, args) => {
        sent.push(args.p_ops as EditOp[]);
        return { data: { ok: true, actions: [], steps: [{ key: "x_insolvency" }], unexplained_removals: [], content_hash: "hash-1" }, error: null };
      },
      state: emptyEditState("seq-1", "ver-1", "hash-1"),
      actAs: null,
      vocabulary: { ...fallbackVocabulary(), insolvency_sources_active: active },
      lookup: noLookup,
      toolInput: { change_summary: "Leave out insolvent companies", ops: addInsolvency() },
    });
    const added = sent[0]?.find((op) => op.op === "add");
    assert.ok(added, "add op reaches the dry run");
    assert.deepEqual(codesOf([added]), active ? ["the_gazette", "companies_house_streaming_api"] : undefined);
  }
});
