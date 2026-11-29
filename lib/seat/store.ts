export type SeatTask = {
  id: string;
  userId: string;
  publishedLeadId: string;
  title: string;
  dueOn: string | null;
  doneAt: string | null;
  createdAt: string;
};

export type SeatNote = {
  id: string;
  userId: string;
  publishedLeadId: string;
  body: string;
  createdAt: string;
};

export type SeatOutcome = {
  id: string;
  userId: string;
  publishedLeadId: string;
  event: string;
  at: string;
  note: string | null;
  personName: string | null;
  leadState: string | null;
};

type SeatFile = {
  tasks: SeatTask[];
  notes: SeatNote[];
  outcomes: SeatOutcome[];
  linkedInSent: string[];
  queueByDay: Record<string, string[]>;
};

const STORAGE_KEY = "sd_seat_v1";

const EMPTY: SeatFile = {
  tasks: [],
  notes: [],
  outcomes: [],
  linkedInSent: [],
  queueByDay: {},
};

function readFile(): SeatFile {
  if (typeof window === "undefined") return structuredClone(EMPTY);
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(EMPTY);
    const parsed = JSON.parse(raw) as Partial<SeatFile>;
    return {
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      outcomes: Array.isArray(parsed.outcomes) ? parsed.outcomes : [],
      linkedInSent: Array.isArray(parsed.linkedInSent) ? parsed.linkedInSent : [],
      queueByDay: parsed.queueByDay && typeof parsed.queueByDay === "object" ? parsed.queueByDay : {},
    };
  } catch {
    return structuredClone(EMPTY);
  }
}

function writeFile(file: SeatFile) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(file));
}

function id(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `seat-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Browser stand-in for the `seat` schema. Tasks and notes move to Postgres
 * after supabase/migrations/20261129194500_seat_tasks_and_notes.sql is applied
 * and the schema is exposed. This module never calls the remote database.
 */
export const seatStore = {
  listTasks(userId: string, publishedLeadId: string): SeatTask[] {
    return readFile()
      .tasks.filter((task) => task.userId === userId && task.publishedLeadId === publishedLeadId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  },

  addTask(userId: string, publishedLeadId: string, title: string, dueOn: string | null): SeatTask {
    const file = readFile();
    const task: SeatTask = {
      id: id(),
      userId,
      publishedLeadId,
      title: title.trim(),
      dueOn,
      doneAt: null,
      createdAt: new Date().toISOString(),
    };
    file.tasks.push(task);
    writeFile(file);
    return task;
  },

  setTaskDone(taskId: string, done: boolean) {
    const file = readFile();
    file.tasks = file.tasks.map((task) =>
      task.id === taskId ? { ...task, doneAt: done ? new Date().toISOString() : null } : task,
    );
    writeFile(file);
  },

  listNotes(userId: string, publishedLeadId: string): SeatNote[] {
    return readFile()
      .notes.filter((note) => note.userId === userId && note.publishedLeadId === publishedLeadId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  addNote(userId: string, publishedLeadId: string, body: string): SeatNote {
    const file = readFile();
    const note: SeatNote = {
      id: id(),
      userId,
      publishedLeadId,
      body: body.trim(),
      createdAt: new Date().toISOString(),
    };
    file.notes.push(note);
    writeFile(file);
    return note;
  },

  listOutcomes(userId: string, publishedLeadId: string): SeatOutcome[] {
    return readFile()
      .outcomes.filter((outcome) => outcome.userId === userId && outcome.publishedLeadId === publishedLeadId)
      .sort((a, b) => b.at.localeCompare(a.at));
  },

  addOutcome(entry: Omit<SeatOutcome, "id">): SeatOutcome {
    const file = readFile();
    const outcome: SeatOutcome = { ...entry, id: id() };
    file.outcomes.push(outcome);
    writeFile(file);
    return outcome;
  },

  linkedInSentIds(userId: string): string[] {
    const prefix = `${userId}:`;
    return readFile()
      .linkedInSent.filter((entry) => entry.startsWith(prefix))
      .map((entry) => entry.slice(prefix.length));
  },

  markLinkedInSent(userId: string, personId: string) {
    const file = readFile();
    const entry = `${userId}:${personId}`;
    if (!file.linkedInSent.includes(entry)) file.linkedInSent.push(entry);
    writeFile(file);
  },

  queuePin(userId: string, date: string): string[] | null {
    const pinned = readFile().queueByDay[`${userId}:${date}`];
    return pinned ? [...pinned] : null;
  },

  setQueuePin(userId: string, date: string, personIds: string[]) {
    const file = readFile();
    file.queueByDay[`${userId}:${date}`] = personIds.slice(0, 10);
    writeFile(file);
  },
};
