export const REVIEW_REASONS = [
  { id: "wrong_ideal_client", label: "Wrong ideal client" },
  { id: "wrong_buying_moments", label: "Wrong buying moments" },
  { id: "missing_buying_moment", label: "Missing buying moment" },
  { id: "source_not_usable", label: "Source not usable" },
  { id: "too_broad", label: "Too broad" },
  { id: "too_narrow", label: "Too narrow" },
  { id: "client_facing_wording", label: "Client-facing wording" },
  { id: "other", label: "Other" },
] as const;

export type ReviewReasonId = (typeof REVIEW_REASONS)[number]["id"];

export function isReviewReason(value: string): value is ReviewReasonId {
  return REVIEW_REASONS.some((reason) => reason.id === value);
}

/** Request-changes and reject need one of the eight reasons. Other needs a note. Approve does not. */
export function reviewDecisionIssue(input: { action: "approve" | "changes" | "reject"; reason: string; note: string }): string | null {
  if (input.action === "approve") return null;
  if (!isReviewReason(input.reason)) return "Pick a reason.";
  if (input.reason === "other" && input.note.trim().length < 3) return "Other needs a note.";
  if (input.action === "changes" && input.note.trim().length < 3) return "Add a note for the change.";
  if (input.action === "reject" && input.note.trim().length < 3) return "Add a note.";
  return null;
}
