/** Model and tool budget, measured from when the job record was created. */
export const TURN_BUDGET_MS = 100_000;
/** Hard stop. After this the job is the timeout error and later writes are dropped. */
export const TURN_WATCHDOG_MS = 110_000;

/** How long this job may still run. A slow function start does not extend the window. */
export function turnClock(createdAt: number, now: number): { deadlineAt: number; watchdogMs: number } {
  return {
    deadlineAt: createdAt + TURN_BUDGET_MS,
    watchdogMs: Math.max(0, createdAt + TURN_WATCHDOG_MS - now),
  };
}
