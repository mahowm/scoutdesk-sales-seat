/**
 * QUAL-0002 client view from the 6 Dec 2026 interface doc, plus the steps
 * the summary counts and the doc does not list one by one.
 * Documented rows keep their status text, codes and counts.
 * A staff key is included so the adapter can prove it is dropped.
 */

const STAFF = { marker: "STAFF_ONLY_DETAIL", match_strictness: "strict" };

function counts(partial: {
  entered?: number | null;
  passed?: number | null;
  at_step?: number | null;
  held?: number | null;
  rejected?: number | null;
  review?: number | null;
  errored?: number | null;
  passed_7d?: number | null;
} | null) {
  if (!partial) return null;
  return {
    entered: partial.entered ?? 0,
    passed: partial.passed ?? 0,
    at_step: partial.at_step ?? 0,
    held: partial.held ?? 0,
    rejected: partial.rejected ?? 0,
    review: partial.review ?? 0,
    errored: partial.errored ?? 0,
    passed_7d: partial.passed_7d ?? 0,
  };
}

function step(input: {
  order: number;
  step_key: string;
  label: string;
  description: string;
  colour: "green" | "amber" | "red" | "grey";
  status_code: string;
  status_text: string;
  counts: ReturnType<typeof counts>;
  counts_scope: "entry" | "stage" | "none";
  shares_counts_with?: string[] | null;
  required?: boolean;
  last_activity_at?: string | null;
  staff?: unknown;
}) {
  return {
    order: input.order,
    step_key: input.step_key,
    label: input.label,
    description: input.description,
    type: input.counts_scope === "none" ? "wait" : "research",
    lane: "get_to_know_them",
    required: input.required ?? true,
    colour: input.colour,
    status_code: input.status_code,
    status_text: input.status_text,
    counts: input.counts,
    counts_scope: input.counts_scope,
    shares_counts_with: input.shares_counts_with ?? null,
    tracked: input.colour !== "grey",
    last_activity_at: input.last_activity_at ?? null,
    ...(input.staff ? { staff: input.staff } : {}),
  };
}

const stage = counts({ entered: 77, passed: 2, at_step: 55, held: 55, rejected: 8, review: 12, errored: 0, passed_7d: 2 });
const company = counts({ entered: 77, passed: 77, at_step: 0, held: 0, rejected: 0, review: 0, errored: 0, passed_7d: 77 });

export const PIPELINE_STEP_STATUS_FIXTURE = {
  pipeline: {
    sequence_id: "9c1e6d0b-6a4e-4f0a-8c1e-1b2a3c4d5e6f",
    ref: "SEQ-QUAL-0002",
    name: "Commercial roofing",
    client_label: "Commercial roofing",
    status: "live",
    version: 1,
    version_status: "live",
    is_live: true,
    went_live_at: "2026-11-02T09:00:00+00:00",
    colour: "amber",
    headline: "4 steps are being built, connected or waiting. Everything else is working.",
    summary: { green: 10, amber: 4, red: 0, grey: 4 },
    intake_today: 30,
    daily_intake_limit: 50,
    intake: {
      today_count: 30,
      daily_limit: 50,
      remaining: 20,
      limit_reached: false,
      paused: false,
      uk_day: "2026-12-06",
      resets_at: "2026-12-07T00:00:00+00:00",
      source: "live",
    },
    enrolment: { on: true, text: "Leads are being added automatically." },
    leads: { total: 77, active: 69, unfit: 8, awaiting_start: 0, via_signals: 3, via_list: 74 },
    match_strictness: "signals_only",
  },
  steps: [
    step({
      order: 1,
      step_key: "site_work",
      label: "Site work",
      description: "Starts from new site work.",
      colour: "amber",
      status_code: "being_built",
      status_text: "Being built by our team.",
      counts: counts({ entered: 0, passed: 0, at_step: 0, held: 0 }),
      counts_scope: "entry",
    }),
    step({
      order: 2,
      step_key: "energy_rating",
      label: "Energy rating",
      description: "Starts from an energy rating.",
      colour: "green",
      status_code: "ok",
      status_text: "Watching for this. 3 leads so far.",
      counts: counts({ entered: 3, passed: 3, at_step: 0, held: 0, passed_7d: 3 }),
      counts_scope: "entry",
    }),
    step({
      order: 3,
      step_key: "planning",
      label: "New planning application",
      description: "Starts from a new planning application.",
      colour: "green",
      status_code: "ok",
      status_text: "Watching for this. 1 lead so far.",
      counts: counts({ entered: 1, passed: 1, at_step: 0, held: 0, passed_7d: 1 }),
      counts_scope: "entry",
    }),
    step({
      order: 4,
      step_key: "hiring",
      label: "Hiring",
      description: "Starts when a firm is hiring.",
      colour: "green",
      status_code: "ready_no_leads",
      status_text: "Ready. No leads have reached this step yet.",
      counts: counts({ entered: 0, passed: 0, at_step: 0, held: 0 }),
      counts_scope: "entry",
    }),
    step({
      order: 5,
      step_key: "new_premises",
      label: "New premises",
      description: "Starts from a move to new premises.",
      colour: "green",
      status_code: "ok",
      status_text: "Watching for this. 2 leads so far.",
      counts: counts({ entered: 2, passed: 2, at_step: 0, held: 0, passed_7d: 2 }),
      counts_scope: "entry",
    }),
    step({
      order: 6,
      step_key: "company_check",
      label: "Check the company",
      description: "Checks the company is a real, fitting business.",
      colour: "green",
      status_code: "ok",
      status_text: "Working. 77 leads have passed, 0 here now.",
      counts: company,
      counts_scope: "stage",
      shares_counts_with: ["fit_check"],
    }),
    step({
      order: 7,
      step_key: "fit_check",
      label: "Check they fit",
      description: "Checks the company fits who you sell to.",
      colour: "green",
      status_code: "ok",
      status_text: "Working. 77 leads have passed, 0 here now.",
      counts: company,
      counts_scope: "stage",
      shares_counts_with: ["company_check"],
    }),
    step({
      order: 8,
      step_key: "roof_check",
      label: "Check the roof",
      description: "Looks at the roof.",
      colour: "amber",
      status_code: "waiting_on_other_step",
      status_text: "55 leads at this stage are waiting at \"Check the site and power use\" first.",
      counts: counts({ entered: 77, passed: 2, at_step: 55, held: 0, rejected: 8, review: 12, errored: 0, passed_7d: 2 }),
      counts_scope: "stage",
      shares_counts_with: ["site_check"],
    }),
    step({
      order: 9,
      step_key: "site_check",
      label: "Check the site and power use",
      description: "Looks into the company in more depth.",
      colour: "amber",
      status_code: "being_built",
      status_text: "Being built by our team. 55 leads are waiting here and will carry on by itself once it is ready.",
      counts: stage,
      counts_scope: "stage",
      shares_counts_with: ["roof_check"],
      last_activity_at: "2026-12-06T09:40:14.767987+00:00",
      staff: { marker: "STAFF_ONLY_DETAIL", match_strictness: "events_only" },
    }),
    step({
      order: 10,
      step_key: "find_contacts",
      label: "Find the right person",
      description: "Finds someone to contact.",
      colour: "amber",
      status_code: "being_connected",
      status_text: "Being connected by our team.",
      counts: counts({ entered: 5, passed: 5, at_step: 0, held: 0, passed_7d: 5 }),
      counts_scope: "stage",
    }),
    step({
      order: 11,
      step_key: "first_email",
      label: "First email",
      description: "Drafts the first email.",
      colour: "green",
      status_code: "ok",
      status_text: "Working. 5 leads have passed, 0 here now.",
      counts: counts({ entered: 5, passed: 5, at_step: 0, held: 0, passed_7d: 5 }),
      counts_scope: "stage",
    }),
    step({
      order: 12,
      step_key: "wait_1",
      label: "Wait",
      description: "Your team decides how long to wait.",
      colour: "grey",
      status_code: "team_step",
      status_text: "Your team handles this step, so we do not track it here.",
      counts: null,
      counts_scope: "none",
    }),
    step({
      order: 13,
      step_key: "linkedin_note",
      label: "LinkedIn message",
      description: "Drafts a LinkedIn message.",
      colour: "green",
      status_code: "ok",
      status_text: "Working. 5 leads have passed, 0 here now.",
      counts: counts({ entered: 5, passed: 5, at_step: 0, held: 0, passed_7d: 5 }),
      counts_scope: "stage",
    }),
    step({
      order: 14,
      step_key: "follow_up",
      label: "Follow-up email",
      description: "Drafts a follow-up email.",
      colour: "green",
      status_code: "ok",
      status_text: "Working. 1 lead has passed, 0 here now.",
      counts: counts({ entered: 1, passed: 1, at_step: 0, held: 0, passed_7d: 1 }),
      counts_scope: "stage",
    }),
    step({
      order: 15,
      step_key: "wait_2",
      label: "Wait for a reply",
      description: "Your team waits for a reply.",
      colour: "grey",
      status_code: "team_step",
      status_text: "Your team handles this step, so we do not track it here.",
      counts: null,
      counts_scope: "none",
    }),
    step({
      order: 16,
      step_key: "assign_owner",
      label: "Assign an owner",
      description: "Your team chooses who owns the lead.",
      colour: "grey",
      status_code: "team_step",
      status_text: "Your team handles this step, so we do not track it here.",
      counts: null,
      counts_scope: "none",
    }),
    step({
      order: 17,
      step_key: "stop_rule",
      label: "Stop rules",
      description: "Your team decides when to stop.",
      colour: "grey",
      status_code: "team_step",
      status_text: "Your team handles this step, so we do not track it here.",
      counts: null,
      counts_scope: "none",
    }),
    step({
      order: 18,
      step_key: "second_conversation",
      label: "Second conversation",
      description: "Drafts the next conversation.",
      colour: "green",
      status_code: "ready_no_leads",
      status_text: "Ready. No leads have reached this step yet.",
      counts: counts({ entered: 0, passed: 0, at_step: 0, held: 0 }),
      counts_scope: "stage",
    }),
  ],
  checked_at: "2026-12-06T10:03:00.000Z",
  staff: STAFF,
};
