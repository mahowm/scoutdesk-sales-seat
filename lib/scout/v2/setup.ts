const WAITING = new Set(["not_connected", "building", "broken"]);

export const SETTING_UP_LINE = "Setting up, usually about a week";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function statusOf(step: unknown): string {
  const row = asRecord(step);
  const internal = asRecord(row?.internal);
  return text(row?.connection_status) || text(internal?.connection_status);
}

function estimateOf(step: unknown): string {
  const row = asRecord(step);
  const internal = asRecord(row?.internal);
  return text(row?.setup_estimate) || text(internal?.setup_estimate);
}

function settingUp(step: unknown): boolean {
  const row = asRecord(step);
  return row?.setting_up === true;
}

/** Client line when the database says this step is still being set up. */
export function clientSetupLine(step: unknown): string | null {
  if (!settingUp(step)) return null;
  const estimate = estimateOf(step);
  if (!estimate || /source|vendor|connect|queue|key|directory|status/i.test(estimate)) return SETTING_UP_LINE;
  return /^setting up\b/i.test(estimate) ? estimate : `Setting up, ${estimate}`;
}

export type StaffQueueEntry = {
  queueId: string | null;
  queueRequest: string | null;
  queueStatus: string | null;
  connectionStatus: string | null;
  keyName: string | null;
  keyPresent: boolean | null;
  keyNeeded: string | null;
  keyNote: string | null;
};

function queueEntry(entry: Record<string, unknown>): StaffQueueEntry {
  return {
    queueId: text(entry.queue_id) || null,
    queueRequest: text(entry.queue_request) || null,
    queueStatus: text(entry.queue_status) || null,
    connectionStatus: text(entry.connection_status) || null,
    keyName: text(entry.key_name) || null,
    keyPresent: typeof entry.key_present === "boolean" ? entry.key_present : null,
    keyNeeded: text(entry.key_needed) || null,
    keyNote: text(entry.key_note) || null,
  };
}

/** One line. A note wins. key_needed is only while the vault secret is missing. */
export function staffKeyLine(entry: StaffQueueEntry): string | null {
  if (entry.keyNote) return entry.keyNote;
  if (entry.keyPresent === true) return null;
  if (entry.keyNeeded) return entry.keyNeeded;
  if (entry.keyPresent === false && entry.keyName) return `${entry.keyName} missing`;
  return null;
}

/** Every queue row on a staff step. An older single field is one entry. */
export function staffQueueRequests(step: unknown): StaffQueueEntry[] {
  const row = asRecord(step);
  const listed = Array.isArray(row?.queue_requests) ? row.queue_requests.flatMap((item) => {
    const entry = asRecord(item);
    return entry ? [queueEntry(entry)] : [];
  }) : [];
  if (listed.length > 0) return listed;
  const badge = staffBuildBadge(step);
  if (!badge) return [];
  return [{
    queueId: text(row?.queue_id) || null,
    queueRequest: text(row?.queue_request) || badge.queue,
    queueStatus: null,
    connectionStatus: badge.status,
    keyName: null,
    keyPresent: null,
    keyNeeded: badge.keyNeeded,
    keyNote: null,
  }];
}

export type StaffBuildBadge = {
  status: string;
  queue: string | null;
  keyNeeded: string | null;
};

/** Staff-only. Names the status, the queue request and any key Compass must obtain. */
export function staffBuildBadge(step: unknown): StaffBuildBadge | null {
  const row = asRecord(step);
  const internal = asRecord(row?.internal);
  const status = statusOf(step);
  if (!WAITING.has(status)) return null;
  return {
    status,
    queue: text(row?.queue_request) || text(row?.queue_id) || text(internal?.queue_request) || text(internal?.queue_id) || null,
    keyNeeded: text(row?.key_needed) || text(internal?.key_needed) || null,
  };
}
