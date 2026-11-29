const STORAGE_KEY = "sd_seat_v1";

export type LegacyTask = {
  id: string;
  userId: string;
  publishedLeadId: string;
  title: string;
  dueOn: string | null;
  doneAt: string | null;
  snoozedUntil: string | null;
};

export function legacyTasksFrom(file: unknown, userId: string): LegacyTask[] {
  if (!file || typeof file !== "object") return [];
  const tasks = (file as { tasks?: unknown }).tasks;
  if (!Array.isArray(tasks)) return [];
  return tasks.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (row.userId !== userId || typeof row.title !== "string" || !row.title.trim()) return [];
    if (typeof row.publishedLeadId !== "string" || !row.publishedLeadId) return [];
    return [{
      id: typeof row.id === "string" ? row.id : "",
      userId,
      publishedLeadId: row.publishedLeadId,
      title: row.title.trim(),
      dueOn: typeof row.dueOn === "string" ? row.dueOn : null,
      doneAt: typeof row.doneAt === "string" ? row.doneAt : null,
      snoozedUntil: typeof row.snoozedUntil === "string" ? row.snoozedUntil : null,
    }];
  });
}

export function readLegacyTasks(userId: string): LegacyTask[] {
  if (typeof window === "undefined") return [];
  try {
    return legacyTasksFrom(JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "null"), userId);
  } catch {
    return [];
  }
}

export function clearLegacyTasks() {
  if (typeof window === "undefined") return;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "null");
    if (!parsed || typeof parsed !== "object") return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...parsed, tasks: [] }));
  } catch {
    /* leave the file alone when it cannot be read */
  }
}
