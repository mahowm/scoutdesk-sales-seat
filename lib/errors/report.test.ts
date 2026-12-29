import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import {
  BODY_MAX,
  DEDUPE_MAX_ENTRIES,
  DEDUPE_WINDOW_MS,
  logRejectedReport,
  REPORT_KINDS,
  reportDedupeSize,
  reportFingerprint,
  reportPortalError,
  resetReportDedupe,
  scrubReportText,
  serverErrorReport,
  submitFailedReport,
  TITLE_MAX,
  turnCrashedReport,
  type ReportInput,
} from "@/lib/errors/report";
import { reportRouteFailure, withErrorReport } from "@/lib/errors/with-report";
import { memoryStore } from "@/lib/scout/idempotency";
import { beginScoutJob, createJobWriter, newScoutJob } from "@/lib/scout/jobs";
import { logScoutToolCall } from "@/lib/scout/tool-log";
import { engineProblems, isAudienceSizeError, plainSubmitFailure, SUBMIT_FAILED_AUDIENCE_SIZE_LINE, SUBMIT_FAILED_LINE, sqlstateOf } from "@/lib/scout/submit-failure";
import { parseNotifications } from "@/lib/sequences/model";
import { isErrorNotification, notificationHref } from "@/lib/sequences/notifications";

const VERSION = "22222222-2222-4222-8222-222222222222";
const SEQUENCE = "33333333-3333-4333-8333-333333333333";
const CLIENT = "11111111-1111-4111-8111-111111111111";
const SESSION = "44444444-4444-4444-8444-444444444444";

type Call = { fn: string; args: Record<string, unknown> };

function client(reply: unknown = { data: { ok: true }, error: null }) {
  const calls: Call[] = [];
  return {
    calls,
    schema(name: string) {
      assert.equal(name, "sales");
      return {
        rpc: (fn: string, args: Record<string, unknown>) => {
          calls.push({ fn, args });
          if (reply instanceof Error) return Promise.reject(reply);
          return Promise.resolve(reply);
        },
      };
    },
  };
}

const submitInput = (patch: Partial<ReportInput> = {}): ReportInput => ({
  ...submitFailedReport({ where: "edit_ops_submit", code: "XX000", sqlstate: "XX000", versionId: VERSION, sequenceId: SEQUENCE, clientId: CLIENT, actAsSession: SESSION }),
  ...patch,
});

beforeEach(() => resetReportDedupe());

test("only the four agreed kinds are sent, with the agreed arguments", async () => {
  assert.deepEqual([...REPORT_KINDS], ["portal_submit_failed", "portal_server_error", "scout_turn_crashed", "scout_log_rejected"]);
  const inputs: ReportInput[] = [
    submitInput(),
    serverErrorReport({ where: "scout_history", code: "http_500" }),
    turnCrashedReport({ where: "turn_crashed", code: "TypeError", clientId: CLIENT, actAsSession: SESSION }),
    logRejectedReport({ tool: "update_draft", reason: "meta_key_not_allowed" }),
  ];
  for (const input of inputs) {
    const db = client();
    const out = await reportPortalError(db, input);
    assert.deepEqual(out, { sent: true, reason: "sent" }, input.kind);
    assert.equal(db.calls.length, 1);
    assert.equal(db.calls[0].fn, "report_portal_error");
    assert.equal(db.calls[0].args.p_kind, input.kind);
    assert.deepEqual(Object.keys(db.calls[0].args).sort(), ["p_act_as_session", "p_body", "p_client_id", "p_fingerprint", "p_kind", "p_sequence_id", "p_title", "p_version_id"]);
  }
  const db = client();
  const out = await reportPortalError(db, { ...submitInput(), kind: "engine_down" as never });
  assert.deepEqual(out, { sent: false, reason: "skipped_kind" });
  assert.equal(db.calls.length, 0);
});

test("ids go through when they are real ids, and become null when they are not", async () => {
  const db = client();
  await reportPortalError(db, submitInput());
  assert.equal(db.calls[0].args.p_version_id, VERSION);
  assert.equal(db.calls[0].args.p_sequence_id, SEQUENCE);
  assert.equal(db.calls[0].args.p_client_id, CLIENT);
  assert.equal(db.calls[0].args.p_act_as_session, SESSION);
  resetReportDedupe();
  const other = client();
  await reportPortalError(other, submitInput({ versionId: "ver-1", sequenceId: null, clientId: "not-an-id", actAsSession: null }));
  assert.equal(other.calls[0].args.p_version_id, null);
  assert.equal(other.calls[0].args.p_client_id, null);
  assert.equal(other.calls[0].args.p_act_as_session, null);
});

test("validation (22023) and permission (42501) errors are never reported", async () => {
  for (const state of ["22023", "42501"]) {
    const db = client();
    assert.deepEqual(await reportPortalError(db, submitInput({ sqlstate: state, code: "unknown" })), { sent: false, reason: "skipped_expected" });
    assert.deepEqual(await reportPortalError(db, submitInput({ sqlstate: null, code: state })), { sent: false, reason: "skipped_expected" });
    assert.equal(db.calls.length, 0);
  }
  const db = client();
  assert.equal((await reportPortalError(db, submitInput({ sqlstate: "XX000" }))).sent, true);
  assert.equal(reportDedupeSize(), 1);
});

test("fingerprints follow kind:where:code:reference, and a refused log write collapses to kind:tool:reason", () => {
  assert.equal(reportFingerprint(submitInput()), `portal_submit_failed:edit_ops_submit:XX000:${VERSION}`);
  assert.equal(reportFingerprint(submitInput({ versionId: null })), `portal_submit_failed:edit_ops_submit:XX000:${SEQUENCE}`);
  assert.equal(reportFingerprint(submitInput({ versionId: null, sequenceId: null })), `portal_submit_failed:edit_ops_submit:XX000:${CLIENT}`);
  assert.equal(reportFingerprint(submitInput({ versionId: null, sequenceId: null, clientId: null })), "portal_submit_failed:edit_ops_submit:XX000:global");
  const a = logRejectedReport({ tool: "update_draft", reason: "meta_key_not_allowed" });
  const b = { ...logRejectedReport({ tool: "update_draft", reason: "meta_key_not_allowed" }), clientId: CLIENT, versionId: VERSION, actAsSession: SESSION };
  assert.equal(reportFingerprint(a), "scout_log_rejected:update_draft:meta_key_not_allowed");
  assert.equal(reportFingerprint(b), reportFingerprint(a));
  assert.equal(reportFingerprint({ ...a, code: "rpc_PT500" }), "scout_log_rejected:update_draft:rpc_PT500");
  assert.equal(reportFingerprint(submitInput({ where: "a b/c" })).includes(" "), false);
});

test("the same fingerprint is sent once in ten minutes, then again after the window", async () => {
  const db = client();
  const t0 = 1_000_000;
  assert.equal((await reportPortalError(db, submitInput(), { now: t0 })).reason, "sent");
  assert.equal((await reportPortalError(db, submitInput(), { now: t0 + 1000 })).reason, "deduped");
  assert.equal((await reportPortalError(db, submitInput(), { now: t0 + DEDUPE_WINDOW_MS - 1 })).reason, "deduped");
  assert.equal(db.calls.length, 1);
  assert.equal((await reportPortalError(db, submitInput({ versionId: "55555555-5555-4555-8555-555555555555" }), { now: t0 + 2000 })).reason, "sent");
  assert.equal((await reportPortalError(db, submitInput(), { now: t0 + DEDUPE_WINDOW_MS })).reason, "sent");
  assert.equal(db.calls.length, 3);
});

test("repeated refused log writes for one tool and reason are one report", async () => {
  const db = client();
  for (let i = 0; i < 5; i += 1) {
    await reportPortalError(db, logRejectedReport({ tool: "update_draft", reason: "meta_key_not_allowed", actAsSession: i % 2 ? SESSION : null }));
  }
  await reportPortalError(db, logRejectedReport({ tool: "propose_edits", reason: "meta_key_not_allowed" }));
  assert.equal(db.calls.length, 2);
});

test("the in-memory list cannot grow without limit", async () => {
  const db = client();
  for (let i = 0; i < DEDUPE_MAX_ENTRIES + 120; i += 1) {
    await reportPortalError(db, submitInput({ where: `site_${i}` }), { now: 5_000 + i });
  }
  assert.equal(reportDedupeSize() <= DEDUPE_MAX_ENTRIES, true);
  assert.equal(db.calls.length, DEDUPE_MAX_ENTRIES + 120);
  // The oldest entries were dropped, the newest are still remembered.
  assert.equal((await reportPortalError(db, submitInput({ where: `site_${DEDUPE_MAX_ENTRIES + 119}` }), { now: 9_000 })).reason, "deduped");
  assert.equal((await reportPortalError(db, submitInput({ where: "site_0" }), { now: 9_001 })).reason, "sent");
});

test("it never throws, whatever the database or the client does", async () => {
  const cases: unknown[] = [
    client(new Error("network down")),
    client({ data: null, error: { code: "PT500", message: "boom" } }),
    { schema: () => { throw new Error("no client"); } },
    { schema: () => ({ rpc: () => { throw new Error("sync throw"); } }) },
    {},
    null,
    undefined,
  ];
  for (const [index, item] of cases.entries()) {
    resetReportDedupe();
    const out = await reportPortalError(item as never, submitInput());
    assert.equal(out.sent, false, String(index));
  }
});

test("a database that never answers does not hold the caller up", async () => {
  let settle: (value: unknown) => void = () => {};
  // The report timeout is unref'd, so this runner needs one live handle until it fires.
  const hold = setInterval(() => {}, 1000);
  const hanging = {
    schema: () => ({
      rpc: () => new Promise((resolve) => {
        settle = resolve;
      }),
    }),
  };
  try {
    const started = Date.now();
    const out = await reportPortalError(hanging as never, submitInput(), { timeoutMs: 30 });
    assert.deepEqual(out, { sent: false, reason: "timeout" });
    assert.equal(Date.now() - started < 1000, true);
  } finally {
    clearInterval(hold);
    settle(null);
  }
});

test("title and body are plain, short and carry codes only", async () => {
  const db = client();
  const long = "x ".repeat(5000);
  await reportPortalError(db, {
    ...submitInput(),
    title: `<b>Send failed</b> ${long}`,
    body: `Bearer abcdefghijklmnop token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop mail me at jo@example.com key sb_secret_abcdefghijklmn ${"a".repeat(40)} ${long}`,
  });
  const args = db.calls[0].args;
  assert.equal(String(args.p_title).length <= TITLE_MAX, true);
  assert.equal(String(args.p_body).length <= BODY_MAX, true);
  assert.equal(/<|>/.test(String(args.p_title)), false);
  assert.equal(/eyJ|Bearer|jo@example|sb_secret|aaaaaaaaaaaaaaaa/.test(String(args.p_body)), false);
  assert.equal(scrubReportText(`ref ${VERSION}`, 200), `ref ${VERSION}`);
  assert.equal(scrubReportText(null, 10), "");
});

test("the wording is plain English with lead pipeline, and has no prompt or message text", () => {
  for (const input of [
    submitFailedReport({ where: "initial_build_submit", code: "XX000" }),
    turnCrashedReport({ where: "turn_timeout", code: "timeout" }),
    logRejectedReport({ tool: "update_draft", reason: "meta_too_large" }),
    serverErrorReport({ where: "scout_post", code: "http_500" }),
  ]) {
    assert.equal(input.title.length <= TITLE_MAX, true);
    assert.equal((input.body || "").length <= BODY_MAX, true);
    assert.equal(/sequence/i.test(`${input.title} ${input.body}`), false, input.kind);
    assert.equal(/\bprompt\b|system|message text/i.test(input.title), false);
  }
  assert.match(submitFailedReport({ where: "x", code: "y" }).title, /lead pipeline/);
});

test("a thrown route error and a 5xx are reported once for a signed-in caller, and a 4xx is not", async () => {
  const db = client();
  const signedIn = { ...db, auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) } };
  const request = new Request("https://app.example/api/x", { method: "POST" });
  const clientFor = async () => signedIn as never;
  const ok = withErrorReport("scout_history", async () => Response.json({ ok: true }), { clientFor });
  assert.equal((await ok(request)).status, 200);
  const notFound = withErrorReport("scout_history", async () => Response.json({}, { status: 404 }), { clientFor });
  assert.equal((await notFound(request)).status, 404);
  assert.equal(db.calls.length, 0);

  const failing = withErrorReport("scout_history", async () => Response.json({}, { status: 500 }), { clientFor });
  assert.equal((await failing(request)).status, 500);
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0].args.p_kind, "portal_server_error");
  assert.equal(db.calls[0].args.p_fingerprint, "portal_server_error:scout_history:http_500:global");

  const thrower = withErrorReport("scout_job_read", async () => { throw new TypeError("secret detail the client sent"); }, { clientFor });
  await assert.rejects(() => thrower(request), TypeError);
  assert.equal(db.calls.length, 2);
  assert.equal(db.calls[1].args.p_fingerprint, "portal_server_error:scout_job_read:thrown_TypeError:global");
  assert.equal(JSON.stringify(db.calls[1].args).includes("secret detail"), false);
});

test("a 5xx that something closer already reports is ignored, and a signed-out caller is never reported", async () => {
  const db = client();
  const request = new Request("https://app.example/api/scout", { method: "POST" });
  const signedIn = { ...db, auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) } };
  const quiet = withErrorReport("scout_post", async () => Response.json({}, { status: 503 }), { ignoreStatus: [503], clientFor: async () => signedIn as never });
  assert.equal((await quiet(request)).status, 503);
  assert.equal(db.calls.length, 0);

  const signedOut = { ...db, auth: { getUser: async () => ({ data: { user: null }, error: { message: "no" } }) } };
  await reportRouteFailure(request, "scout_post", "http_500", async () => signedOut as never);
  await reportRouteFailure(request, "scout_post", "http_500", async () => null);
  await reportRouteFailure(request, "scout_post", "http_500", async () => { throw new Error("no cookies"); });
  assert.equal(db.calls.length, 0);
});

test("a refused or failed log write is reported once, and reporting never writes another log row", async () => {
  const db = client();
  const calls: string[] = [];
  const rpc = async (name: string) => {
    calls.push(name);
    return { data: { ok: false, reason: "meta_key_not_allowed" }, error: null };
  };
  const lines: string[] = [];
  const detail = { shown: true, issue_count: 0, blocking_count: 0 };
  const onRejected = (rejection: { tool: string; reason: string; sqlstate: string | null }) => {
    void reportPortalError(db, logRejectedReport({ ...rejection, actAsSession: SESSION }));
  };
  assert.equal(await logScoutToolCall(rpc, { sessionId: SESSION, tool: "log.update_draft", detail, actAs: null }, (line) => lines.push(line), onRejected), false);
  assert.equal(await logScoutToolCall(rpc, { sessionId: SESSION, tool: "update_draft", detail, actAs: null }, (line) => lines.push(line), onRejected), false);
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0].args.p_kind, "scout_log_rejected");
  assert.equal(db.calls[0].args.p_fingerprint, "scout_log_rejected:update_draft:meta_key_not_allowed");
  assert.deepEqual(calls, ["scout_log_tool_call", "scout_log_tool_call"]);
  assert.equal(db.calls.some((call) => call.fn === "scout_log_tool_call"), false);

  const seen: Array<[string, string | null]> = [];
  const note = (r: { reason: string; sqlstate: string | null }) => seen.push([r.reason, r.sqlstate]);
  await logScoutToolCall(async () => ({ error: { code: "PT500" } }), { sessionId: SESSION, tool: "update_draft", detail, actAs: null }, () => undefined, note);
  await logScoutToolCall(async () => { throw Object.assign(new Error("x"), { code: "ECONNRESET" }); }, { sessionId: SESSION, tool: "update_draft", detail, actAs: null }, () => undefined, note);
  await logScoutToolCall(async () => ({ data: { ok: true } }), { sessionId: SESSION, tool: "update_draft", detail, actAs: null }, () => undefined, note);
  assert.deepEqual(seen, [["rpc_PT500", "PT500"], ["thrown_ECONNRESET", "ECONNRESET"]]);
  // A reporter that throws changes nothing.
  assert.equal(await logScoutToolCall(rpc, { sessionId: SESSION, tool: "update_draft", detail, actAs: null }, () => undefined, () => { throw new Error("boom"); }), false);
});

test("staff error alerts open the lead pipeline, else the client, and never the homepage", () => {
  const kinds = ["portal_submit_failed", "portal_server_error", "scout_turn_crashed", "scout_log_rejected", "engine_stage_failed", "db_migration_failed"];
  for (const kind of kinds) {
    assert.equal(isErrorNotification(kind), true, kind);
    assert.equal(notificationHref({ kind, ref: null, versionId: VERSION, clientId: CLIENT }, "staff", "admin"), `/admin/lead-pipelines/${VERSION}`, kind);
    assert.equal(notificationHref({ kind, ref: null, versionId: null, clientId: CLIENT }, "staff", "admin"), `/admin/clients/${CLIENT}`, kind);
    assert.equal(notificationHref({ kind, ref: null, versionId: null, clientId: null }, "staff", "admin"), null, kind);
    assert.equal(notificationHref({ kind, ref: "SEQ-QUAL-0004", versionId: VERSION, clientId: CLIENT }, "client"), null, kind);
  }
  assert.equal(notificationHref({ kind: "portal_server_error", ref: null, versionId: "../x?y", clientId: "a/b" }, "staff", "operator"), null);
  assert.equal(isErrorNotification("sequence_submitted"), false);
  assert.equal(isErrorNotification(null), false);
  const [row] = parseNotifications([{ notification_id: "n1", kind: "portal_submit_failed", title: "A lead pipeline could not be sent for approval", body: "<b>x</b>", client_id: CLIENT, version_id: VERSION }]);
  assert.equal(row.clientId, CLIENT);
  assert.equal(row.body, "<b>x</b>");
  assert.equal(notificationHref(row, "staff", "admin"), `/admin/lead-pipelines/${VERSION}`);
});

const problemJson = {
  code: "invalid_audience_max_size",
  stage: "save",
  problems: [{ code: "invalid_audience_max_size", message: "The number of companies to watch needs to be a whole number from 1 to 2,000.", fix: "Use a whole number from 1 to 2000.", step_key: "w_audience", path: ["steps", "w_audience", "internal", "audience", "max_size"], value: { max_staff: 100 } }],
};

test("0173: a raised 22023 error is read from its details JSON", () => {
  const raised = { code: "22023", message: "That lead pipeline needs a different number.", details: JSON.stringify(problemJson), hint: "Nothing was saved." };
  assert.deepEqual(engineProblems(raised).map((p) => p.code), ["invalid_audience_max_size"]);
  assert.equal(engineProblems(raised)[0].message, problemJson.problems[0].message);
  assert.equal(isAudienceSizeError(raised), true);
  assert.equal(plainSubmitFailure(raised), SUBMIT_FAILED_AUDIENCE_SIZE_LINE);
  assert.equal(sqlstateOf(raised), "22023");
});

test("0173: a refused submit and a dry-run errors list are read too", () => {
  const submit = { code: "22023", message: "Not yet.", details: JSON.stringify({ ...problemJson, stage: "submit", stays_in: "draft", version_id: VERSION }), hint: "" };
  assert.equal(plainSubmitFailure(submit), SUBMIT_FAILED_AUDIENCE_SIZE_LINE);
  const dryError = { sqlstate: "22023", message: "Check the size.", detail: "", hint: "Nothing was saved.", code: "invalid_audience_max_size", reason: problemJson };
  const dry = { ok: false, applied: false, dry_run: true, error: dryError, errors: [dryError] };
  assert.equal(isAudienceSizeError(dryError), true);
  assert.equal(isAudienceSizeError(dry), true);
  assert.equal(sqlstateOf(dryError), "22023");
  assert.equal(isAudienceSizeError({ message: "x", details: problemJson }), true);
});

test("0173: other problems and unrelated errors keep the generic line", () => {
  const other = { code: "22023", message: "A lead pipeline that starts from a list needs one watch list step.", details: JSON.stringify({ stage: "submit", problems: [{ code: "audience_led_needs_one_watchlist_step", message: "x" }] }) };
  assert.equal(isAudienceSizeError(other), false);
  assert.equal(plainSubmitFailure(other), SUBMIT_FAILED_LINE);
  for (const value of [null, undefined, "", "{broken", { details: "{broken" }, { details: "[]" }, 42]) {
    assert.equal(isAudienceSizeError(value), false, JSON.stringify(value));
    assert.equal(plainSubmitFailure(value), SUBMIT_FAILED_LINE);
  }
  assert.equal(plainSubmitFailure("watchlist audience.max_size must be 1 to 2000"), SUBMIT_FAILED_AUDIENCE_SIZE_LINE);
});

test("a turn that could not be started tells the caller once, with the stage and a code", async () => {
  const store = memoryStore();
  const seen: Array<[string, string]> = [];
  const refused = await beginScoutJob({
    store, userId: "user-1", sessionId: "", jobId: "job-1", job: newScoutJob("user-1"),
    start: async () => false,
    onFailure: (stage, err) => { seen.push([stage, err instanceof Error ? err.message : "?"]); },
  });
  assert.equal(refused.status, 503);
  const broken = await beginScoutJob({
    store: { ...store, set: async () => { throw new Error("blob store down"); } },
    userId: "user-1", sessionId: "", jobId: "job-2", job: newScoutJob("user-1"),
    start: async () => true,
    onFailure: (stage) => { seen.push([stage, "threw"]); },
  });
  assert.equal(broken.status, 503);
  assert.deepEqual(seen, [["start", "not accepted"], ["job_set", "threw"]]);
  const quiet = await beginScoutJob({
    store, userId: "user-1", sessionId: "", jobId: "job-3", job: newScoutJob("user-1"),
    start: async () => true,
    onFailure: () => { throw new Error("reporter broke"); },
  });
  assert.equal(quiet.status, 202);
  const stillFine = await beginScoutJob({
    store, userId: "user-1", sessionId: "", jobId: "job-4", job: newScoutJob("user-1"),
    start: async () => false,
    onFailure: () => { throw new Error("reporter broke"); },
  });
  assert.equal(stillFine.status, 503);
});

test("a job's final write that fails is passed on, and a normal one is not", async () => {
  const store = memoryStore();
  const seen: string[] = [];
  const good = createJobWriter(store, "k1", "user-1", undefined, undefined, (where) => seen.push(where));
  await good.terminal({ status: "done", phase: "done", reply: "ok" });
  assert.deepEqual([...seen], []);
  const broken = createJobWriter({ ...store, set: async () => { throw new Error("blob write failed"); } }, "k2", "user-1", undefined, undefined, (where) => seen.push(where));
  const originalError = console.error;
  console.error = () => undefined;
  try {
    await broken.terminal({ status: "done", phase: "done", reply: "ok" });
    await createJobWriter({ ...store, get: async () => { throw new Error("blob read failed"); } }, "k3", "user-1", undefined, undefined, (where) => seen.push(where)).seal();
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(seen, ["job_terminal_write", "job_seal"]);
});
