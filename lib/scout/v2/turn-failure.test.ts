import assert from "node:assert/strict";
import test from "node:test";
import { runScoutTurn } from "@/lib/scout/turn";
import { completeScout, TOOL_THREW_RESULT } from "@/lib/scout/llm";
import { describeTurnFailure, DRAFT_UPDATED_LINE } from "@/lib/scout/v2/turn-failure";
import { resetReportDedupe } from "@/lib/errors/report";
import { isFailedReply } from "@/lib/scout/recover";

const SESSION = "11111111-1111-4111-8111-111111111111";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const draftCall = (id: string) => ({
  type: "tool_use",
  id,
  name: "update_draft",
  input: { client_label: "Roof owners", audience_summary: "Contractors who just won work", steps: [{ key: "s_award", client_label: "New contract won" }] },
});

function harness(fetchImpl: (round: number) => Response, extra: Record<string, unknown> = {}) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let round = 0;
  const run = () => runScoutTurn({
    supabase: {
      schema: () => ({
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push({ name, args });
          if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
          if (name === "scout_get_context") return { data: { client: { name: "North" }, history: { messages: [{ message_id: 1, role: "user", content: "Please reword the first moment.", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false } }, error: null };
          return { data: null, error: null };
        },
      }),
    } as never,
    userId: "failure-user",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async () => { round += 1; return fetchImpl(round); },
    body: { messages: [], clientId: "c1", sessionId: SESSION },
    ...extra,
  });
  return { run, calls, rounds: () => round };
}

/** Turn alerts only. The stub database also refuses the tool log row, which raises its own alert kind. */
const reports = (calls: Array<{ name: string; args: Record<string, unknown> }>) => calls.filter((item) => item.name === "report_portal_error" && item.args.p_kind === "scout_turn_crashed").map((item) => item.args);

test("the model fails after the draft changed: the turn still answers, returns the draft and tells staff why", async () => {
  resetReportDedupe();
  const h = harness((round) => (round === 1 ? json({ content: [draftCall("t1")] }) : json({ error: { type: "api_error" } }, 500)));
  const result = await h.run();
  assert.equal(result.status, 200);
  assert.equal(result.body.reply, DRAFT_UPDATED_LINE);
  assert.equal(result.body.draft?.name, "Roof owners");
  assert.equal(isFailedReply(result.body.reply || ""), false);
  const sent = reports(h.calls);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.p_kind, "scout_turn_crashed");
  assert.match(String(sent[0]?.p_fingerprint), /turn_model_error/);
  assert.match(String(sent[0]?.p_body), /model_500/);
});

test("the words round comes back empty after the draft changed: the turn answers and staff are told", async () => {
  resetReportDedupe();
  const h = harness((round) => (round === 1 ? json({ content: [draftCall("t1")] }) : json({ content: [{ type: "text", text: "" }], stop_reason: "end_turn" })));
  const result = await h.run();
  assert.equal(result.status, 200);
  assert.equal(result.body.reply, DRAFT_UPDATED_LINE);
  assert.equal(result.body.draft?.steps.length, 1);
  const sent = reports(h.calls);
  assert.equal(sent.length, 1);
  assert.match(String(sent[0]?.p_fingerprint), /turn_no_reply/);
});

test("the model fails before any draft change: the turn is still a plain failure, and staff are told", async () => {
  resetReportDedupe();
  const h = harness(() => json({ error: { type: "invalid_request_error" } }, 400));
  const result = await h.run();
  assert.equal(result.status, 502);
  assert.equal(result.body.draft, undefined);
  assert.equal(reports(h.calls).length, 1);
  assert.match(String(reports(h.calls)[0]?.p_body), /model_400/);
});

test("recovery: the next turn in the same chat answers normally after a failed one", async () => {
  resetReportDedupe();
  const failed = harness(() => json({ error: { type: "overloaded_error" } }, 529));
  assert.equal((await failed.run()).status, 502);
  const next = harness((round) => (round === 1 ? json({ content: [draftCall("t2")] }) : json({ content: [{ type: "text", text: "Done. Anything else you'd like to change?" }] })));
  const result = await next.run();
  assert.equal(result.status, 200);
  assert.equal(result.body.reply, "Done. Anything else you'd like to change?");
  assert.equal(result.body.draft?.name, "Roof owners");
  assert.equal(reports(next.calls).length, 0);
});

test("a note that cannot be kept does not fail the turn", async () => {
  resetReportDedupe();
  const memory = {
    recall: async () => ({ domain: "", industryKey: "", shortlist: [], facts: [], searches: 0, profileFacts: {} }),
    remember: async () => { throw new Error("blob store down"); },
  };
  const h = harness((round) => (round === 1 ? json({ content: [draftCall("t3")] }) : json({ content: [{ type: "text", text: "Done." }] })), { homeworkMemory: memory });
  const result = await h.run();
  assert.equal(result.status, 200);
  assert.equal(result.body.reply, "Done.");
  assert.equal(result.body.draft?.name, "Roof owners");
});

test("a tool that throws is told to the model as a failed call, and the model still answers", async () => {
  const seen: string[] = [];
  let round = 0;
  const reply = await completeScout({
    provider: "anthropic",
    apiKey: "test-key",
    model: "m",
    system: "s",
    messages: [{ role: "user", content: "Reword it" }],
    tools: [{ name: "update_draft", description: "d", input_schema: { type: "object" } }],
    fetchImpl: async (_url, init) => {
      round += 1;
      if (round === 1) return json({ content: [{ type: "tool_use", id: "t1", name: "update_draft", input: {} }] });
      seen.push(String(init?.body ?? ""));
      return json({ content: [{ type: "text", text: "That did not go through." }] });
    },
    onTool: async () => { throw new Error("remember failed"); },
  });
  assert.equal(reply, "That did not go through.");
  assert.match(seen.join(""), /nothing changed/);
  assert.equal(TOOL_THREW_RESULT.ok, false);
});

test("describeTurnFailure keeps a code and a short key-free message", () => {
  const failure = Object.assign(new Error("bad sk-abcdef123456 here"), { name: "ModelRoundError", status: 400 });
  assert.deepEqual(describeTurnFailure(failure), { name: "ModelRoundError", status: 400, code: "model_400", message: "bad [redacted] here" });
  assert.equal(describeTurnFailure("boom").code, "Error");
  assert.equal(describeTurnFailure({ name: "PostgrestError", code: "57014" }).code, "PostgrestError_57014");
});
