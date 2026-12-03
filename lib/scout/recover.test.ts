import assert from "node:assert/strict";
import test from "node:test";
import {
  clearPending,
  hiddenFetchIsPending,
  isFailedReply,
  nextRecovery,
  readPending,
  SCOUT_TRY_AGAIN,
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
