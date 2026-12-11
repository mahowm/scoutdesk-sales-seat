import assert from "node:assert/strict";
import test from "node:test";
import { logScoutToolCall, SCOUT_TOOL_LOG_META_KEYS, toolLogMeta, type ToolLogRpc } from "@/lib/scout/tool-log";

const SESSION = "11111111-1111-4111-8111-111111111111";

test("the meta allowlist matches the keys the engine accepts", () => {
  assert.deepEqual([...SCOUT_TOOL_LOG_META_KEYS], ["shown", "issue_count", "blocking_count"]);
});

test("propose_edits and submit_edits details send only allowlisted keys", () => {
  const meta = toolLogMeta({
    shown: true,
    issue_count: 2,
    blocking_count: 0,
    ops: [{ kind: "remove", reason: true }],
    outcome: "applied",
    batch_id: "batch-1",
    version_id: "ver-1",
  });
  assert.deepEqual(meta, { shown: true, issue_count: 2, blocking_count: 0 });
});

test("widening the allowlist lets the extra keys through", () => {
  const meta = toolLogMeta({ shown: false, issue_count: 0, blocking_count: 0, outcome: "applied", version_id: "ver-2" }, [
    ...SCOUT_TOOL_LOG_META_KEYS, "outcome", "version_id",
  ]);
  assert.deepEqual(meta, { shown: false, issue_count: 0, blocking_count: 0, outcome: "applied", version_id: "ver-2" });
});

test("non-numeric counts fall back to zero", () => {
  assert.deepEqual(toolLogMeta({ shown: false, issue_count: Number.NaN, blocking_count: Number.POSITIVE_INFINITY }), {
    shown: false, issue_count: 0, blocking_count: 0,
  });
});

test("a successful log sends the bare tool name and allowed meta", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const rpc: ToolLogRpc = async (name, args) => {
    calls.push({ name, args });
    return { data: { ok: true, id: 7 }, error: null };
  };
  const lines: string[] = [];
  const ok = await logScoutToolCall(rpc, {
    sessionId: SESSION, tool: "log.submit_edits", actAs: null,
    detail: { shown: true, issue_count: 0, blocking_count: 0, outcome: "applied", batch_id: "b", version_id: "v" },
  }, (line) => lines.push(line));
  assert.equal(ok, true);
  assert.equal(lines.length, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "scout_log_tool_call");
  assert.equal(calls[0].args.p_tool, "submit_edits");
  assert.equal(calls[0].args.p_session_id, SESSION);
  assert.equal(calls[0].args.p_act_as_session, null);
  assert.deepEqual(calls[0].args.p_meta, { shown: true, issue_count: 0, blocking_count: 0 });
});

test("an ok:false refusal is logged with its reason and does not throw", async () => {
  const lines: string[] = [];
  const ok = await logScoutToolCall(async () => ({ data: { ok: false, reason: "meta_key_not_allowed" }, error: null }), {
    sessionId: SESSION, tool: "propose_edits", actAs: null, detail: { shown: true, issue_count: 1, blocking_count: 0 },
  }, (line) => lines.push(line));
  assert.equal(ok, false);
  assert.deepEqual(lines, ["scout_log_tool_call refused: meta_key_not_allowed tool=propose_edits"]);
});

test("a missing or malformed response counts as a refusal", async () => {
  const lines: string[] = [];
  const ok = await logScoutToolCall(async () => ({ data: null, error: null }), {
    sessionId: SESSION, tool: "update_draft", actAs: null, detail: { shown: false, issue_count: 0, blocking_count: 0 },
  }, (line) => lines.push(line));
  assert.equal(ok, false);
  assert.deepEqual(lines, ["scout_log_tool_call refused: unknown tool=update_draft"]);
});

test("an RPC error is logged with its code", async () => {
  const lines: string[] = [];
  const ok = await logScoutToolCall(async () => ({ data: null, error: { code: "42501" } }), {
    sessionId: SESSION, tool: "submit_edits", actAs: "22222222-2222-4222-8222-222222222222", detail: { shown: false, issue_count: 1, blocking_count: 0 },
  }, (line) => lines.push(line));
  assert.equal(ok, false);
  assert.deepEqual(lines, ["scout_log_tool_call failed: 42501 tool=submit_edits"]);
});

test("a thrown error is caught and logged, never thrown to the caller", async () => {
  const lines: string[] = [];
  const ok = await logScoutToolCall(async () => {
    throw Object.assign(new Error("boom"), { code: "PGRST301" });
  }, {
    sessionId: SESSION, tool: "submit_edits", actAs: null, detail: { shown: false, issue_count: 0, blocking_count: 0 },
  }, (line) => lines.push(line));
  assert.equal(ok, false);
  assert.deepEqual(lines, ["scout_log_tool_call failed: PGRST301 tool=submit_edits"]);
});
