export type SignoffDecision = "approve" | "revise" | "reject";

export const REWORK_STAGES = [
  { id: "draft_card", label: "Rewrite the message" },
  { id: "contact_find", label: "Find contacts again" },
] as const;

export type ReworkStage = (typeof REWORK_STAGES)[number]["id"];

/** Anything other than finding contacts again stays on the message, which is the database default. */
export function reworkStageChoice(value: string | null | undefined): ReworkStage {
  return value === "contact_find" ? "contact_find" : "draft_card";
}

export function signoffRpcArgs(input: {
  leadId: string;
  decision: SignoffDecision;
  note?: string | null;
  reworkStage?: string | null;
}): Record<string, string> {
  const args: Record<string, string> = {
    p_lead_id: input.leadId,
    p_decision: input.decision,
  };
  const note = input.note?.trim();
  if (note) args.p_note = note;
  if (input.decision === "revise") args.p_rework_stage = reworkStageChoice(input.reworkStage);
  return args;
}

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
