/** Held-lead decisions. Off unless NEXT_PUBLIC_HELD_LEAD_DECISIONS is exactly "true". */

export function heldDecisionsEnabled(): boolean {
  return process.env.NEXT_PUBLIC_HELD_LEAD_DECISIONS === "true";
}

/** sales.admin_decide_held_lead allows staff admin and operator, and refuses qa. */
export function heldDecisionRole(role: string | null | undefined): boolean {
  return role === "admin" || role === "operator";
}

export type HeldDecisionKind = "fit" | "redraft";

/** Mark as fit only for needs_human. Redo message only for qualified. Anything else, including no decision, shows neither. */
export function heldDecisionKind(decision: string | null | undefined): HeldDecisionKind | null {
  if (decision === "needs_human") return "fit";
  if (decision === "qualified") return "redraft";
  return null;
}

export function heldNoteError(note: string): string | null {
  const length = note.trim().length;
  if (length < 5) return "A note of at least 5 characters is required.";
  if (length > 2000) return "The note must be 2000 characters or fewer.";
  return null;
}

export function heldConfirm(kind: HeldDecisionKind, company: string): string {
  const name = company.trim() || "this company";
  if (kind === "fit") {
    return `Mark ${name} as a fit? Research is set to qualified in your name and the lead goes on to find contacts (or straight to a new message if it already has contacts).`;
  }
  return `Write a new message for ${name}? The research stays as it is; the message and QA start again with a fresh set of tries.`;
}

export function heldDecisionDone(kind: HeldDecisionKind): string {
  return kind === "fit" ? "Marked as a fit." : "New message requested.";
}

export function heldRpcMissing(code: string | null | undefined, message: string | null | undefined): boolean {
  const detail = message ?? "";
  return code === "PGRST202" || code === "42883" || /PGRST202|42883/.test(detail);
}

/** 55000 "use Mark as fit first" is the redo-before-fit refusal. Say that in a full sentence. */
export function heldDecisionError(code: string | null | undefined, message: string | null | undefined): string {
  const detail = message?.trim() || "That was not saved.";
  if (code === "55000" && /mark as fit first/i.test(detail)) {
    return "Mark this lead as a fit before you redo the message.";
  }
  return detail;
}

export function heldDecisionArgs(input: {
  leadId: string;
  decision: HeldDecisionKind;
  note: string;
  actAs?: string | null;
}): {
  p_lead_id: string;
  p_decision: HeldDecisionKind;
  p_note: string;
  p_act_as_session: string | null;
} {
  return {
    p_lead_id: input.leadId,
    p_decision: input.decision,
    p_note: input.note.trim(),
    p_act_as_session: input.actAs ?? null,
  };
}
