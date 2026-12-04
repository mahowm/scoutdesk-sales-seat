import assert from "node:assert/strict";
import test from "node:test";
import {
  heldConfirm,
  heldDecisionDone,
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
});
