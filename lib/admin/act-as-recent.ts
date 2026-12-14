import type { RecentActAs } from "@/lib/act-as";
import { STAFF_ROLES } from "@/lib/admin/preregister";
import { isActAsHistoryRefused } from "@/lib/sales/routing";

/** Staff are not client users. list_act_as_sessions answers them with 42501. */
export function staffSkipsActAsHistory(role: string | null | undefined): boolean {
  return (STAFF_ROLES as readonly string[]).includes((role || "").trim().toLowerCase());
}

/** Server rows win. A refusal or an empty list falls back to this browser. */
export function recentActAsView<T>(
  sessions: T[] | null,
  local: RecentActAs[],
): { kind: "server"; rows: T[] } | { kind: "local"; rows: RecentActAs[] } | { kind: "empty" } {
  const server = (sessions ?? []).slice(0, 8);
  if (server.length > 0) return { kind: "server", rows: server };
  if (local.length > 0) return { kind: "local", rows: local };
  return { kind: "empty" };
}

/** A refused history call is an empty server list, so the local fallback can show. */
export function sessionsAfterHistoryError(message: string): [] | null {
  return isActAsHistoryRefused(message) ? [] : null;
}
