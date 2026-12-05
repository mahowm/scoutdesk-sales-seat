/** Live intake on a pipeline card. Absent when the database has not sent `intake`. */
export type PipelineIntake = {
  dailyLimit: number;
  todayCount: number;
  remaining: number;
  paused: boolean;
  limitReached: boolean;
  ukDay: string | null;
  resetsAt: string | null;
  setBy: string | null;
  reason: string | null;
  approvalRef: string | null;
};

export const SCOUT_INTAKE_MIN = 0;
export const SCOUT_INTAKE_MAX = 1000;
export const SCOUT_INTAKE_DEFAULT = 50;
export const STAFF_INTAKE_MAX = 100000;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A whole number inside the range, or null. Numeric strings are accepted. */
export function wholeIntake(value: unknown, max: number): number | null {
  const number = typeof value === "number"
    ? value
    : typeof value === "string" && /^-?\d+$/.test(value.trim())
      ? Number(value.trim())
      : Number.NaN;
  if (!Number.isInteger(number) || number < SCOUT_INTAKE_MIN || number > max) return null;
  return number;
}

/** Null when the card has no usable intake object. The screen then hides the line. */
export function parseIntake(value: unknown): PipelineIntake | null {
  const row = record(value);
  const dailyLimit = wholeIntake(row?.daily_limit, STAFF_INTAKE_MAX);
  if (dailyLimit === null) return null;
  const todayCount = typeof row?.today_count === "number" && row.today_count >= 0 ? row.today_count : 0;
  const remaining = typeof row?.remaining === "number" && row.remaining >= 0 ? row.remaining : Math.max(0, dailyLimit - todayCount);
  const setBy = text(row?.set_by);
  return {
    dailyLimit,
    todayCount,
    remaining,
    paused: row?.paused === true || dailyLimit === 0,
    limitReached: row?.limit_reached === true,
    ukDay: text(row?.uk_day) || null,
    resetsAt: text(row?.resets_at) || null,
    setBy: setBy && !/^[0-9a-f-]{32,}$/i.test(setBy) ? setBy : null,
    reason: text(row?.reason) || null,
    approvalRef: text(row?.approval_ref) || null,
  };
}

function ukClock(iso: string | null): string {
  if (!iso) return "00:00";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "00:00";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

/** Client and staff share this sentence. It names no field, reason or ref. */
export function intakeClientLine(intake: PipelineIntake): string {
  if (intake.paused) return "Paused";
  if (intake.limitReached) return `Today's limit reached, more from ${ukClock(intake.resetsAt)}`;
  return `Up to ${intake.dailyLimit} new leads a day, ${intake.todayCount} so far today`;
}

/** The draft has no count for today. 0 is a pause. */
export function intakeDraftLine(limit: number): string {
  if (limit === 0) return "Paused";
  return `Up to ${limit} new leads a day`;
}

/** Staff only. The client view never calls this. */
export function intakeStaffNote(intake: PipelineIntake): string | null {
  const parts = [
    intake.setBy ? `Set by ${intake.setBy}` : "",
    intake.reason || "",
    intake.approvalRef || "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

export function intakeEditIssue(limit: string, reason: string): string | null {
  if (!reason.trim()) return "A reason is required.";
  if (wholeIntake(limit.trim(), STAFF_INTAKE_MAX) === null) return "Enter a whole number from 0 to 100000. 0 pauses intake.";
  return null;
}

/** Friendly text for the staff limit call. No function or field names. */
export function intakeLimitError(code?: string | null, message?: string | null): string {
  const detail = message?.trim() || "";
  if (code === "42501" && /aal2|mfa|authenticator/i.test(detail)) return "Confirm your authenticator, then try again.";
  if (/aal2|mfa required|authenticator/i.test(detail)) return "Confirm your authenticator, then try again.";
  if (code === "22023" || /out of range|between 0|100000|not an integer|whole number/i.test(detail)) {
    return "Enter a whole number from 0 to 100000. 0 pauses intake.";
  }
  if (code === "P0002") return "That lead pipeline could not be found.";
  return "The daily limit was not saved.";
}

/** The line shows the limit just saved, even when the next read is still the previous figure. */
export function intakeFromStaffSave(current: PipelineIntake, limit: number, reason: string, returned: unknown): PipelineIntake {
  const row = record(returned);
  const parsed = parseIntake(returned) || parseIntake(row?.intake);
  if (parsed && parsed.dailyLimit === limit) return { ...parsed, reason: parsed.reason || reason };
  return {
    ...current,
    dailyLimit: limit,
    paused: limit === 0,
    remaining: Math.max(0, limit - current.todayCount),
    limitReached: limit > 0 && current.todayCount >= limit,
    reason,
  };
}

export function dailyIntakeLimitArgs(input: { sequenceId: string; limit: number; reason: string }): Record<string, unknown> {
  return {
    p_sequence_id: input.sequenceId,
    p_daily_limit: input.limit,
    p_reason: input.reason.trim(),
  };
}
