/** Query values for /admin/review. The queue field on each row uses the longer approved name. */
export const REVIEW_STATE_AWAITING = "awaiting_signoff";
export const REVIEW_STATE_APPROVED = "approved_unpublished";
export const REVIEW_QUEUE_APPROVED = "approved_awaiting_publish";

const KNOWN = new Set([REVIEW_STATE_AWAITING, REVIEW_STATE_APPROVED, "on_hold", ""]);

/** Keep a known filter, and accept the queue's own approved value as the same filter. */
export function reviewQueueParam(value: string | null | undefined): string {
  const raw = (value || "").trim();
  if (raw === REVIEW_QUEUE_APPROVED) return REVIEW_STATE_APPROVED;
  return KNOWN.has(raw) ? raw : "";
}

/** The queue value a filter selects. An empty filter keeps every row. */
export function reviewQueueForParam(state: string): string | null {
  const param = reviewQueueParam(state);
  if (!param) return null;
  if (param === REVIEW_STATE_APPROVED) return REVIEW_QUEUE_APPROVED;
  return param;
}

export function reviewRowMatches(queue: string | null | undefined, state: string): boolean {
  const wanted = reviewQueueForParam(state);
  if (!wanted) return true;
  return (queue || "") === wanted;
}

export function reviewFilterHref(state: typeof REVIEW_STATE_AWAITING | typeof REVIEW_STATE_APPROVED): string {
  return `/admin/review?state=${state}`;
}
