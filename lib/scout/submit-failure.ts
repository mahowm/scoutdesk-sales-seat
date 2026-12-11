/**
 * What the client is told when a lead pipeline could not be sent to the ScoutDesk team.
 * Nothing here names a function, a column or an error code. The engine's own message is logged
 * on the server and never shown.
 */
export const SUBMIT_FAILED_LINE =
  "I haven't sent this to the ScoutDesk team yet, so nothing has gone to them. Your lead pipeline is still open here. Ask me to send it again in a moment.";

export const SUBMIT_FAILED_AUDIENCE_SIZE_LINE =
  "I haven't sent this to the ScoutDesk team yet. The number of companies to watch needs to be a whole number from 1 to 2,000. Tell me how many you'd like and I'll send it again.";

/** The plain line for a failed send. */
export function plainSubmitFailure(detail: string | null | undefined): string {
  if (/max_size|audience size/i.test(detail || "")) return SUBMIT_FAILED_AUDIENCE_SIZE_LINE;
  return SUBMIT_FAILED_LINE;
}

/** One server log line. The message comes from the database and carries no secrets. */
export function logSubmitFailure(path: "initial_build" | "edit_ops", detail: string | null | undefined, log: (line: string) => void = (line) => console.error(line)): void {
  log(`scout_submit_failed path=${path} detail=${String(detail || "unknown").replace(/\s+/g, " ").slice(0, 300)}`);
}
