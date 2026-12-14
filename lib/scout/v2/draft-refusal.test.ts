import assert from "node:assert/strict";
import test from "node:test";
import { mergeDraftPatch, runScoutTurn } from "@/lib/scout/turn";
import { alignHandoff } from "@/lib/scout/v2/submit";
import { addedDraftSteps, DRAFT_NOT_CHANGED_NOTE, draftStepSummary, refusedDraftFields } from "@/lib/scout/v2/draft-refusal";
import { offerFreshStart, UNFINISHED_CHAT_LINE } from "@/lib/scout/history";
import type { HandoffSequence } from "@/lib/scout/handoff";

const signal = (key: string, label: string) => ({ key, lane: "buying_moments", type: "signal", client_label: label, internal: { role: "main" } });

/** The SEQ-TSV2-0017 draft before the insolvency step: four moments and the usual steps. */
function storedDraft(): HandoffSequence {
  return {
    client_label: "Engineering and manufacturing firms growing",
    audience_summary: "UK engineering and manufacturing firms with 20 to 200 staff",
    settings: { pipeline_settings: { match_strictness: "open" } },
    steps: [
      signal("s_newsite", "New site or expansion"),
      signal("s_award", "New contract won"),
      signal("s_newswin", "New client announced"),
      signal("s_finance", "New machinery or finance"),
      { key: "g_company", lane: "get_to_know_them", type: "company_check", client_label: "Check the company" },
      { key: "f_fit", lane: "good_fit", type: "qualify", client_label: "Check the fit" },
      { key: "r_contacts", lane: "reach_out", type: "find_contacts", client_label: "Find the decision-maker" },
      { key: "r_email", lane: "reach_out", type: "email_draft", client_label: "Draft email" },
      { key: "r_handover", lane: "reach_out", type: "handover", client_label: "Hand the reply to your team" },
    ],
  };
}

const insolvency = { key: "x_insolvency", lane: "buying_moments", type: "signal", role: "suppressor", client_label: "Leave out companies in insolvency" };
const steps = (sequence: HandoffSequence) => (sequence.steps as Array<Record<string, unknown>>);

test("re-sending the whole draft without keys no longer doubles the steps", () => {
  const patch = { steps: steps(storedDraft()).map((step) => ({ lane: step.lane, type: step.type, client_label: step.client_label })) } as HandoffSequence;
  const merged = mergeDraftPatch(storedDraft(), patch);
  assert.equal(steps(merged).length, 9);
  assert.deepEqual(steps(merged).map((step) => step.key), steps(storedDraft()).map((step) => step.key));
  assert.equal(alignHandoff(merged, { mode: "draft" }).error, null);
});

test("a step re-sent under a guessed key matches by label and keeps the stored key", () => {
  const patch = { settings: { pipeline_settings: { refuse_insolvent: true } }, steps: [{ key: "s_machinery", lane: "buying_moments", type: "signal", client_label: "New machinery or finance" }, insolvency] } as HandoffSequence;
  const merged = mergeDraftPatch(storedDraft(), patch);
  assert.equal(steps(merged).length, 10);
  assert.equal(steps(merged).filter((step) => step.client_label === "New machinery or finance").length, 1);
  assert.equal(steps(merged).find((step) => step.client_label === "New machinery or finance")?.key, "s_finance");
  const aligned = alignHandoff(merged, { mode: "draft" });
  assert.equal(aligned.error, null);
  assert.ok(steps(aligned.sequence).some((step) => step.key === "x_insolvency"));
});

test("matching by key still wins, and a key that is already used is not matched again by label", () => {
  const patch = { steps: [{ key: "s_award", client_label: "New contract won (public or private)" }, { key: "s_award", client_label: "New client announced" }] } as HandoffSequence;
  const merged = mergeDraftPatch(storedDraft(), patch);
  assert.equal(steps(merged).find((step) => step.key === "s_award")?.client_label, "New contract won (public or private)");
  assert.equal(steps(merged).length, 10);
});

test("a fifth moment is still refused, and the refusal says nothing changed and lists the keys", () => {
  const patch = { steps: [signal("s_hiring", "Hiring engineers")] } as HandoffSequence;
  const merged = mergeDraftPatch(storedDraft(), patch);
  assert.match(String(alignHandoff(merged, { mode: "draft" }).error), /at most four signals/);
  const fields = refusedDraftFields(storedDraft(), patch);
  assert.equal(fields.changed, false);
  assert.ok(fields.note.startsWith(DRAFT_NOT_CHANGED_NOTE));
  assert.match(fields.note, /cannot remove a step/);
  assert.deepEqual(fields.added_as_new, ["Hiring engineers"]);
  assert.equal(fields.current_steps[3]?.key, "s_finance");
  assert.equal(fields.current_steps[3]?.role, "main");
});

test("addedDraftSteps ignores steps that match by key or label; summary skips empty steps", () => {
  assert.deepEqual(addedDraftSteps(storedDraft(), { steps: [{ key: "zz", client_label: "check the  company" }, { key: "s_award" }] } as HandoffSequence), []);
  assert.deepEqual(addedDraftSteps(null, { steps: [signal("a", "A")] } as HandoffSequence), []);
  assert.deepEqual(draftStepSummary({ steps: [{}, { key: "k" }] } as HandoffSequence), [{ key: "k", label: "", role: null }]);
});

test("a refused update_draft tells Scout nothing changed, in the tool result it reads", async () => {
  let round = 0;
  const toolResults: string[] = [];
  const result = await runScoutTurn({
    supabase: {
      schema: () => ({
        rpc: async (name: string) => {
          if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
          if (name === "scout_get_context") return { data: { client: { name: "North" }, history: { messages: [{ message_id: 1, role: "user", content: "Yes, let's go.", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false } }, error: null };
          return { data: null, error: null };
        },
      }),
    } as never,
    userId: "draft-refused-user",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async (_url: unknown, init?: { body?: unknown }) => {
      round += 1;
      if (round > 1) toolResults.push(String(init?.body ?? ""));
      if (round === 1) {
        return new Response(JSON.stringify({
          content: [
            { type: "tool_use", id: "toolu_first", name: "update_draft", input: storedDraft() },
            { type: "tool_use", id: "toolu_fifth", name: "update_draft", input: { steps: [signal("s_hiring", "Hiring engineers")] } },
          ],
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "That change did not go through." }] }), { headers: { "content-type": "application/json" } });
    },
    body: { messages: [], clientId: "c1", sessionId: "11111111-1111-4111-8111-111111111111" },
  });
  const sent = toolResults.join("\n");
  assert.match(sent, /Nothing changed/);
  assert.match(sent, /changed\\?":\s*false/);
  assert.match(sent, /current_steps/);
  assert.match(sent, /Hiring engineers/);
  assert.equal(result.body.draft?.steps.some((step) => step.label === "Hiring engineers"), false);
  assert.equal(result.body.draft?.steps.length, 9);
});

test("Start a new lead pipeline offers a choice only for an answered chat it reused", () => {
  const answered = [{ role: "assistant" }, { role: "user" }];
  assert.equal(offerFreshStart({ startNew: true, reused: true, messages: answered }), true);
  assert.equal(offerFreshStart({ startNew: true, reused: false, messages: answered }), false);
  assert.equal(offerFreshStart({ startNew: true, reused: true, messages: [{ role: "assistant" }] }), false);
  assert.equal(offerFreshStart({ startNew: false, reused: true, messages: answered }), false);
  assert.equal(offerFreshStart({ reused: true, messages: answered }), false);
  assert.doesNotMatch(UNFINISHED_CHAT_LINE, /sequence/i);
});
