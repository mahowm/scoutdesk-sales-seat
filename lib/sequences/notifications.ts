import { botsAlertHrefFor, botsAlertOpensPage } from "@/lib/admin/bots";
import { isSignupAlert } from "@/lib/signup/flow";
import type { SeatNotification } from "@/lib/sequences/model";

/** The bell and the overview alerts both listen, then reload. */
export const NOTIFICATIONS_CHANGED = "sd-notifications-changed";

/** Failures staff are told about (migration 0174), plus the engine's own alert families. */
export const ERROR_NOTIFICATION_KINDS = ["portal_submit_failed", "portal_server_error", "scout_turn_crashed", "scout_log_rejected"] as const;

export function isErrorNotification(kind: string | null | undefined): boolean {
  const value = kind?.trim() || "";
  return (ERROR_NOTIFICATION_KINDS as readonly string[]).includes(value) || /^(engine|db)_/.test(value);
}

const SAFE_ID = /^[A-Za-z0-9_-]+$/;

export function notifyNotificationsChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
}

/** Act-as returns applied:false and must not be sent. Hide the actions instead. */
export function canMarkNotifications(actAsSession: string | null | undefined): boolean {
  return !actAsSession;
}

function safeId(value: string | null): string | null {
  const id = value?.trim() || "";
  if (!SAFE_ID.test(id)) return null;
  return id;
}

function clientPage(clientId: string | null): string | null {
  const id = safeId(clientId);
  return id ? `/admin/clients/${id}` : null;
}

function pipelineRef(ref: string | null): string | null {
  const value = ref?.trim() || "";
  if (!value || /[/?#\s]/.test(value)) return null;
  return value;
}

/**
 * Staff open the admin page for that kind. The client bell opens the lead
 * pipeline. No target means the card is not a link, and nothing falls through
 * to the homepage.
 */
export function notificationHref(
  item: Pick<SeatNotification, "kind" | "ref" | "versionId" | "clientId">,
  place: "staff" | "client",
  staffRole?: string | null,
): string | null {
  if (place === "client") {
    if (isErrorNotification(item.kind)) return null;
    if (isSignupAlert(item.kind) || item.kind === "call_request" || botsAlertOpensPage(item.kind)) return null;
    const ref = pipelineRef(item.ref);
    return ref ? `/lead-pipelines/${encodeURIComponent(ref)}` : null;
  }
  if (isSignupAlert(item.kind) || item.kind === "call_request") return clientPage(item.clientId);
  if (botsAlertOpensPage(item.kind)) return botsAlertHrefFor(staffRole, item.kind, item.clientId);
  const versionId = safeId(item.versionId);
  if (isErrorNotification(item.kind)) {
    if (versionId) return `/admin/lead-pipelines/${versionId}`;
    return clientPage(item.clientId);
  }
  return versionId ? `/admin/lead-pipelines/${versionId}` : null;
}
