import assert from "node:assert/strict";
import test from "node:test";
import { recordOutcomeArgs } from "./outcome-args";

test("follow-up is the last record_outcome argument and is omitted when blank", () => {
  const plain = recordOutcomeArgs({ publishedLeadId: "p1", event: "contacted" }, "session");
  assert.equal(Object.keys(plain).at(-1), "p_act_as_session");
  assert.equal("p_follow_up_at" in plain, false);
  const dated = recordOutcomeArgs({ publishedLeadId: "p1", event: "contacted", followUpAt: "2026-12-01T12:00:00.000Z" }, "session");
  assert.equal(Object.keys(dated).at(-1), "p_follow_up_at");
  assert.equal(dated.p_follow_up_at, "2026-12-01T12:00:00.000Z");
});
