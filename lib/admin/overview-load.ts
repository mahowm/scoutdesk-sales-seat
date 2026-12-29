import { AdminApiError } from "@/lib/admin/api";

export const OVERVIEW_TIMEOUT_MESSAGE = "The overview took too long to load. Please try again.";

/** A missing count stays a dash. An explicit null is unavailable, and is never shown as 0. */
export function overviewCount(value: unknown): string {
  if (value === null) return "Unavailable";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "—";
}

/** Only the two counts the dashboard can return as null use Unavailable. */
export function overviewNullableCount(value: unknown): string {
  if (value === null) return "Unavailable";
  return overviewCount(value);
}

export function isOverviewTimeout(error: unknown): boolean {
  const code = error instanceof AdminApiError ? error.code : null;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if ((code || "").toUpperCase() === "57014") return true;
  return /statement timeout|canceling statement due to statement timeout/i.test(message);
}

export function overviewErrorMessage(error: unknown): string {
  if (isOverviewTimeout(error)) return OVERVIEW_TIMEOUT_MESSAGE;
  return error instanceof Error && error.message.trim() ? error.message : "Could not load the overview.";
}
