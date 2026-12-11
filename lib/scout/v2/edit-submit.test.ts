import assert from "node:assert/strict";
import test from "node:test";
import { memoryStore } from "@/lib/scout/idempotency";
import { executeScoutJob, readScoutJob } from "@/lib/scout/jobs";
import { SUBMIT_FAILED_AUDIENCE_SIZE_LINE, SUBMIT_FAILED_LINE } from "@/lib/scout/submit-failure";
import { AUDIENCE_SIZE_ISSUE } from "@/lib/scout/v2/audience-size";
import { dryRunFailure, editOpsMemoryFrom, emptyEditState, plainApplyIssue, submitSequenceEdits, type UnexpectedSubmitFailure } from "@/lib/scout/v2/edit-ops";
import { V2_SAVED_LINE } from "@/lib/scout/v2/playbook";

type Reply = { data: unknown; error: { code?: string; message?: string; details?: string; hint?: string } | null };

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

const sizeDetails = JSON.stringify({
  code: "invalid_audience_max_size",
  stage: "submit",
  stays_in: "draft",
  problems: [{ code: "invalid_audience_max_size", message: "The number of companies to watch needs to be a whole number from 1 to 2,000.", fix: "Use a whole number from 1 to 2000, or no limit.", step_key: "w_audience", path: ["steps", "w_audience", "internal", "audience", "max_size"], value: { max_staff: 100 } }],
});

test("edit path: an unexpected send failure is passed on once, and validation or permission errors are not", async () => {
  const original = console.error;
  console.error = () => undefined;
  const seen: UnexpectedSubmitFailure[] = [];
  try {
    for (const code of ["XX000", "", "42501", "22023"]) {
      const failed = await submitSequenceEdits({
        rpc: async (name) => name === "apply_sequence_edits" ? applyOk : { data: null, error: { code, message: "the database fell over" } },
        state: pending,
        actAs: null,
        onUnexpectedFailure: (failure) => seen.push(failure),
      });
      assert.equal(failed.saved, false);
      assert.equal(failed.submitFailure, SUBMIT_FAILED_LINE);
    }
  } finally {
    console.error = original;
  }
  assert.deepEqual(seen.map((item) => [item.stage, item.versionId, item.sqlstate]), [["submit", "ver-4", "XX000"], ["submit", "ver-4", null]]);
});

test("edit path: a raised apply error is passed on only when it is unexpected", async () => {
  const seen: UnexpectedSubmitFailure[] = [];
  for (const error of [
    { code: "XX000", message: "something broke" },
    { code: "22023", message: "bad value", details: sizeDetails },
    { code: "42501", message: "not allowed" },
    { code: "22023", message: "The number of companies to watch needs to be a whole number from 1 to 2,000.", details: sizeDetails },
  ]) {
    await submitSequenceEdits({
      rpc: async () => ({ data: null, error }),
      state: pending,
      actAs: null,
      onUnexpectedFailure: (failure) => seen.push(failure),
    });
  }
  assert.deepEqual(seen.map((item) => [item.stage, item.sqlstate]), [["apply", "XX000"]]);
});

test("0173: the engine's details JSON gives the tailored audience size line, whatever the message says", async () => {
  const original = console.error;
  console.error = () => undefined;
  try {
    const failed = await submitSequenceEdits({
      rpc: async (name) => name === "apply_sequence_edits" ? applyOk : { data: null, error: { code: "22023", message: "That lead pipeline cannot be sent yet.", details: sizeDetails, hint: "Nothing was sent." } },
      state: pending,
      actAs: null,
    });
    assert.equal(failed.submitFailure, SUBMIT_FAILED_AUDIENCE_SIZE_LINE);
  } finally {
    console.error = original;
  }
});

test("0173: a raised apply error and a dry-run error both give the audience size issue", () => {
  const raised = { code: "22023", message: "That lead pipeline needs a different number.", details: sizeDetails, hint: "Nothing was saved." };
  assert.equal(plainApplyIssue(raised), AUDIENCE_SIZE_ISSUE);
  const dry = {
    ok: false, applied: false, dry_run: true, version_id: "ver-4", content_hash: "hash-1",
    error: { sqlstate: "22023", message: "Please check the watch list size.", detail: "", hint: "Nothing was saved.", code: "invalid_audience_max_size", reason: JSON.parse(sizeDetails) },
  };
  const failure = dryRunFailure({ ...dry, errors: [dry.error] });
  assert.equal(failure?.issue, AUDIENCE_SIZE_ISSUE);
  assert.equal(failure?.stale, false);
  assert.notEqual(plainApplyIssue({ code: "22023", message: "bad", details: "{}" }, "fallback"), AUDIENCE_SIZE_ISSUE);
});
