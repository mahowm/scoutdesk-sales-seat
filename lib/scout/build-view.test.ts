import assert from "node:assert/strict";
import test from "node:test";
import { BUILD_LANES, BUILD_STATUS, buildProgress } from "./build-view";
import { clientSafeStepName, scoutSaveView } from "./save-view";

test("reduced motion shows the whole list, and a finished job shows the confirmation", () => {
  const still = buildProgress({ tick: 0, reducedMotion: true });
  assert.equal(still.status, BUILD_STATUS);
  assert.equal(still.lanes.length, 4);
  assert.deepEqual(still.lanes.map((lane) => lane.title), ["Buying moments", "Get to know them", "Good fit", "Reach out"]);
  assert.equal(still.lanes.every((lane) => lane.revealed === lane.steps.length), true);
  assert.equal(still.progress, 1);

  const first = buildProgress({ tick: 0, reducedMotion: false });
  assert.equal(first.lanes.length, 1);
  assert.equal(first.lanes[0].title, "Buying moments");
  assert.equal(first.lanes[0].revealed, 0);
  const later = buildProgress({ tick: 8, reducedMotion: false });
  assert.equal(later.lanes.length > 1, true);
  assert.equal(later.lanes[0].title, "Buying moments");

  const confirmation = "Your draft sequence is saved. Open it when you are ready.";
  const done = scoutSaveView({ status: "done", phase: "done", reply: confirmation, reducedMotion: false, tick: 4 });
  assert.equal(done.mode, "confirmation");
  if (done.mode === "confirmation") assert.equal(done.text, confirmation);

  const failed = scoutSaveView({ status: "error", error: "Scout could not save that sequence.", reducedMotion: true, tick: 0 });
  assert.equal(failed.mode, "error");
  if (failed.mode === "error") assert.equal(failed.manual, true);

  const building = scoutSaveView({ status: "running", phase: "building", reducedMotion: true, tick: 3 });
  assert.equal(building.mode, "building");
  assert.equal(JSON.stringify(BUILD_LANES).toLowerCase().includes("fullenrich"), false);
  assert.equal(JSON.stringify(BUILD_LANES).toLowerCase().includes("source"), false);
  assert.equal(clientSafeStepName("Check the company"), "Check the company");
  assert.equal(clientSafeStepName("Bright Data lookup"), null);
  assert.equal(clientSafeStepName("internal_settings"), null);
});
