/** Shown with Try again when a turn does not come back. Not a Scout message. */
export const SCOUT_TRY_AGAIN = "That reply didn't come through.";

const FAILURE_COPY = /could not reply/i;

export type TurnMessage = { role: string; content: string };

export type PendingScoutTurn = {
  clientMsgId: string;
  content: string;
  jobId?: string;
  retried?: boolean;
};

export type JobView = "missing" | "running" | "done" | "failed";

export type RecoveryStep = "done" | "poll" | "resubmit" | "try-again";

export function pendingTurnKey(sessionId: string): string {
  return `sd-scout-pending:${sessionId}`;
}

/** A local failure line is not Scout's answer. */
export function isFailedReply(content: string): boolean {
  return FAILURE_COPY.test(content);
}

/** Drop a stored failure line. It is UI state, not Scout's answer. */
export function visibleTranscript<T extends TurnMessage>(messages: T[]): T[] {
  return messages.filter((item) => item.content.trim() && !(item.role === "assistant" && isFailedReply(item.content)));
}

/** The latest real turn is the user's, so a reply is still owed. */
export function turnAwaitingReply(messages: TurnMessage[]): boolean {
  const real = visibleTranscript(messages);
  return real[real.length - 1]?.role === "user";
}

/**
 * A background turn may finish after another job already stored the reply.
 * Never store the failure sentence, and never store a second answer.
 */
export function shouldPersistAssistantReply(messages: TurnMessage[], content: string): boolean {
  if (!content.trim() || isFailedReply(content)) return false;
  return turnAwaitingReply(messages);
}

/** A fetch that died because the page was hidden is still in progress. */
export function hiddenFetchIsPending(input: { hidden: boolean; leftPage: boolean; errorName?: string }): boolean {
  if (input.hidden || input.leftPage) return true;
  return input.errorName === "AbortError";
}

export function readPending(storage: { getItem(key: string): string | null }, sessionId: string): PendingScoutTurn | null {
  if (!sessionId) return null;
  try {
    const parsed = JSON.parse(storage.getItem(pendingTurnKey(sessionId)) || "null") as Partial<PendingScoutTurn> | null;
    if (!parsed || typeof parsed.clientMsgId !== "string" || typeof parsed.content !== "string" || !parsed.content.trim()) return null;
    return {
      clientMsgId: parsed.clientMsgId,
      content: parsed.content,
      ...(typeof parsed.jobId === "string" && parsed.jobId ? { jobId: parsed.jobId } : {}),
      ...(parsed.retried === true ? { retried: true } : {}),
    };
  } catch {
    return null;
  }
}

export function writePending(storage: { setItem(key: string, value: string): void }, sessionId: string, turn: PendingScoutTurn): void {
  if (!sessionId) return;
  try {
    storage.setItem(pendingTurnKey(sessionId), JSON.stringify(turn));
  } catch {
    // The turn can still be recovered from the saved chat.
  }
}

export function clearPending(storage: { removeItem(key: string): void }, sessionId: string): void {
  if (!sessionId) return;
  try {
    storage.removeItem(pendingTurnKey(sessionId));
  } catch {
    // The stored id expires with the tab.
  }
}

/**
 * What to do when the chat is open again and the last real turn is the user's.
 * Poll a live job, show a finished one, or send the same turn once more.
 */
export function nextRecovery(input: { awaiting: boolean; job: JobView | null; retried: boolean }): RecoveryStep {
  if (!input.awaiting) return "done";
  if (input.job === "running") return "poll";
  if (input.job === "done") return "done";
  if (input.retried) return "try-again";
  return "resubmit";
}
