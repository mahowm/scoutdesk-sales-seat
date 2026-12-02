import { stageLabel } from "@/lib/format";
import { BRAND_NAME } from "@/lib/brand";

export type StageDetails = "reason" | "when" | "deal";

export type StageDrop =
  | { action: "ignore" }
  | { action: "refuse"; message: string }
  | { action: "move"; details: StageDetails | null };

/** Fallback when move_lead_stage has not returned allowed_to_states. */
const LOCAL_ALLOWED: Record<string, readonly string[]> = {
  published: ["accepted", "in_outreach", "meeting_arranged", "won", "lost", "rejected"],
  accepted: ["published", "in_outreach", "meeting_arranged", "won", "lost", "rejected"],
  in_outreach: ["published", "accepted", "meeting_arranged", "won", "lost", "rejected"],
  meeting_arranged: ["published", "accepted", "in_outreach", "won", "lost", "rejected"],
  lost: ["in_outreach"],
};

const DETAILS: Record<string, StageDetails> = {
  meeting_arranged: "when",
  lost: "reason",
  rejected: "reason",
  won: "deal",
};

export function localAllowedStages(from: string): string[] {
  return [...(LOCAL_ALLOWED[from] ?? [])];
}

export function allowedFromRefusal(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

export function stageMovePlan(from: string, to: string, allowed: readonly string[] | null = null): StageDrop {
  if (from === to) return { action: "ignore" };
  const targets = allowed ?? localAllowedStages(from);
  if (!targets.includes(to)) return { action: "refuse", message: refuseMessage(from) };
  return { action: "move", details: DETAILS[to] ?? null };
}

export function stageMovedTitle(from: string, to: string): string {
  return `Moved from ${stageLabel(from)} to ${stageLabel(to)}`;
}

function refuseMessage(from: string): string {
  if (from === "rejected") return `A rejected lead can only be reopened by ${BRAND_NAME} support.`;
  if (from === "won") return "A sale is recorded on this lead and cannot be moved.";
  if (from === "expired") return "The time on this lead has ended, so it cannot be moved.";
  return "That stage change is not available.";
}
