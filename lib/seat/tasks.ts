export type TaskRecord = {
  id: string;
  userId: string;
  publishedLeadId: string;
  title: string;
  dueOn: string | null;
  doneAt: string | null;
  snoozedUntil: string | null;
  createdAt: string;
};

export type TaskBucket = "done" | "snoozed" | "overdue" | "today" | "later" | "undated";

export function classifyTask(task: Pick<TaskRecord, "dueOn" | "doneAt" | "snoozedUntil">, today: string): TaskBucket {
  if (task.doneAt) return "done";
  if (task.snoozedUntil && task.snoozedUntil > today) return "snoozed";
  if (!task.dueOn) return "undated";
  if (task.dueOn < today) return "overdue";
  if (task.dueOn === today) return "today";
  return "later";
}

export function todayTaskCount(tasks: Pick<TaskRecord, "dueOn" | "doneAt" | "snoozedUntil">[], today: string): number {
  return tasks.filter((task) => {
    const bucket = classifyTask(task, today);
    return bucket === "overdue" || bucket === "today";
  }).length;
}

export function createTask(input: {
  id: string;
  userId: string;
  publishedLeadId: string;
  title: string;
  dueOn: string | null;
  createdAt: string;
}): TaskRecord {
  return {
    ...input,
    title: input.title.trim(),
    doneAt: null,
    snoozedUntil: null,
  };
}

export function completeTask(task: TaskRecord, done: boolean, at: string): TaskRecord {
  return { ...task, doneAt: done ? at : null };
}

export function snoozeTask(task: TaskRecord, until: string): TaskRecord {
  return { ...task, snoozedUntil: until, doneAt: null };
}
