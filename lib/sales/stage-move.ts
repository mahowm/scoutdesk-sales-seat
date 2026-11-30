import type { OutcomeEvent } from "@/lib/sales/types";

export type StageDrop =
  | { action: "ignore" }
  | { action: "refuse"; message: string }
  | { action: "move"; event: OutcomeEvent; details: "reason" | "when" | null };

/**
 * Moves record_outcome will actually apply.
 * meeting_arranged cannot return to in_outreach: contacted, replied and proposal_sent
 * leave that stage unchanged. published and expired are not client destinations.
 */
const ALLOWED: Record<string, readonly string[]> = {
  published: ["accepted", "in_outreach", "meeting_arranged", "won", "lost", "rejected"],
  accepted: ["in_outreach", "meeting_arranged", "won", "lost", "rejected"],
  in_outreach: ["meeting_arranged", "won", "lost", "rejected"],
  meeting_arranged: ["won", "lost", "rejected"],
  rejected: ["accepted"],
};

const EVENT_FOR_STAGE: Record<string, OutcomeEvent> = {
  accepted: "accepted",
  in_outreach: "contacted",
  meeting_arranged: "meeting_arranged",
  won: "sale_done",
  lost: "lost",
  rejected: "rejected",
};

const DETAILS: Record<string, "reason" | "when"> = {
  meeting_arranged: "when",
  lost: "reason",
  rejected: "reason",
};

export function stageDrop(from: string, to: string): StageDrop {
  if (from === to) return { action: "ignore" };
  if (!ALLOWED[from]?.includes(to)) return { action: "refuse", message: refuseMessage(from, to) };
  const event = EVENT_FOR_STAGE[to];
  if (!event) return { action: "refuse", message: refuseMessage(from, to) };
  return { action: "move", event, details: DETAILS[to] ?? null };
}

function refuseMessage(from: string, to: string): string {
  if (to === "published") return "A lead cannot be moved back to New.";
  if (to === "expired") return "Expiry is set by the allocation, not by dragging.";
  if (from === "meeting_arranged" && to === "in_outreach") {
    return "A meeting cannot be moved back to In outreach. That outcome does not change the stage.";
  }
  if (from === "won" || from === "lost" || from === "expired") return "This lead is closed and cannot be moved.";
  return "That stage change is not available.";
}
