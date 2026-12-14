import assert from "node:assert/strict";
import test from "node:test";
import { runScoutTurn } from "@/lib/scout/turn";
import { appendDraftFence, visibleDraft } from "@/lib/scout/v2/draft";
import { V2_LOCKED_INTRO } from "@/lib/scout/v2/playbook";
import { DRAFT_NOT_APPLIED_LINE, normaliseDraftPatch, unplacedPatchSteps, draftWithKeys } from "@/lib/scout/v2/draft-refusal";
import { DRAFT_UPDATED_LINE } from "@/lib/scout/v2/turn-failure";
import { resetReportDedupe } from "@/lib/errors/report";
import type { HandoffSequence } from "@/lib/scout/handoff";

const SESSION = "11111111-1111-4111-8111-111111111111";
const signal = (key: string, label: string) => ({ key, lane: "buying_moments", type: "signal", client_label: label, internal: { role: "main" } });
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const text = (value: string) => json({ content: [{ type: "text", text: value }], stop_reason: "end_turn" });
const call = (id: string, input: unknown) => ({ type: "tool_use", id, name: "update_draft", input });

/** The draft the client already has: four moments and the usual steps. */
function prior(): HandoffSequence {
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
const rows = (sequence: HandoffSequence) => sequence.steps as Array<Record<string, unknown>>;
const labelsOf = (draft: { steps: Array<{ label: string }> } | undefined | null) => (draft?.steps ?? []).map((step) => step.label);

type Stored = { draft: ReturnType<typeof visibleDraft>["draft"]; sequence: HandoffSequence | null };
let seeded: Promise<Stored> | null = null;

/** The draft and definition exactly as the portal stores them after a first build, so the next turn starts from real stored state. */
function seed(): Promise<Stored> {
  seeded ??= (async () => {
    let sequence: HandoffSequence | null = null;
    const first = await turn([() => json({ content: [call("t0", prior())] }), () => text("Here it is.")], null, (value) => { sequence = value; });
    return { draft: first.result.body.draft ?? null, sequence };
  })();
  return seeded;
}

/** A turn in a chat that already holds a draft. rounds[i] answers the i-th model call. */
async function turn(rounds: Array<(body: string) => Response>, stored?: Stored | null, onRemember?: (sequence: HandoffSequence | null) => void) {
  resetReportDedupe();
  if (stored === undefined) stored = await seed();
  const shown = stored?.draft ?? null;
  const requests: string[] = [];
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const memory = {
    recall: async () => ({ domain: "", industryKey: "", shortlist: [], facts: [], searches: 0, profileFacts: {}, sequence: stored?.sequence ?? undefined }),
    remember: async (_user: string, _session: string, value: { sequence?: HandoffSequence | null }) => { onRemember?.(value.sequence ?? null); },
  };
  const result = await runScoutTurn({
    supabase: {
      schema: () => ({
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push({ name, args });
          if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
          if (name === "scout_get_context") {
            return { data: { client: { name: "North" }, history: { messages: [
              { message_id: 1, role: "user", content: "Make me a draft.", suggestions: null, client_msg_id: "33333333-3333-4333-8333-333333333333" },
              { message_id: 2, role: "assistant", content: appendDraftFence(V2_LOCKED_INTRO + " Here is your draft.", shown), suggestions: null, client_msg_id: null },
              { message_id: 3, role: "user", content: "Please reword the new machinery moment.", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" },
            ], has_more: false } }, error: null };
          }
          return { data: null, error: null };
        },
      }),
    } as never,
    userId: "rename-user",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    homeworkMemory: memory,
    fetchImpl: async (_url: unknown, init?: { body?: unknown }) => {
      requests.push(String(init?.body ?? ""));
      const next = rounds[requests.length - 1] ?? rounds[rounds.length - 1];
      return next(String(init?.body ?? ""));
    },
    body: { messages: [], clientId: "c1", sessionId: SESSION, playbook: "v2" },
  });
  return { result, requests, calls };
}

test("a rename by key changes the label the client sees", async () => {
  const { result, requests } = await turn([
    () => json({ content: [call("t1", { steps: [{ key: "s_finance", client_label: "New machinery investment" }] })] }),
    () => text("Done. Anything else you'd like to change?"),
  ]);
  const labels = labelsOf(result.body.draft);
  assert.equal(labels.length, 9);
  assert.ok(labels.includes("New machinery investment"));
  assert.ok(!labels.includes("New machinery or finance"));
  assert.match(requests[1] ?? "", /changed\\?":\s*true/);
  assert.equal(result.body.reply, "Done. Anything else you'd like to change?");
});

test("a rename by key sent as label is read as the new client label", async () => {
  const { result } = await turn([
    () => json({ content: [call("t1", { steps: [{ key: "s_finance", label: "New machinery investment" }] })] }),
    () => text("Done."),
  ]);
  assert.ok(labelsOf(result.body.draft).includes("New machinery investment"));
  assert.equal(labelsOf(result.body.draft).length, 9);
});

test("one step renamed and the others re-sent without keys: renamed once, nothing doubled", async () => {
  const others = rows(prior()).filter((step) => step.key !== "s_finance").map((step) => ({ lane: step.lane, type: step.type, client_label: step.client_label }));
  const { result } = await turn([
    () => json({ content: [call("t1", { steps: [{ key: "s_finance", client_label: "New machinery investment" }, ...others] })] }),
    () => text("Done."),
  ]);
  const labels = labelsOf(result.body.draft);
  assert.equal(labels.length, 9);
  assert.equal(labels.filter((label) => label === "New machinery investment").length, 1);
  assert.ok(!labels.includes("New machinery or finance"));
});

test("a re-send that changes nothing says changed:false, is retried once, and is not reported as an update", async () => {
  const same = { steps: [{ key: "s_finance", client_label: "New machinery or finance" }] };
  const { result, requests } = await turn([
    () => json({ content: [call("t1", same)] }),
    () => json({ content: [call("t2", same)] }),
    () => text("Sorry, I could not change that one."),
  ]);
  assert.match(requests[1] ?? "", /changed\\?":\s*false/);
  assert.match(requests[1] ?? "", /The draft did not change/);
  assert.equal(requests.length, 3);
  assert.equal(result.body.reply, "Sorry, I could not change that one.");
  assert.equal(labelsOf(result.body.draft).length, 9);
});

test("a label-only step that matches nothing is refused, not added", async () => {
  const { result, requests } = await turn([
    () => json({ content: [call("t1", { steps: [{ client_label: "New machinery investment" }] })] }),
    () => text("That did not go through."),
  ]);
  assert.match(requests[1] ?? "", /I could not find/);
  assert.match(requests[1] ?? "", /changed\\?":\s*false/);
  assert.equal(labelsOf(result.body.draft).length, 9);
  assert.ok(!labelsOf(result.body.draft).includes("New machinery investment"));
});

test("the model says nothing after a draft call that changed nothing: the honest line, a 200, no alert body claiming a change", async () => {
  const same = { steps: [{ key: "s_finance", client_label: "New machinery or finance" }] };
  const empty = () => json({ content: [{ type: "text", text: "" }], stop_reason: "end_turn" });
  const { result, calls } = await turn([() => json({ content: [call("t1", same)] }), empty]);
  assert.equal(result.status, 200);
  assert.equal(result.body.reply, DRAFT_NOT_APPLIED_LINE);
  assert.notEqual(result.body.reply, DRAFT_UPDATED_LINE);
  const alert = calls.find((item) => item.name === "report_portal_error" && item.args.p_kind === "scout_turn_crashed");
  assert.match(String(alert?.args.p_body), /Draft changed this turn: no/);
  assert.match(String(alert?.args.p_body), /Why the model said nothing/);
});

test("the model says nothing after a draft call that did change the draft: the updated line", async () => {
  const empty = () => json({ content: [{ type: "text", text: "" }], stop_reason: "end_turn" });
  const { result, calls } = await turn([
    () => json({ content: [call("t1", { steps: [{ key: "s_finance", client_label: "New machinery investment" }] })] }),
    empty,
  ]);
  assert.equal(result.body.reply, DRAFT_UPDATED_LINE);
  assert.ok(labelsOf(result.body.draft).includes("New machinery investment"));
  const alert = calls.find((item) => item.name === "report_portal_error" && item.args.p_kind === "scout_turn_crashed");
  assert.match(String(alert?.args.p_body), /Draft changed this turn: yes/);
});

test("the model fails after a draft call that changed nothing: the honest line, not the updated line", async () => {
  const same = { steps: [{ key: "s_finance", client_label: "New machinery or finance" }] };
  const { result } = await turn([() => json({ content: [call("t1", same)] }), () => new Response(JSON.stringify({ error: { type: "api_error" } }), { status: 500 })]);
  assert.equal(result.status, 200);
  assert.equal(result.body.reply, DRAFT_NOT_APPLIED_LINE);
});

test("the next turn's prompt lists the step keys, so a rename can name its step", async () => {
  const { requests } = await turn([() => text("Which one?")]);
  assert.match(requests[0] ?? "", /current_steps/);
  assert.match(requests[0] ?? "", /s_finance/);
});

test("normaliseDraftPatch, unplacedPatchSteps and draftWithKeys", () => {
  assert.deepEqual(rows(normaliseDraftPatch({ steps: ["Alpha", { key: "k", label: "Beta" }, { key: "z", client_label: "Gamma", label: "x" }] } as unknown as HandoffSequence)),
    [{ client_label: "Alpha" }, { key: "k", client_label: "Beta" }, { key: "z", client_label: "Gamma", label: "x" }]);
  assert.deepEqual(unplacedPatchSteps(prior(), { steps: [{ client_label: "Brand new" }, { key: "s_award" }, { client_label: "check the company" }, signal("n1", "Fresh")] } as HandoffSequence), ["Brand new"]);
  assert.deepEqual(unplacedPatchSteps(null, { steps: [{ client_label: "Brand new" }] } as HandoffSequence), []);
  const keyed = draftWithKeys({ name: "n" }, prior()) as { current_steps?: Array<{ key: string }> };
  assert.equal(keyed.current_steps?.[3]?.key, "s_finance");
  assert.deepEqual(draftWithKeys({ name: "n" }, null), { name: "n" });
});
