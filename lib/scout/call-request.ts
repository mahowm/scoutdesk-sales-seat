/**
 * What the portal can already do, and what a call request still needs.
 * list_notifications, notification_counts and mark_notifications_read only
 * read or mark the signed-in person's own notifications. Nothing here creates one.
 */
export const CALL_REQUEST_MISSING = [
  "A sales RPC that creates a staff notification for admins, with the client name, a phone number and a preferred time. The portal can only list, count and mark read.",
  "An email to the admins for that same request. This app has no mail sender.",
  "A staff call-request record. comment_sequence only comments on an existing sequence, and a new chat has no sequence yet.",
] as const;

export function callRequestCanNotify(): false {
  return false;
}
