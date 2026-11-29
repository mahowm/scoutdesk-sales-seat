import assert from "node:assert/strict";
import test from "node:test";
import { classifyTask, completeTask, createTask, snoozeTask, todayTaskCount, type TaskRecord } from "./tasks";

test("creating, completing and snoozing a task stay on the task record", () => {
  const created = createTask({
    id: "t1",
    userId: "andy",
    publishedLeadId: "lead-1",
    title: " Call Ada ",
    dueOn: "2026-11-28",
    createdAt: "2026-11-27T10:00:00.000Z",
  });
  assert.equal(created.title, "Call Ada");
  assert.equal(created.doneAt, null);
  assert.equal(classifyTask(created, "2026-11-29"), "overdue");

  const done = completeTask(created, true, "2026-11-29T09:00:00.000Z");
  assert.equal(classifyTask(done, "2026-11-29"), "done");

  const reopened = completeTask(done, false, "2026-11-29T09:00:00.000Z");
  const snoozed = snoozeTask(reopened, "2026-11-30");
  assert.equal(classifyTask(snoozed, "2026-11-29"), "snoozed");
  assert.equal(classifyTask(snoozed, "2026-11-30"), "overdue");
  assert.equal(todayTaskCount([created, snoozed], "2026-11-29"), 1);
});

test("a task due today is counted and an undated one is not", () => {
  const today: TaskRecord = {
    id: "t2",
    userId: "andy",
    publishedLeadId: "lead-1",
    title: "Follow up",
    dueOn: "2026-11-29",
    doneAt: null,
    snoozedUntil: null,
    createdAt: "2026-11-29T08:00:00.000Z",
  };
  const undated = { ...today, id: "t3", dueOn: null };
  assert.equal(classifyTask(today, "2026-11-29"), "today");
  assert.equal(classifyTask(undated, "2026-11-29"), "undated");
  assert.equal(todayTaskCount([today, undated], "2026-11-29"), 1);
});
