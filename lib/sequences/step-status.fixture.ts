/**
 * Example reply from sales.pipeline_step_status, for tests and screenshots.
 * Not a live response. Keys match PIPELINE_STEP_STATUS_FIELDS.
 */
export const PIPELINE_STEP_STATUS_FIXTURE = {
  colour: "amber",
  intake_today: 32,
  daily_limit: 50,
  steps: [
    {
      name: "New commercial roof project",
      colour: "green",
      status_code: "flowing",
      status_text: "Leads are moving through this step.",
      counts: { entered: 140, passed: 128, at_step: 0, held: 0 },
    },
    {
      name: "Check the company",
      colour: "amber",
      status_code: "waiting_result",
      status_text: "Waiting for roof data",
      counts: { entered: 128, passed: 96, at_step: 18, held: 4 },
    },
    {
      name: "Find the right person",
      colour: "red",
      status_code: "fault",
      status_text: "This step has stopped.",
      counts: { entered: 96, passed: 40, at_step: 6, held: 2 },
    },
    {
      name: "Draft the email",
      colour: "grey",
      status_code: "not_reached",
      status_text: "No leads have reached this step yet.",
      counts: { entered: 0, passed: 0, at_step: 0, held: 0 },
    },
  ],
} as const;
