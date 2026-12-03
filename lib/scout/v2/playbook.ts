/** Off unless SCOUT_PLAYBOOK is exactly v2. Live stays on v1 while this is unset. */
export function scoutPlaybook(env: Record<string, string | undefined> = process.env): "v1" | "v2" {
  return (env.SCOUT_PLAYBOOK || "").trim() === "v2" ? "v2" : "v1";
}

/**
 * The flag chooses a new chat. A chat that already has Scout's replies stays
 * on the edition it started with. Flag off never opens v2.
 */
export function resolvePlaybook(input: {
  flag: "v1" | "v2";
  sticky: "v1" | "v2" | null;
  hasPriorAssistant: boolean;
  /** Set from stored replies. v1 replies are never promoted. */
  transcript?: "v1" | "v2" | null;
}): "v1" | "v2" {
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

export const V2_SAVED_LINE = "I've sent it to the Scout Desk team. They check every sequence before anything runs.";

/** The homework line stays only while that phase is still running and no reply has landed. */
export function homeworkVisible(job: { phase?: string; status?: string; reply?: string }): boolean {
  if (job.status === "done" || job.status === "error") return false;
  if ((job.reply || "").trim()) return false;
  return job.phase === "homework" && job.status === "running";
}

export const V2_LOCKED_INTRO = "Hi, I'm Scout. I've done some homework on your business already. I'll suggest who your best-fit customers are and the moments they're most likely to need you, and you tell me where I'm right or wrong. It takes about 10 minutes, and you'll see your draft build as we go. Our team checks everything before it goes live.";

export const HOMEWORK_LINE = "Doing some homework on your business…";
