/** The ordinary save failure. A second statement timeout ends the job with this. */
export const SCOUT_TIMEOUT_LINE = "Scout could not save that just now. Try again in a moment.";

/** Shown at once when a later message is appended to a chat that submit has already closed. */
export const SENT_TO_TEAM = "That's been sent to our team. Start a new chat for more changes.";

export class ScoutCallTimeout extends Error {
  constructor() {
    super(SCOUT_TIMEOUT_LINE);
    this.name = "ScoutCallTimeout";
  }
}

type RpcError = { code?: string | null; message?: string | null } | null;

export function isStatementTimeout(error: RpcError): boolean {
  if (!error) return false;
  if ((error.code || "").toUpperCase() === "57014") return true;
  return /statement timeout|canceling statement due to statement timeout/i.test(error.message || "");
}

/** One retry for SQLSTATE 57014. A second timeout stops the turn. */
export async function callWithTimeoutRetry<T extends { error: RpcError }>(call: () => Promise<T>): Promise<T> {
  const first = await call();
  if (!isStatementTimeout(first.error)) return first;
  const second = await call();
  if (isStatementTimeout(second.error)) throw new ScoutCallTimeout();
  return second;
}

export function closedSessionReply(input: { message?: string | null } | null | undefined): string | null {
  return /scout session is closed/i.test(input?.message || "") ? SENT_TO_TEAM : null;
}
