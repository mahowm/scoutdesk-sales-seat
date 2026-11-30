import assert from "node:assert/strict";
import test from "node:test";
import { markSentResult } from "./mark-sent";

test("mark sent accepts only an applied outcome and keeps the server error", () => {
  const at = "2026-11-30T11:25:22.000Z";
  assert.deepEqual(markSentResult({ applied: true }, at), { ok: true, at });
  assert.deepEqual(markSentResult({ applied: false, error: "illegal_feedback: contacted cannot move a lead that is expired" }, at), {
    ok: false,
    message: "illegal_feedback: contacted cannot move a lead that is expired",
  });
  assert.equal(markSentResult({ applied: false }, at).ok, false);
  assert.equal(markSentResult(null, at).ok, false);
});
