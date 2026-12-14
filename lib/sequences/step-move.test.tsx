import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StepEditor } from "@/components/sequences/step-editor";
import { asStaffSteps, definitionForStaffSave, parseStaffSteps } from "@/lib/admin/staff-pipeline";
import { contactOrderIssue, nudgeStep, orderedSteps, placeStep, type SequenceStep } from "@/lib/sequences/model";

function step(key: string, lane: string, type: string, extra: Record<string, unknown> = {}): SequenceStep {
  return { key, lane, type, client_label: key.toUpperCase(), client_settings: {}, ...extra } as SequenceStep;
}

const base = (): SequenceStep[] => [
  step("s1", "buying_moments", "signal"),
  step("s2", "buying_moments", "signal"),
  step("s3", "buying_moments", "signal"),
  step("co", "get_to_know_them", "company_check"),
  step("fit", "good_fit", "qualify"),
  step("bdm", "good_fit", "assign_bdm"),
  step("mail", "reach_out", "email_draft"),
];
const keys = (steps: SequenceStep[]) => orderedSteps(steps).map((item) => item.key);

test("dropping on a later step in the same lane moves the step down, not nowhere", () => {
  assert.deepEqual(keys(placeStep(base(), "s1", "s2")), ["s2", "s1", "s3", "co", "fit", "bdm", "mail"]);
  assert.deepEqual(keys(placeStep(base(), "s1", "s3")), ["s2", "s3", "s1", "co", "fit", "bdm", "mail"]);
});

test("dropping on an earlier step in the same lane moves the step up", () => {
  assert.deepEqual(keys(placeStep(base(), "s3", "s1")), ["s3", "s1", "s2", "co", "fit", "bdm", "mail"]);
});

test("dropping on a step in another lane puts it before that step in that lane", () => {
  const next = placeStep(base(), "s1", "bdm");
  assert.deepEqual(keys(next), ["s2", "s3", "co", "fit", "s1", "bdm", "mail"]);
  assert.equal(next.find((item) => item.key === "s1")?.lane, "good_fit");
});

test("up and down move one place inside a lane", () => {
  assert.deepEqual(keys(nudgeStep(base(), "s2", "up")), ["s2", "s1", "s3", "co", "fit", "bdm", "mail"]);
  assert.deepEqual(keys(nudgeStep(base(), "s2", "down")), ["s1", "s3", "s2", "co", "fit", "bdm", "mail"]);
});

test("down from the bottom of a lane enters the start of the next lane, up from the top enters the end of the one above", () => {
  const down = nudgeStep(base(), "s3", "down");
  assert.equal(down.find((item) => item.key === "s3")?.lane, "get_to_know_them");
  assert.deepEqual(keys(down), ["s1", "s2", "s3", "co", "fit", "bdm", "mail"]);
  const up = nudgeStep(base(), "fit", "up");
  assert.equal(up.find((item) => item.key === "fit")?.lane, "get_to_know_them");
  assert.deepEqual(keys(up), ["s1", "s2", "s3", "co", "fit", "bdm", "mail"]);
  assert.equal(nudgeStep(base(), "bdm", "down").find((item) => item.key === "bdm")?.lane, "reach_out");
});

test("moving into an empty lane works, and the first and last steps cannot go further", () => {
  const steps = [step("a", "buying_moments", "signal"), step("b", "good_fit", "qualify")];
  assert.equal(nudgeStep(steps, "a", "down").find((item) => item.key === "a")?.lane, "get_to_know_them");
  assert.equal(nudgeStep(steps, "b", "up").find((item) => item.key === "b")?.lane, "get_to_know_them");
  assert.equal(nudgeStep(steps, "a", "up"), steps);
  const last = [step("a", "buying_moments", "signal"), step("z", "reach_out", "email_draft")];
  assert.equal(nudgeStep(last, "z", "down"), last);
  assert.equal(nudgeStep(last, "nope", "down"), last);
});

test("moves never lose or duplicate a step", () => {
  let steps = base();
  for (const [key, dir] of [["s1", "down"], ["fit", "up"], ["mail", "up"], ["co", "down"], ["s2", "down"], ["bdm", "up"]] as const) {
    steps = nudgeStep(steps, key, dir);
    assert.equal(new Set(keys(steps)).size, 7);
  }
});

test("contact lookup before the fit check is explained in plain words", () => {
  const steps = [
    step("fit", "good_fit", "qualify", { client_label: "Check fit" }),
    step("people", "get_to_know_them", "find_contacts", { client_label: "Find the right people" }),
  ];
  const issue = contactOrderIssue(steps) ?? "";
  assert.match(issue, /"Find the right people" finds contact details, so it has to come after "Check fit"/);
  assert.doesNotMatch(issue, /find_contacts|qualify|lane/i);
});

test("contact lookup after the fit check, or in the same lane after it, is fine", () => {
  assert.equal(contactOrderIssue([step("fit", "good_fit", "qualify"), step("people", "good_fit", "find_contacts")]), null);
  assert.equal(contactOrderIssue([step("fit", "good_fit", "qualify"), step("people", "reach_out", "find_contacts")]), null);
  assert.equal(contactOrderIssue([step("people", "reach_out", "find_contacts")])?.includes("needs a Qualify step"), true);
  assert.equal(contactOrderIssue(base()), null);
});

test("contact lookup in the same lane before the fit check is caught, and moving it clears the issue", () => {
  const steps = [step("people", "good_fit", "find_contacts"), step("fit", "good_fit", "qualify")];
  assert.notEqual(contactOrderIssue(steps), null);
  assert.equal(contactOrderIssue(nudgeStep(steps, "people", "down")), null);
});

test("a step that uses a paid contact provider counts, as the engine counts it", () => {
  const steps = [
    step("research", "get_to_know_them", "research", { internal: { providers: ["Apollo"] } }),
    step("fit", "good_fit", "qualify"),
  ];
  assert.notEqual(contactOrderIssue(steps), null);
  const viaSource = [step("r", "get_to_know_them", "research", { internal: { sources: [{ provider: "hunter" }] } }), step("fit", "good_fit", "qualify")];
  assert.notEqual(contactOrderIssue(viaSource), null);
  assert.equal(contactOrderIssue([step("r", "get_to_know_them", "research", { internal: { providers: ["companies_house"] } }), step("fit", "good_fit", "qualify")]), null);
});

test("a saved draft that already breaks the rule is flagged from staff steps", () => {
  const steps = parseStaffSteps([
    { key: "g_company", lane: "get_to_know_them", type: "company_check", client_label: "Company check" },
    { key: "g_contacts", lane: "get_to_know_them", type: "find_contacts", client_label: "Find contacts" },
    { key: "f_fit", lane: "good_fit", type: "qualify", client_label: "Fit" },
  ]);
  assert.notEqual(contactOrderIssue(steps), null);
});

test("a save after moving steps sends the moved order and never a stale position", () => {
  const staff = parseStaffSteps([
    { key: "a", lane: "good_fit", type: "qualify", client_label: "A", position: 1 },
    { key: "b", lane: "good_fit", type: "find_contacts", client_label: "B", position: 2 },
  ]);
  const moved = asStaffSteps(nudgeStep(staff, "b", "up"));
  const definition = definitionForStaffSave({ steps: moved, settings: {}, internalSettings: {}, mode: "carry" }) as { steps: Array<Record<string, unknown>> };
  assert.deepEqual(definition.steps.map((item) => item.key), ["b", "a"]);
  assert.ok(definition.steps.every((item) => !("position" in item)));
  assert.notEqual(contactOrderIssue(moved), null);
});

test("the step editor gives touch users a grip that owns the touch, and up and down buttons", () => {
  const html = renderToStaticMarkup(createElement(StepEditor, { steps: base(), disabled: false, onChange: () => undefined }));
  assert.match(html, /<button[^>]*class="[^"]*touch-none[^"]*"[^>]*aria-label="Move S1"/);
  assert.match(html, /aria-label="Move S1 up"[^>]*disabled/);
  assert.match(html, /aria-label="Move S1 down"/);
  assert.match(html, /aria-label="Move MAIL down"[^>]*disabled/);
  assert.match(html, /h-11 w-11/);
});

test("a read-only step editor shows no move buttons", () => {
  const html = renderToStaticMarkup(createElement(StepEditor, { steps: base(), disabled: true, onChange: () => undefined }));
  assert.doesNotMatch(html, /Move S1 up/);
});
