import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const source = readFileSync(path.join(root, "components/admin/sequence-review.tsx"), "utf8");

function body(name: string): string {
  const start = source.indexOf(name);
  assert.notEqual(start, -1, `${name} is in the review screen`);
  const end = source.indexOf("\n  }\n", start);
  return source.slice(start, end === -1 ? start + 2600 : end);
}

test("the edit actions sit at the top of the review, before the comparison with the live version", () => {
  const edit = source.indexOf('aria-label={editMode === "new_draft"');
  const live = source.indexOf("Against the live version");
  const detail = source.indexOf("<StaffSetupDetail");
  assert.ok(edit > 0 && live > 0 && detail > 0);
  assert.ok(edit < live, "Edit before approving / Edit lead pipeline come before the comparison");
  assert.ok(edit < detail, "and before the whole Setup detail card");
  assert.equal(source.split("Edit before approving</Button>").length - 1, 1, "one Edit before approving button");
  assert.equal(source.split("void openNewDraft()").length - 1, 1, "one Edit lead pipeline button");
});

test("a failed edit stays on screen next to the button that was pressed", () => {
  const loadStart = source.indexOf("const load = useCallback");
  const load = source.slice(loadStart, source.indexOf("}, [supabase, versionId])", loadStart));
  assert.doesNotMatch(load, /setError\(null\)/, "reloading never wipes an error that an action just raised");
  const pull = body("async function pullBackForEdits");
  assert.match(pull, /setEditNote\(\{ area: "edit"/);
  assert.doesNotMatch(pull, /setError\((?!null)/, "the pull-back error is not sent to the top of the page");
  const open = body("async function openNewDraft");
  assert.match(open, /setEditNote\(\{ area: "edit"/);
  const save = body("async function saveDraft");
  assert.match(save, /setEditNote\(\{ area: "save"/);
  assert.match(source, /editNote\?\.area === "edit"/);
  assert.match(source, /editNote\?\.area === "save"/);
  assert.match(source, /editNote\?\.area === "decision"/);
});

test("removing a signal step also takes its entry out of the signal chain", () => {
  assert.match(source, /setRawSettings\(\(current\) => withoutTrigger\(current, removing\.key\)\)/);
  assert.match(source, /withTriggerRestored\(current, savedSettings, item\.key\)/);
});
