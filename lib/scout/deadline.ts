/** Model and tool budget, measured from job start. Eight seconds stay for a reply. */
export const TURN_BUDGET_MS = 100_000;
/** Hard stop. After this the job is the timeout error and later writes are dropped. */
export const TURN_WATCHDOG_MS = 110_000;
