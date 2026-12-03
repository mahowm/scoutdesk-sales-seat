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

/** Client line from the estimate. The status itself is not shown. */
export function clientSetupLine(step: unknown): string | null {
  const estimate = estimateOf(step);
  if (estimate) {
    if (/source|vendor|connect|queue|key|directory|status/i.test(estimate)) return SETTING_UP_LINE;
    return /^setting up\b/i.test(estimate) ? estimate : `Setting up, ${estimate}`;
  }
  if (!WAITING.has(statusOf(step))) return null;
  return SETTING_UP_LINE;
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
