import type { BdmTask } from "./types";
import { londonDate } from "../format";

export function londonDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return londonDate(date);
}

export function taskBucket(task: Pick<BdmTask, "status" | "effective_due_at">, today: string): "done" | "snoozed" | "overdue" | "today" | "later" | "undated" {
  if (task.status === "done") return "done";
  const due = londonDay(task.effective_due_at);
  if (task.status === "snoozed" && due && due > today) return "snoozed";
  if (!due) return "undated";
  if (due < today) return "overdue";
  if (due === today) return "today";
  return "later";
}

export function dueTaskCount(tasks: Pick<BdmTask, "status" | "effective_due_at">[], today: string): number {
  return tasks.filter((task) => {
    const bucket = taskBucket(task, today);
    return bucket === "overdue" || bucket === "today";
  }).length;
}

export function notifyTasksChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("sd-tasks-changed"));
}

/** Noon UTC keeps the chosen calendar day in London. */
export function dateInputToTimestamp(day: string): string {
  return `${day}T12:00:00.000Z`;
}
