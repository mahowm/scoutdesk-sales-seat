import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SAVE_CONFLICT } from "./model";
import {
  CONTACTS_AFTER_FIT,
  presentStepSaveFailure,
  STEP_SAVE_FAILED,
  stepSaveErrorFromResult,
} from "./save-error";

const editor = readFileSync(new URL("../../components/sequences/sequence-detail.tsx", import.meta.url), "utf8");

const steps = [
  { client_label: "Check the fit" },
  { client_label: "Find the right person" },
];

test("a contact lookup before the fit check is explained without engine codes", () => {
  const shown = presentStepSaveFailure({
    data: {
      ok: false,
      errors: [{
        sqlstate: "22023",
        message: "step g_contacts looks up paid contact details before the qualify step. Move find_contacts after qualify.",
        hint: "find_contacts uses fullenrich",
        op_index: 1,
      }],
    },
    steps,
  });
  assert.equal(shown?.reload, false);
  assert.match(shown?.text || "", /On "Find the right person"/);
  assert.match(shown?.text || "", new RegExp(CONTACTS_AFTER_FIT.replace(/[.]/g, "\\.")));
  assert.equal(/g_contacts|find_contacts|fullenrich|22023|sqlstate/i.test(shown?.text || ""), false);
});

test("a dry-run refusal, a SQL error and a thrown save each stay on the page in plain words", () => {
  const dry = stepSaveErrorFromResult({
    ok: false,
    errors: [{ sqlstate: "P0001", message: "select * from core.steps", hint: "", op_index: 0 }],
  });
  assert.equal(dry?.message, STEP_SAVE_FAILED);
  assert.equal(dry?.opIndex, 0);
  const pointed = presentStepSaveFailure({ thrown: dry, steps });
  assert.match(pointed?.text || "", /On "Check the fit"/);
  assert.match(pointed?.text || "", new RegExp(STEP_SAVE_FAILED.replace(/[.]/g, "\\.")));
  assert.equal(/select|core\.steps|P0001/i.test(pointed?.text || ""), false);

  const thrown = presentStepSaveFailure({
    thrown: new Error("step g_contacts looks up paid contact details before the qualify step. Move find_contacts after qualify."),
    steps,
  });
  assert.equal(thrown?.text, CONTACTS_AFTER_FIT);
  assert.equal(thrown?.reload, false);

  const conflict = presentStepSaveFailure({
    data: { ok: false, errors: [{ sqlstate: "PT409", message: "stale hash", hint: "current_content_hash=abc", op_index: 0 }] },
    steps,
  });
  assert.equal(conflict?.text.startsWith('On "Check the fit"'), true);
  assert.match(conflict?.text || "", new RegExp(SAVE_CONFLICT));
  assert.equal(conflict?.reload, true);
  assert.equal(presentStepSaveFailure({ data: { ok: true, version_id: "v1" }, steps }), null);
});

test("the step editor shows a refused save next to Save steps and does not reload the form", () => {
  const save = editor.slice(editor.indexOf("async function saveSteps"), editor.indexOf("async function saveLink"));
  assert.match(save, /setStepSaveError\(failure\.text\)/);
  assert.match(save, /setStepSaveError\(failure\?\.text \|\| STEP_SAVE_FAILED\)/);
  assert.equal(save.includes("setSteps("), false);
  const button = editor.slice(editor.indexOf("Save steps") - 400, editor.indexOf("Save steps"));
  assert.match(button, /stepSaveError/);
  assert.match(button, /Notice tone="danger"/);
});
