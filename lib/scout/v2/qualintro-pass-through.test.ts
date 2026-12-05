import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { jobKey, readScoutJob, scoutJobResponse } from "@/lib/scout/jobs";
import { isFailedReply } from "@/lib/scout/recover";
import { runScoutTurn } from "@/lib/scout/turn";
import { plainRpcStrings } from "@/lib/scout/v2/rpc-notices";
import { resetSeqVocabularyCacheForTests } from "@/lib/scout/v2/vocabulary";
import type { ScoutStore } from "@/lib/scout/idempotency";

const SAVE_WARNING = "Engine warning: coverage is thin for FullEnrich on this lead pipeline.";
const DRAFT_ISSUE = "Engine draft issue: signal coverage is not ready.";
const SUBMIT_ERROR = "Engine refused submit: a required step has no runnable source.";
const GENERIC = "Scout could not save that lead pipeline. You can fill in the form instead.";

const FIXTURES = ["qualintro-0002.json", "qualintro-0004.json"] as const;

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")) as Record<string, unknown>;
}

function marker(definition: Record<string, unknown>): string {
  const settings = definition.settings as { tone?: { style?: string } } | undefined;
  const style = settings?.tone?.style;
  if (!style) throw new Error("fixture has no tone style");
  return style;
}

test("mocked engine strings are copied off a Qualintro payload without being rewritten", () => {
  for (const name of FIXTURES) {
    const definition = fixture(name);
    const mocked = {
      warnings: [SAVE_WARNING],
      issues: [{ message: DRAFT_ISSUE }],
      problems: [SUBMIT_ERROR],
      handoff: definition,
    };
    assert.deepEqual(plainRpcStrings(mocked), [SAVE_WARNING, DRAFT_ISSUE, SUBMIT_ERROR]);
    assert.equal(JSON.stringify(mocked.handoff), JSON.stringify(definition));
  }
  assert.equal(isFailedReply(SUBMIT_ERROR), false);
  assert.equal(isFailedReply(SAVE_WARNING), false);
});

test("a job keeps engine notices and the submit refusal for the chat to show", async () => {
  const shown = scoutJobResponse({
    userId: "qual-user",
    status: "done",
    phase: "done",
    reply: "I can change that.",
    notices: [SAVE_WARNING],
    blocking: SUBMIT_ERROR,
  });
  assert.deepEqual(shown.notices, [SAVE_WARNING]);
  assert.equal(shown.blocking, SUBMIT_ERROR);
  const memory = new Map<string, unknown>();
  const store: ScoutStore = {
    async get(key) {
      return memory.get(key) ?? null;
    },
    async set(key, value) {
      memory.set(key, value);
    },
  };
  await store.set(jobKey("qual-user", "job-1"), {
    userId: "qual-user",
    status: "done",
    phase: "done",
    reply: "I can change that.",
    notices: [SAVE_WARNING],
    blocking: SUBMIT_ERROR,
  });
  const read = await readScoutJob(store, "qual-user", "job-1");
  assert.deepEqual(read?.notices, [SAVE_WARNING]);
  assert.equal(read?.blocking, SUBMIT_ERROR);
});

function salesRpc(calls: Array<{ name: string; args: Record<string, unknown> }>) {
  return async (name: string, args: Record<string, unknown> = {}) => {
    calls.push({ name, args });
    if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
    if (name === "scout_get_context") {
      return {
        data: {
          client: { name: "Qualintro" },
          history: { messages: [{ message_id: 1, role: "user", content: "Please save this lead pipeline.", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false },
        },
        error: null,
      };
    }
    if (name === "list_spec_validate") return { data: { usable: true, problems: [DRAFT_ISSUE] }, error: null };
    if (name === "scout_create_sequence") return { data: { ref: "SEQ-QUAL", version_id: "ver-qual", warnings: [SAVE_WARNING] }, error: null };
    if (name === "submit_sequence_for_approval") return { data: null, error: { message: SUBMIT_ERROR } };
    return { data: null, error: { code: "PGRST202", message: "missing" } };
  };
}

test("Qualintro drafts pass a mocked engine issue through to Scout and the UI", async () => {
  resetSeqVocabularyCacheForTests();
  let reachedEngine = false;
  for (const name of FIXTURES) {
    const definition = fixture(name);
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const toolResults: Array<Record<string, unknown>> = [];
    let round = 0;
    const result = await runScoutTurn({
      supabase: { schema: () => ({ rpc: salesRpc(calls) }) } as never,
      userId: `draft-${name}`,
      skipRateLimit: true,
      env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
      fetchImpl: async (_url, init) => {
        round += 1;
        const body = JSON.parse(String(init?.body)) as { messages?: Array<{ content?: unknown }> };
        for (const message of body.messages ?? []) {
          if (!Array.isArray(message.content)) continue;
          for (const block of message.content) {
            const row = block as { type?: string; content?: string };
            if (row.type === "tool_result" && row.content) toolResults.push(JSON.parse(row.content) as Record<string, unknown>);
          }
        }
        if (round === 1) {
          return new Response(JSON.stringify({
            content: [{ type: "tool_use", id: "toolu_draft", name: "update_draft", input: { sequences: [definition] } }],
          }), { headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({ content: [{ type: "text", text: "I can change that." }] }), { headers: { "content-type": "application/json" } });
      },
      body: { messages: [], clientId: "c1", sessionId: "11111111-1111-4111-8111-111111111111" },
    });
    assert.equal(calls.some((item) => item.name === "scout_create_sequence"), false);
    assert.equal((result.body.reply || "").includes(GENERIC), false);
    const told = toolResults.at(-1);
    assert.ok(told);
    if (calls.some((item) => item.name === "list_spec_validate")) {
      const issues = told.issues as unknown;
      assert.ok(Array.isArray(issues));
      assert.equal(issues.includes(DRAFT_ISSUE), true);
      assert.ok(result.body.notices?.includes(DRAFT_ISSUE));
      assert.equal(result.body.notices?.join("\n").includes("Our team will check that detail."), false);
      reachedEngine = true;
    } else {
      assert.equal(told.error, result.body.notices?.[0]);
      assert.equal(typeof told.error, "string");
      assert.notEqual(told.error, GENERIC);
    }
  }
  assert.equal(reachedEngine, true);
  resetSeqVocabularyCacheForTests();
});

test("Qualintro saves pass mocked engine warnings and the submit refusal through unchanged", async () => {
  resetSeqVocabularyCacheForTests();
  let reachedEngine = false;
  for (const name of FIXTURES) {
    const definition = fixture(name);
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const toolResults: Array<Record<string, unknown>> = [];
    let round = 0;
    const result = await runScoutTurn({
      supabase: { schema: () => ({ rpc: salesRpc(calls) }) } as never,
      userId: `save-${name}`,
      skipRateLimit: true,
      env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
      fetchImpl: async (_url, init) => {
        round += 1;
        const body = JSON.parse(String(init?.body)) as { messages?: Array<{ content?: unknown }> };
        for (const message of body.messages ?? []) {
          if (!Array.isArray(message.content)) continue;
          for (const block of message.content) {
            const row = block as { type?: string; content?: string };
            if (row.type === "tool_result" && row.content) toolResults.push(JSON.parse(row.content) as Record<string, unknown>);
          }
        }
        if (round === 1) {
          return new Response(JSON.stringify({
            content: [{ type: "tool_use", id: "toolu_submit", name: "submit_sequences", input: { sequences: [definition] } }],
          }), { headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({ content: [{ type: "text", text: "I can change that." }] }), { headers: { "content-type": "application/json" } });
      },
      body: { messages: [], clientId: "c1", sessionId: "11111111-1111-4111-8111-111111111111" },
    });
    const told = toolResults.at(-1);
    assert.ok(told);
    assert.equal((result.body.reply || "").includes(GENERIC), false);
    assert.notEqual(result.body.blocking, GENERIC);
    const created = calls.find((item) => item.name === "scout_create_sequence");
    if (created) {
      const sent = JSON.stringify(created.args.p_handoff);
      assert.equal(sent.includes(marker(definition)), true);
      assert.equal(told.error, SUBMIT_ERROR);
      assert.deepEqual(told.warnings, [SAVE_WARNING]);
      assert.equal(result.body.blocking, SUBMIT_ERROR);
      assert.ok(result.body.notices?.includes(SAVE_WARNING));
      assert.ok(result.body.notices?.includes(DRAFT_ISSUE));
      assert.equal(result.body.handoff, false);
      reachedEngine = true;
    } else {
      assert.equal(result.body.blocking, told.error);
      assert.equal(typeof result.body.blocking, "string");
      assert.equal((result.body.blocking || "").includes(GENERIC), false);
    }
  }
  assert.equal(reachedEngine, true);
  resetSeqVocabularyCacheForTests();
});
