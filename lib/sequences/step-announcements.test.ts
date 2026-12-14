import assert from "node:assert/strict";
import test from "node:test";
import type { SequenceStep } from "@/lib/sequences/model";
import { STEP_SCREEN_READER_INSTRUCTIONS, stepAnnouncements } from "@/lib/sequences/step-announcements";

const STEPS: SequenceStep[] = [
  { key: "g_company", lane: "get_to_know_them", type: "company_lookup", client_label: "Check the company", client_settings: {} },
  { key: "r_contacts", lane: "reach_out", type: "contact_find", client_label: "Find the right person", client_settings: {} },
  { key: "f_fit", lane: "good_fit", type: "qualify", client_label: "  ", client_settings: {} },
];

const arg = (active: string, over?: string | null) =>
  ({ active: { id: active }, over: over == null ? null : { id: over } }) as never;

test("announcements use step and lane names, never internal keys", () => {
  const say = stepAnnouncements(STEPS);
  const lines = [
    say.onDragStart(arg("r_contacts")),
    say.onDragOver(arg("r_contacts", "g_company")),
    say.onDragOver(arg("r_contacts", "lane:good_fit")),
    say.onDragOver(arg("r_contacts", null)),
    say.onDragEnd(arg("r_contacts", "g_company")),
    say.onDragEnd(arg("r_contacts", "lane:good_fit")),
    say.onDragEnd(arg("r_contacts", null)),
    say.onDragCancel(arg("r_contacts")),
  ];
  assert.deepEqual(lines, [
    "Picked up Find the right person.",
    "Find the right person is over Check the company, in Get to know them.",
    "Find the right person is over the Good fit? lane.",
    "Find the right person is no longer over a lane.",
    "Find the right person was moved before Check the company, in Get to know them.",
    "Find the right person was moved to the end of Good fit?.",
    "Find the right person was dropped where it was.",
    "Moving cancelled. Find the right person is back where it was.",
  ]);
  for (const line of lines) {
    assert.equal(/r_contacts|g_company|f_fit|lane:|good_fit|Draggable/.test(String(line)), false, String(line));
  }
});

test("a step with a blank name is called by its type, and the audience-led first lane is renamed", () => {
  const say = stepAnnouncements(STEPS, "audience_led");
  assert.equal(say.onDragStart(arg("f_fit")), "Picked up Qualify.");
  assert.equal(say.onDragOver(arg("f_fit", "lane:buying_moments")), "Qualify is over the Who we watch, and when lane.");
});

test("screen reader instructions are plain British English with no internal terms", () => {
  assert.match(STEP_SCREEN_READER_INSTRUCTIONS.draggable, /Space or Enter/);
  assert.equal(/draggable|droppable|\bkey\b|_/i.test(STEP_SCREEN_READER_INSTRUCTIONS.draggable), false);
});
