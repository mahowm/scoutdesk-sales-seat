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

/** What the primary button does for one lead. Publish stays admin-only. */
export type CardRelease = "approve_and_publish" | "approve" | "publish" | "none";

export function cardRelease(input: {
  canSignoff: boolean;
  canPublish: boolean;
  queue?: string | null;
  held?: boolean;
}): CardRelease {
  if (input.held || input.queue === "on_hold") return "none";
  if (input.queue === "approved_awaiting_publish") return input.canPublish ? "publish" : "none";
  if (!input.canSignoff) return "none";
  return input.canPublish ? "approve_and_publish" : "approve";
}

/** The disabled bulk button when nothing is selected yet. */
export function emptySelectionRelease(input: {
  canSignoff: boolean;
  canPublish: boolean;
  filter: string;
}): CardRelease {
  if (input.filter === "on_hold") return "none";
  if (input.filter === "approved_unpublished" || input.filter === "approved_awaiting_publish") {
    return input.canPublish ? "publish" : "none";
  }
  if (!input.canSignoff) return "none";
  return input.canPublish ? "approve_and_publish" : "approve";
}

/** One action for a mixed selection. Already-approved leads publish; the rest approve and publish. */
export function bulkRelease(releases: CardRelease[]): CardRelease {
  const active = releases.filter((item) => item !== "none");
  if (active.length === 0) return "none";
  if (active.every((item) => item === "publish")) return "publish";
  if (active.every((item) => item === "approve")) return "approve";
  if (active.some((item) => item === "approve_and_publish" || item === "publish")) return "approve_and_publish";
  return "approve";
}

export function releaseLabel(release: CardRelease, count?: number): string {
  const name =
    release === "approve_and_publish" ? "Approve and publish" :
    release === "publish" ? "Publish" :
    release === "approve" ? "Approve" :
    "";
  if (!name) return "";
  return typeof count === "number" ? `${name} (${count})` : name;
}

export function releaseSteps(release: CardRelease): Array<"approve" | "publish"> {
  if (release === "approve_and_publish") return ["approve", "publish"];
  if (release === "publish") return ["publish"];
  if (release === "approve") return ["approve"];
  return [];
}

export type ReleaseOutcome = {
  ok: boolean;
  /** Signed off, then publish failed. The lead stays where an admin can publish it. */
  approvedOnly: boolean;
  message: string;
};

export function releaseOutcome(input: {
  steps: Array<"approve" | "publish">;
  approveError?: string | null;
  publishError?: string | null;
}): ReleaseOutcome {
  const approve = input.steps.includes("approve");
  const publish = input.steps.includes("publish");
  if (approve && input.approveError) {
    return { ok: false, approvedOnly: false, message: input.approveError };
  }
  if (publish && input.publishError) {
    const reason = input.publishError.trim() || "Not published.";
    if (approve) {
      return { ok: false, approvedOnly: true, message: `Approved, but not published. ${reason}` };
    }
    return { ok: false, approvedOnly: false, message: reason };
  }
  if (approve && publish) return { ok: true, approvedOnly: false, message: "Approved and published." };
  if (publish) return { ok: true, approvedOnly: false, message: "Published." };
  return { ok: true, approvedOnly: false, message: signoffResultLabel("approve") };
}

/** Approve, then publish, using the calls the portal already has. Publish is skipped when approve fails. */
export async function releaseLead(input: {
  steps: Array<"approve" | "publish">;
  approve: () => Promise<unknown>;
  publish: () => Promise<unknown>;
}): Promise<ReleaseOutcome> {
  let approveError: string | null = null;
  let publishError: string | null = null;
  if (input.steps.includes("approve")) {
    try {
      await input.approve();
    } catch (err) {
      approveError = err instanceof Error && err.message.trim() ? err.message : "Not saved.";
    }
  }
  if (!approveError && input.steps.includes("publish")) {
    try {
      await input.publish();
    } catch (err) {
      publishError = err instanceof Error && err.message.trim() ? err.message : "Not published.";
    }
  }
  return releaseOutcome({ steps: input.steps, approveError, publishError });
}

export function leadPageRelease(input: {
  canSignoff: boolean;
  canPublish: boolean;
  held: boolean;
  approved: boolean;
  published: boolean;
}): CardRelease {
  if (input.published) return "none";
  return cardRelease({
    canSignoff: input.canSignoff,
    canPublish: input.canPublish,
    held: input.held,
    queue: input.approved ? "approved_awaiting_publish" : "awaiting_signoff",
  });
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function textOf(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function stampOf(row: Record<string, unknown>): number {
  const raw = textOf(row.signed_off_at) ?? textOf(row.created_at) ?? textOf(row.at) ?? textOf(row.decided_at);
  const time = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(time) ? time : 0;
}

function approvedDecision(value: string | null): boolean {
  return value === "approve" || value === "approved";
}

/** A published lead has already left the review queue. */
export function leadIsPublished(payload: Record<string, unknown> | null | undefined): boolean {
  if (!payload) return false;
  const lead = recordOf(payload.lead) ?? {};
  const state = textOf(lead.state) ?? textOf(payload.state);
  if (state === "published") return true;
  if (textOf(lead.published_lead_id) || textOf(payload.published_lead_id)) return true;
  return Array.isArray(payload.published) && payload.published.length > 0;
}

/** The current sign-off, from the lead row or the latest sign-off record. */
export function leadIsApproved(payload: Record<string, unknown> | null | undefined): boolean {
  if (!payload || leadIsPublished(payload)) return false;
  const lead = recordOf(payload.lead) ?? {};
  const direct = textOf(lead.signoff_decision) ?? textOf(payload.signoff_decision);
  if (direct) return approvedDecision(direct);
  const embedded = recordOf(lead.signoff);
  const embeddedDecision = textOf(embedded?.decision) ?? textOf(embedded?.signoff_decision);
  if (embeddedDecision) return approvedDecision(embeddedDecision);
  if (!Array.isArray(payload.signoffs) || payload.signoffs.length === 0) return false;
  const rows = payload.signoffs
    .map(recordOf)
    .filter((row): row is Record<string, unknown> => Boolean(row));
  if (!rows.length) return false;
  const stamped = rows.map((row, index) => ({ row, index, time: stampOf(row) }));
  const chosen = stamped.some((item) => item.time > 0)
    ? stamped.reduce((best, item) => (item.time >= best.time ? item : best))
    : stamped[stamped.length - 1];
  return approvedDecision(textOf(chosen.row.decision) ?? textOf(chosen.row.signoff_decision));
}
