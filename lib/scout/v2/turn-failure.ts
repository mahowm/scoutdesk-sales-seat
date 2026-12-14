/**
 * What a Scout turn does when the model or a tool fails after the draft has already changed.
 *
 * The draft is stored with the assistant message, so a turn that changed it must always answer, or the
 * chat is left with a draft on the server, an old one on screen and an unanswered message that fails
 * the same way on every retry.
 */
export const DRAFT_UPDATED_LINE = "I've updated your draft. Anything else you'd like to change?";

export type TurnFailure = { name: string; status: number; code: string; message: string };

/** A short, key-free description of a thrown error, for the server log and the staff alert. */
export function describeTurnFailure(err: unknown): TurnFailure {
  const row = err && typeof err === "object" ? err as { name?: unknown; status?: unknown; code?: unknown; message?: unknown } : {};
  const name = typeof row.name === "string" && row.name ? row.name.slice(0, 40) : "Error";
  const status = typeof row.status === "number" && Number.isFinite(row.status) ? row.status : 0;
  const sqlstate = typeof row.code === "string" && /^[A-Za-z0-9]{1,10}$/.test(row.code) ? row.code : "";
  const message = (typeof row.message === "string" ? row.message : "")
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, "[redacted]")
    .replace(/\b(bearer\s+)[A-Za-z0-9._-]{6,}/gi, "$1[redacted]")
    .replace(/\s+/g, " ")
    .slice(0, 160);
  const code = status ? "model_" + status : sqlstate ? name + "_" + sqlstate : name;
  return { name, status, code: code.slice(0, 40), message };
}
