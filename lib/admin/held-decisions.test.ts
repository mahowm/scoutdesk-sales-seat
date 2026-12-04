import assert from "node:assert/strict";
import test from "node:test";
import {
  heldConfirm,
  heldDecisionArgs,
  heldDecisionDone,
  heldDecisionError,
  heldDecisionKind,
  heldDecisionRole,
  heldDecisionsEnabled,
  heldNoteError,
  heldRpcMissing,
} from "./held-decisions";

test("held decisions stay off unless the flag is exactly true", () => {
  const previous = process.env.NEXT_PUBLIC_HELD_LEAD_DECISIONS;
  delete process.env.NEXT_PUBLIC_HELD_LEAD_DECISIONS;
  assert.equal(heldDecisionsEnabled(), false);
  process.env.NEXT_PUBLIC_HELD_LEAD_DECISIONS = "false";
  assert.equal(heldDecisionsEnabled(), false);
  process.env.NEXT_PUBLIC_HELD_LEAD_DECISIONS = "true";
  assert.equal(heldDecisionsEnabled(), true);
  if (previous === undefined) delete process.env.NEXT_PUBLIC_HELD_LEAD_DECISIONS;
  else process.env.NEXT_PUBLIC_HELD_LEAD_DECISIONS = previous;
});

test("only admin and operator see a held decision, and only for a research verdict", () => {
  assert.equal(heldDecisionRole("admin"), true);
  assert.equal(heldDecisionRole("operator"), true);
  assert.equal(heldDecisionRole("qa"), false);
  assert.equal(heldDecisionRole(null), false);
  assert.equal(heldDecisionKind("needs_human"), "fit");
  assert.equal(heldDecisionKind("qualified"), "redraft");
  assert.equal(heldDecisionKind(null), null);
  assert.equal(heldDecisionKind("ch_review"), null);
});

test("the note is 5 to 2000 characters and the confirm lines name the company", () => {
  assert.match(heldNoteError("no") ?? "", /5 characters/);
  assert.equal(heldNoteError("12345"), null);
  assert.match(heldNoteError(`x${"y".repeat(2000)}`) ?? "", /2000/);
  assert.match(heldConfirm("fit", "Example Grounds"), /^Mark Example Grounds as a fit\?/);
  assert.match(heldConfirm("redraft", "Example Grounds"), /^Write a new message for Example Grounds\?/);
  assert.equal(heldDecisionDone("fit"), "Marked as a fit.");
  assert.equal(heldRpcMissing("PGRST202", "missing"), true);
  assert.equal(heldRpcMissing("42883", "function does not exist"), true);
  assert.equal(heldRpcMissing("55000", "use Mark as fit first"), false);
  assert.equal(
    heldDecisionError("55000", "use Mark as fit first"),
    "Mark this lead as a fit before you redo the message.",
  );
  assert.equal(heldDecisionError("55000", "something else went wrong"), "something else went wrong");
  assert.deepEqual(heldDecisionArgs({ leadId: "lead-1", decision: "fit", note: "  because it fits  ", actAs: "act-1" }), {
    p_lead_id: "lead-1",
    p_decision: "fit",
    p_note: "because it fits",
    p_act_as_session: "act-1",
  });
  assert.equal(heldDecisionArgs({ leadId: "lead-1", decision: "redraft", note: "rewrite it" }).p_act_as_session, null);
});
