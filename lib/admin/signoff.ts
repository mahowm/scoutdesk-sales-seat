export type SignoffDecision = "approve" | "revise" | "reject";

export function signoffNoteError(decision: SignoffDecision, note: string): string | null {
  if (decision === "approve") return null;
  if (note.trim().length < 5) return "A reason of at least 5 characters is required.";
  return null;
}

export function signoffResultLabel(decision: SignoffDecision): string {
  if (decision === "approve") return "Approved. Not published.";
  if (decision === "revise") return "Sent back.";
  return "Rejected.";
}
