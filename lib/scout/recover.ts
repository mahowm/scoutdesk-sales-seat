/** Shown with Try again when a turn does not come back. Not a Scout message. */
export const SCOUT_TRY_AGAIN = "That reply didn't come through.";

/** Shown with Try again when the turn itself ran out of time. */
export const TIME_CAP_LINE = "Sorry, that took too long. Could you send it again?";

/** An empty model reply. Not a deadline. Shown with Try again. Not a form. */
export const EMPTY_REPLY = "Scout could not reply just now. Please try again.";

/** The line beside Try again. A time-cap keeps its own sentence. An empty reply or a 503 says Scout could not reply. */
export function tryAgainCopy(reply?: string | null, status?: number): string {
  const text = (reply || "").trim();
  if (/took too long/i.test(text)) return TIME_CAP_LINE;
  if (status === 503 || !text || /could not reply/i.test(text)) return EMPTY_REPLY;
  return SCOUT_TRY_AGAIN;
}

const FAILURE_COPY = /could not reply|took too long/i;

export type TurnMessage = { role: string; content: string };

export type PendingScoutTurn = {
  clientMsgId: string;
  content: string;
  jobId?: string;
  retried?: boolean;
};

export type JobView = "missing" | "running" | "done" | "error" | "failed";

export type RecoveryStep = "done" | "poll" | "resubmit" | "try-again";

/** How long a turn may sit with no reply and no live job before we send it again, or give up. */
export const PENDING_GIVE_UP_MS = 25_000;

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
  if (input.job === "error") return "try-again";
  if (input.job === "running") return "poll";
  if (input.job === "done") return "done";
  if (input.retried) return "try-again";
  return "resubmit";
}

/**
 * A lost POST has no job id. Coming back, or waiting with nothing live, sends
 * that turn once. After that, stop spinning and offer Try again.
 */
export function stalledTurnAction(input: {
  awaiting: boolean;
  job: JobView | null;
  retried: boolean;
  waitedMs: number;
  returned: boolean;
}): RecoveryStep {
  if (!input.awaiting) return "done";
  if (input.job === "error") return "try-again";
  if (input.job === "done" || input.job === "running") return "poll";
  const quietLongEnough = input.waitedMs >= PENDING_GIVE_UP_MS;
  if (!input.retried && (input.returned || quietLongEnough)) return "resubmit";
  if (input.retried && quietLongEnough) return "try-again";
  return "poll";
}
