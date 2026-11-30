import assert from "node:assert/strict";
import test from "node:test";
import { legacyTasksFrom } from "./legacy-tasks";

test("only this user's browser tasks are offered for import", () => {
  const tasks = legacyTasksFrom({
    tasks: [
      { id: "1", userId: "andy", publishedLeadId: "pub-1", title: "Call", dueOn: "2026-11-29", doneAt: null },
      { id: "2", userId: "other", publishedLeadId: "pub-2", title: "Skip", dueOn: null, doneAt: null },
    ],
    notes: [{ id: "n", body: "keep" }],
  }, "andy");
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]?.title, "Call");
});
