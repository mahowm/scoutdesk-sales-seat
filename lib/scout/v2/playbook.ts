import { isFailedReply } from "@/lib/scout/recover";

/** Off unless SCOUT_PLAYBOOK is exactly v2. Live stays on v1 while this is unset. */
export function scoutPlaybook(env: Record<string, string | undefined> = process.env): "v1" | "v2" {
  return (env.SCOUT_PLAYBOOK || "").trim() === "v2" ? "v2" : "v1";
}

/**
 * The session row wins over the transcript. An edit chat, and any chat stamped
 * playbook version 2, stays on v2 even when the replies skip the opening.
 * Transcript inference is only for a legacy session with no stamp.
 * The flag still chooses a new chat. Flag off does not open v2 unless the row says so.
 */
export function resolvePlaybook(input: {
  flag: "v1" | "v2";
  sticky: "v1" | "v2" | null;
  hasPriorAssistant: boolean;
  /** Set from stored replies. Used only when the session row has no stamp. */
  transcript?: "v1" | "v2" | null;
  /** Present when the session row was loaded. Null when this chat has no row. */
  session?: { purpose?: string | null; playbookVersion?: number | null } | null;
}): "v1" | "v2" {
  const purpose = (input.session?.purpose || "").trim();
  const version = input.session?.playbookVersion;
  if (purpose === "edit_sequence") return "v2";
  if (version === 2) return "v2";
  if (typeof version === "number" && Number.isFinite(version)) return "v1";
  if (input.flag !== "v2") return "v1";
  if (input.transcript === "v1") return "v1";
  if (input.transcript === "v2") return "v2";
  if (input.sticky === "v1") return "v1";
  if (input.sticky === "v2") return "v2";
  if (input.hasPriorAssistant) return "v1";
  return "v2";
}

/** The locked intro marks a v2 chat. Any other stored reply stays on v1. */
export function transcriptEdition(messages: Array<{ role: string; content: string }>): "v1" | "v2" | null {
  const assistants = messages.filter((item) => item.role === "assistant" && item.content.trim());
  if (assistants.length === 0) return null;
  if (assistants.some((item) => item.content.includes(V2_LOCKED_INTRO))) return "v2";
  return "v1";
}

export const V2_SAVED_LINE = "I've sent it to the ScoutDesk team. They check every lead pipeline before anything runs.";

export const HOMEWORK_LINE = "Doing some homework on your business…";

/** A real Scout reply. The status string is not a reply. */
export function scoutJobReply(reply: string | undefined): string {
  const text = (reply || "").trim();
  if (!text || text === HOMEWORK_LINE) return "";
  return text;
}

/** Shown only while this turn's research phase is still running and no reply has landed. */
export function homeworkVisible(job: { phase?: string; status?: string; reply?: string }): boolean {
  if (job.status !== "running") return false;
  if (scoutJobReply(job.reply)) return false;
  return job.phase === "homework";
}

/** A stale poll must not turn the homework line back on. A finished job never shows it. */
export function shouldSetHomework(stale: boolean, job: { phase?: string; status?: string; reply?: string }): boolean {
  if (stale) return false;
  return homeworkVisible(job);
}

/** Every finished job ends the poll. Homework and building only wait while the job is still running. */
export function jobPollDecision(job: { status?: string; phase?: string; reply?: string; blocking?: string; draft?: unknown }): "wait" | "reply" | "failed" {
  if (job.status === "done" || job.status === "error") {
    const reply = scoutJobReply(job.reply);
    if ((!reply || isFailedReply(reply)) && !(job.blocking || "").trim()) return "failed";
    return "reply";
  }
  return "wait";
}

export const V2_LOCKED_INTRO = "Hi, I'm Scout. I've done some homework on your business already. I'll suggest who your best-fit customers are and the moments they're most likely to need you, and you tell me where I'm right or wrong. It takes about 10 minutes, and you'll see your draft build as we go. Our team checks everything before it goes live.";

export const V2_READY_QUESTION = "Are you ready to start?";

export const V2_OPENING_CHIPS = ["Yes, let's go", "What will we cover?", "Not just now"] as const;

/** The one opening the screen stores: the locked paragraph, a blank line, then the question. */
export function v2OpeningMessage(): string {
  return `${V2_LOCKED_INTRO}\n\n${V2_READY_QUESTION}`;
}

export const V2_COVER_REPLY = "We'll look at what you sell, who your best customers are, and the moments they're most likely to need you. Then you'll see a draft. Are you ready to start?";

export const V2_LATER_REPLY = "No problem. Come back whenever you're ready and we'll pick this up.";

/**
 * Short replies for the opening chips. "Not just now" does not start the homework.
 * A ready answer returns null so the model runs Move 1.
 */
export function openingHold(text: string): { reply: string; suggestions: string[] } | null {
  const cleaned = text.trim().toLowerCase().replace(/[.!?]+$/g, "");
  if (cleaned === "what will we cover") {
    return { reply: V2_COVER_REPLY, suggestions: ["Yes, let's go", "Not just now"] };
  }
  if (cleaned === "not just now") return { reply: V2_LATER_REPLY, suggestions: [] };
  return null;
}
