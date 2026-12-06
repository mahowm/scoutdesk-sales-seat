import assert from "node:assert/strict";
import test from "node:test";
import {
  clearPending,
  hiddenFetchIsPending,
  isFailedReply,
  nextRecovery,
  PENDING_GIVE_UP_MS,
  readPending,
  stalledTurnAction,
  SCOUT_TRY_AGAIN,
  TIME_CAP_LINE,
  EMPTY_REPLY,
  tryAgainCopy,
  shouldPersistAssistantReply,
  turnAwaitingReply,
  visibleTranscript,
  writePending,
} from "./recover";

test("a user turn with no reply is still waiting, and a failure line does not count as Scout", () => {
  assert.equal(isFailedReply("Scout could not reply just now. You can fill in the form instead."), true);
  assert.equal(turnAwaitingReply([
    { role: "assistant", content: "Hi, I'm Scout." },
    { role: "user", content: "No, leave London out" },
  ]), true);
  assert.equal(turnAwaitingReply([
    { role: "user", content: "No, leave London out" },
    { role: "assistant", content: "Scout could not reply just now. You can fill in the form instead." },
  ]), true);
  assert.equal(turnAwaitingReply([
    { role: "user", content: "No, leave London out" },
    { role: "assistant", content: "I'll leave London out." },
  ]), false);
  assert.equal(SCOUT_TRY_AGAIN.includes("resume"), false);
  assert.equal(tryAgainCopy("Sorry, that took too long. Could you send it again?"), TIME_CAP_LINE);
  assert.equal(tryAgainCopy("Scout could not reply just now."), EMPTY_REPLY);
  assert.equal(tryAgainCopy("", 503), EMPTY_REPLY);
  assert.equal(tryAgainCopy("Something else went wrong."), SCOUT_TRY_AGAIN);
});

test("history that already has a reply wins, and the failure line is not stored again", () => {
  const answered = [
    { role: "user", content: "Hi" },
    { role: "assistant", content: "Hello!" },
  ];
  const raced = [
    ...answered,
    { role: "assistant", content: "Scout could not reply just now. You can fill in the form instead." },
  ];
  assert.equal(turnAwaitingReply(answered), false);
  assert.equal(turnAwaitingReply(raced), false);
  assert.deepEqual(visibleTranscript(raced).map((item) => item.content), ["Hi", "Hello!"]);
  assert.equal(shouldPersistAssistantReply(answered, "Scout could not reply just now. You can fill in the form instead."), false);
  assert.equal(shouldPersistAssistantReply(answered, "Hello again"), false);
  assert.equal(shouldPersistAssistantReply([{ role: "user", content: "Hi" }], "Hello!"), true);
  assert.equal(shouldPersistAssistantReply([{ role: "user", content: "Hi" }], "Scout could not reply just now. You can fill in the form instead."), false);
});

test("hiding the page keeps the turn pending, and a visible failure does not", () => {
  assert.equal(hiddenFetchIsPending({ hidden: true, leftPage: false, errorName: "TypeError" }), true);
  assert.equal(hiddenFetchIsPending({ hidden: false, leftPage: true, errorName: "TypeError" }), true);
  assert.equal(hiddenFetchIsPending({ hidden: false, leftPage: false, errorName: "AbortError" }), true);
  assert.equal(hiddenFetchIsPending({ hidden: false, leftPage: false, errorName: "TypeError" }), false);
});

test("recovery polls a live job, shows a finished one, and resubmits a lost turn once", () => {
  assert.equal(nextRecovery({ awaiting: false, job: "running", retried: false }), "done");
  assert.equal(nextRecovery({ awaiting: true, job: "running", retried: false }), "poll");
  assert.equal(nextRecovery({ awaiting: true, job: "done", retried: false }), "done");
  assert.equal(nextRecovery({ awaiting: true, job: null, retried: false }), "resubmit");
  assert.equal(nextRecovery({ awaiting: true, job: "missing", retried: false }), "resubmit");
  assert.equal(nextRecovery({ awaiting: true, job: "failed", retried: false }), "resubmit");
  assert.equal(nextRecovery({ awaiting: true, job: "failed", retried: true }), "try-again");
  assert.equal(nextRecovery({ awaiting: true, job: null, retried: true }), "try-again");
});

test("a lost post is sent again when the page returns, then Try again if it is still missing", () => {
  const lost = { awaiting: true, job: null, retried: false, waitedMs: 3_000, returned: true };
  assert.equal(stalledTurnAction(lost), "resubmit");
  assert.equal(stalledTurnAction({ ...lost, retried: true, waitedMs: 4_000 }), "poll");
  assert.equal(stalledTurnAction({ ...lost, retried: true, waitedMs: PENDING_GIVE_UP_MS }), "try-again");
  assert.equal(stalledTurnAction({ awaiting: true, job: null, retried: false, waitedMs: 4_000, returned: false }), "poll");
  assert.equal(stalledTurnAction({ awaiting: true, job: null, retried: false, waitedMs: PENDING_GIVE_UP_MS, returned: false }), "resubmit");
  assert.equal(stalledTurnAction({ awaiting: true, job: "running", retried: false, waitedMs: 90_000, returned: true }), "poll");
  assert.equal(stalledTurnAction({ awaiting: true, job: "done", retried: false, waitedMs: 1_000, returned: true }), "poll");
  assert.equal(stalledTurnAction({ awaiting: true, job: "missing", retried: false, waitedMs: 1_000, returned: true }), "resubmit");
  assert.equal(stalledTurnAction({ awaiting: false, job: null, retried: false, waitedMs: 30_000, returned: true }), "done");
  assert.equal(stalledTurnAction({ awaiting: true, job: "error", retried: false, waitedMs: 1_000, returned: false }), "try-again");
  assert.equal(nextRecovery({ awaiting: true, job: "error", retried: false }), "try-again");
});

test("the pending turn is stored once and cleared when the reply lands", () => {
  const bag = new Map<string, string>();
  const storage = {
    getItem: (key: string) => bag.get(key) ?? null,
    setItem: (key: string, value: string) => { bag.set(key, value); },
    removeItem: (key: string) => { bag.delete(key); },
  };
  writePending(storage, "session-1", { clientMsgId: "11111111-1111-4111-8111-111111111111", content: "No, leave London out" });
  assert.equal(readPending(storage, "session-1")?.content, "No, leave London out");
  writePending(storage, "session-1", { clientMsgId: "11111111-1111-4111-8111-111111111111", content: "No, leave London out", jobId: "job-1", retried: true });
  assert.equal(readPending(storage, "session-1")?.jobId, "job-1");
  assert.equal(readPending(storage, "session-1")?.retried, true);
  clearPending(storage, "session-1");
  assert.equal(readPending(storage, "session-1"), null);
  assert.equal(readPending(storage, ""), null);
});
