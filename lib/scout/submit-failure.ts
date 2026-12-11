/**
 * What the client is told when a lead pipeline could not be sent to the ScoutDesk team.
 * Nothing here names a function, a column or an error code. The engine's own message is logged
 * on the server and never shown.
 */
export const SUBMIT_FAILED_LINE =
  "I haven't sent this to the ScoutDesk team yet, so nothing has gone to them. Your lead pipeline is still open here. Ask me to send it again in a moment.";

export const SUBMIT_FAILED_AUDIENCE_SIZE_LINE =
  "I haven't sent this to the ScoutDesk team yet. The number of companies to watch needs to be a whole number from 1 to 2,000. Tell me how many you'd like and I'll send it again.";

export const AUDIENCE_SIZE_CODE = "invalid_audience_max_size";

/** A database error as the portal sees it, or one entry from a dry run's errors list. */
export type RpcErrorLike = {
  message?: unknown;
  details?: unknown;
  detail?: unknown;
  hint?: unknown;
  code?: unknown;
  sqlstate?: unknown;
  reason?: unknown;
};

type Problem = { code: string; message: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** `details` arrives as a JSON string. A dry run puts the same JSON in `reason`. Both can already be objects. */
function jsonOf(value: unknown): Record<string, unknown> | null {
  const direct = asRecord(value);
  if (direct) return direct;
  const raw = asText(value).trim();
  if (!raw.startsWith("{")) return null;
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** The problems the engine listed (migration 0173), whichever field they came in. */
export function engineProblems(error: unknown): Problem[] {
  const row = asRecord(error);
  if (!row) return [];
  const found: Problem[] = [];
  for (const source of [row.details, row.detail, row.reason, asRecord(row.error)?.reason, asRecord(row.error)?.details]) {
    const parsed = jsonOf(source);
    const list = Array.isArray(parsed?.problems) ? parsed.problems : [];
    for (const item of list) {
      const problem = asRecord(item);
      const code = asText(problem?.code);
      if (code) found.push({ code, message: asText(problem?.message) });
    }
  }
  const errors = Array.isArray(row.errors) ? row.errors : [];
  for (const item of errors) if (item !== error) found.push(...engineProblems(item));
  return found;
}

function textOf(error: unknown): string {
  if (typeof error === "string") return error;
  const row = asRecord(error);
  if (!row) return "";
  return [row.message, row.details, row.detail, row.hint].map((item) => (typeof item === "string" ? item : "")).join(" ");
}

/** True for the engine's audience size refusal, in the 0173 shape or in older plain wording. */
export function isAudienceSizeError(error: unknown): boolean {
  if (engineProblems(error).some((problem) => problem.code === AUDIENCE_SIZE_CODE)) return true;
  return /max_size|audience size|invalid_audience_max_size/i.test(textOf(error));
}

/** The plain line for a failed send. Takes the database error, or just its text. */
export function plainSubmitFailure(error: unknown): string {
  return isAudienceSizeError(error) ? SUBMIT_FAILED_AUDIENCE_SIZE_LINE : SUBMIT_FAILED_LINE;
}

/** One server log line. The message comes from the database and carries no secrets. */
export function logSubmitFailure(path: "initial_build" | "edit_ops", detail: string | null | undefined, log: (line: string) => void = (line) => console.error(line)): void {
  log(`scout_submit_failed path=${path} detail=${String(detail || "unknown").replace(/\s+/g, " ").slice(0, 300)}`);
}

/** The database code on an error, when there is one. 22023 and 42501 are client and permission errors. */
export function sqlstateOf(error: unknown): string | null {
  const row = asRecord(error);
  const code = asText(row?.sqlstate) || asText(row?.code);
  return code ? code.slice(0, 12) : null;
}
