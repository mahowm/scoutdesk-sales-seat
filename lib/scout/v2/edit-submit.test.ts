import assert from "node:assert/strict";
import test from "node:test";
import { memoryStore } from "@/lib/scout/idempotency";
import { executeScoutJob, readScoutJob } from "@/lib/scout/jobs";
import { SUBMIT_FAILED_AUDIENCE_SIZE_LINE, SUBMIT_FAILED_LINE } from "@/lib/scout/submit-failure";
import { editOpsMemoryFrom, emptyEditState, submitSequenceEdits } from "@/lib/scout/v2/edit-ops";
import { V2_SAVED_LINE } from "@/lib/scout/v2/playbook";

type Reply = { data: unknown; error: { code?: string; message?: string } | null };

const applyOk: Reply = { data: { ok: true, version_id: "ver-4", content_hash: "hash-1", actions: [], steps: [], unexplained_removals: [], batch_id: "batch-1" }, error: null };
const pending = { ...emptyEditState("seq-13", "ver-4", "hash-1"), pendingOps: [{ op: "replace", key: "r_email", client_label: "Intro email" }], changeSummary: "Clearer email" };

test("edit path: the after-send step runs only once the send has gone through", async () => {
  const order: string[] = [];
  const saved = await submitSequenceEdits({
    rpc: async (name) => {
      order.push(name);
      return name === "apply_sequence_edits" ? applyOk : { data: { applied: true }, error: null };
    },
    state: pending,
    actAs: null,
    afterSubmit: async () => { order.push("after"); },
  });
  assert.equal(saved.saved, true);
  assert.deepEqual(order, ["apply_sequence_edits", "submit_sequence_for_approval", "after"]);
  assert.equal(saved.submitFailure ?? null, null);
});

test("edit path: a failed send never runs the after-send step and says nothing was sent", async () => {
  const lines: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { lines.push(args.join(" ")); };
  let order: string[] = [];
  let failed;
  try {
    for (const [message, expected] of [
      ["watchlist audience.max_size must be 1 to 2000 (or \"no limit\", which means the 2,000 cap)", SUBMIT_FAILED_AUDIENCE_SIZE_LINE],
      ["something else broke in core.seq_whatever", SUBMIT_FAILED_LINE],
    ] as const) {
      order = [];
      failed = await submitSequenceEdits({
        rpc: async (name) => {
          order.push(name);
          return name === "apply_sequence_edits" ? applyOk : { data: null, error: { code: "22023", message } };
        },
        state: pending,
        actAs: null,
        afterSubmit: async () => { order.push("after"); },
      });
      assert.equal(failed.saved, false);
      assert.equal(order.includes("after"), false);
      assert.equal(failed.submitFailure, expected);
      assert.equal(failed.state.pendingOps.length, 1);
      assert.equal(JSON.stringify(failed.forModel).includes("core."), false);
    }
  } finally {
    console.error = original;
  }
  assert.equal(lines.filter((line) => line.startsWith("scout_submit_failed path=edit_ops")).length, 2);
  assert.equal(lines.some((line) => /eyJ|service_role|apikey/i.test(line)), false);
});

test("edit path: a pipeline already awaiting approval is not a failure", async () => {
  const saved = await submitSequenceEdits({
    rpc: async (name) => name === "apply_sequence_edits" ? applyOk : { data: null, error: { code: "55000", message: "only a draft can be submitted (this version is awaiting approval)" } },
    state: pending,
    actAs: null,
  });
  assert.equal(saved.saved, true);
});

test("edit path: a bad audience size already in the pending changes is stopped before the engine", async () => {
  const calls: string[] = [];
  const bad = { ...pending, pendingOps: [{ op: "add", lane: "buying_moments", step: { key: "w_audience", type: "watchlist", client_label: "Who we watch", internal: { audience: { max_size: { max_staff: 100 } } } } }] };
  const saved = await submitSequenceEdits({ rpc: async (name) => { calls.push(name); return applyOk; }, state: bad, actAs: null });
  assert.equal(saved.saved, false);
  assert.deepEqual(calls, []);
});

const SESSION = "11111111-1111-4111-8111-111111111111";
const JOB = "33333333-3333-4333-8333-333333333333";

async function runEditSend(submit: Reply, options: { appendRefused?: boolean } = {}) {
  const store = memoryStore();
  await editOpsMemoryFrom(store as never).remember("user-1", SESSION, pending);
  const calls: string[] = [];
  const appends: string[] = [];
  let rounds = 0;
  const steps = [{ key: "r_email", lane: "reach_out", type: "email_draft", client_label: "Intro email", client_settings: {} }];
  await executeScoutJob({
    jobId: JOB,
    accessToken: "token",
    body: { messages: [], clientId: "c1", sessionId: SESSION },
    store,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic", NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" },
    fetchImpl: async () => {
      rounds += 1;
      if (rounds > 1) return new Response(JSON.stringify({ content: [{ type: "text", text: "Done, I've sent it to the ScoutDesk team." }] }), { headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ content: [{ type: "tool_use", id: "toolu_send", name: "submit_edits", input: { change_summary: "Clearer email" } }] }), { headers: { "content-type": "application/json" } });
    },
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
      schema() {
        return {
          rpc: async (name: string, args: Record<string, unknown> = {}) => {
            calls.push(name);
            const history = { messages: [{ message_id: 1, role: "user", content: "Yes, send it", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false };
            if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
            if (name === "scout_get_context") {
              return {
                data: {
                  client: { website: null },
                  purpose: "edit_sequence",
                  playbook_version: 2,
                  pipeline_context: {
                    sequence: { sequence_id: "seq-13", name: "Care homes", client_label: "Care homes", settings: {} },
                    structure: { latest: { version: 4, version_id: "ver-4", steps } },
                    edit_contract: { rpc: "sales.apply_sequence_edits", content_hash: "hash-1" },
                  },
                  history,
                },
                error: null,
              };
            }
            if (name === "scout_get_messages") return { data: history, error: null };
            if (name === "start_sequence_edit") return { data: { applied: true, scout_session_id: SESSION, version: 4, version_id: "ver-4", content_hash: "hash-1" }, error: null };
            if (name === "scout_pipeline_client_view") return { data: { version_id: "ver-4", content_hash: "hash-1", steps: steps.map((step) => ({ ...step, state: "runs_now" })) }, error: null };
            if (name === "apply_sequence_edits") return applyOk;
            if (name === "submit_sequence_for_approval") return submit;
            if (name === "scout_append_message") {
              appends.push(String(args.p_content || ""));
              if (options.appendRefused) return { data: null, error: { code: "PT409", message: "scout session is closed: open a new one" } };
              return { data: { applied: true }, error: null };
            }
            return { data: null, error: null };
          },
        };
      },
    } as never,
  });
  const job = await readScoutJob(store, "user-1", JOB);
  return { calls, appends, job, rounds };
}

test("edit chat: a successful send is shown, and stored only after the send", async () => {
  const sent = await runEditSend({ data: { applied: true }, error: null });
  assert.ok(sent.calls.indexOf("submit_sequence_for_approval") > 0);
  assert.ok(sent.calls.indexOf("scout_append_message") > sent.calls.indexOf("submit_sequence_for_approval"));
  assert.deepEqual(sent.appends, [V2_SAVED_LINE]);
  assert.equal(sent.job?.reply, V2_SAVED_LINE);
  assert.equal(sent.job?.handoff, true);
});

test("edit chat: when the closed chat refuses the stored line, the client still sees it", async () => {
  const sent = await runEditSend({ data: { applied: true }, error: null }, { appendRefused: true });
  assert.equal(sent.job?.reply, V2_SAVED_LINE);
  assert.equal(sent.job?.status, "done");
});

test("edit chat: a failed send stores and shows no sent line, and the chat stays open", async () => {
  const original = console.error;
  console.error = () => undefined;
  let sent: Awaited<ReturnType<typeof runEditSend>>;
  try {
    sent = await runEditSend({ data: null, error: { code: "22023", message: "watchlist audience.max_size must be 1 to 2000 (or \"no limit\", which means the 2,000 cap)" } });
  } finally {
    console.error = original;
  }
  assert.equal(sent.calls.includes("scout_close_session"), false);
  assert.equal(sent.appends.some((line) => /sent it|I've sent/i.test(line)), false);
  assert.equal(sent.job?.reply, SUBMIT_FAILED_AUDIENCE_SIZE_LINE);
  assert.deepEqual(sent.appends, [SUBMIT_FAILED_AUDIENCE_SIZE_LINE]);
  assert.notEqual(sent.job?.handoff, true);
});
