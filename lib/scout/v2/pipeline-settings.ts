/**
 * Per-pipeline choices Scout writes. The names are the ones Senior Developer
 * confirmed. A missing value means today's engine behaviour; the portal still
 * fills the defaults below when Scout omits them.
 *
 * Scout may send events_only, signals_only or open. strict is staff-only.
 */

export const REFUSE_INSOLVENT_FIELD = "refuse_insolvent";
export const MATCH_STRICTNESS_FIELD = "match_strictness";

export const SCOUT_MATCH_STRICTNESS = ["events_only", "signals_only", "open"] as const;
export type ScoutMatchStrictness = (typeof SCOUT_MATCH_STRICTNESS)[number];
export type MatchStrictness = ScoutMatchStrictness | "strict";

export const DEFAULT_REFUSE_INSOLVENT = true;
export const DEFAULT_MATCH_STRICTNESS: ScoutMatchStrictness = "signals_only";

/** Chip text from Move 4b, in the same order as the prompt. */
export const MATCH_CHIPS = {
  "Only when something has happened": "events_only",
  "Fitting firms too, that's fine": "signals_only",
  "You decide": "signals_only",
  "As many fitting firms as possible": "open",
} as const;

export const REFUSE_CLIENT_LINE = "We leave out companies in insolvency";
export const INCLUDE_CLIENT_LINE = "We include companies in an insolvency process";

/** Plain sentences for the draft panel. strict never uses that word. */
export const MATCH_CLIENT_LINE: Record<MatchStrictness, string> = {
  events_only: "We only start when something has just happened",
  signals_only: "We start from firms that fit you while we set up the rest",
  open: "We start from as many fitting firms as we can",
  strict: "We wait until every part of this lead pipeline is ready",
};

export const INSOLVENCY_STEP_KEY = "x_insolvency";
export const INSOLVENCY_CLIENT_LABEL = "Leave out companies in insolvency";

/** Written onto x_insolvency only when sales.seq_vocabulary().insolvency_sources_active is true. */
export const INSOLVENCY_DIRECTORY_CODES = ["the_gazette", "companies_house_streaming_api"] as const;

export const INSOLVENCY_INACTIVE_LINE = "Insolvency sources are not yet active. They are not connected.";

export const DISSOLVED_ALWAYS_LEFT_OUT = "Dissolved and struck-off companies are always left out.";

/** Scout must not write these. Staff own ranking and discovery limits. */
export const STAFF_LIST_SPEC_KEYS = [
  "tier_rules",
  "default_tier",
  "land_tiers",
  "tiers",
  "exclude_tiers",
  "tier_reasons",
  "exclude_categories",
  "plc_review",
  "skip_held",
  "max_candidates",
  "max_land",
  "page_size",
] as const;

/**
 * The sales wrappers from migration 0125 are on. Set this to false to skip
 * the calls and use the TypeScript fallbacks. A failed call still falls back.
 * These are sales.* names. The portal never calls core.*.
 */
export const SALES_PIPELINE_RPC_ENABLED = true;

export const SALES_PIPELINE_RPC = {
  seqVocabulary: "seq_vocabulary",
  versionSourceCoverage: "version_source_coverage",
  listSpecValidate: "list_spec_validate",
  seqStepRunnability: "seq_step_runnability",
} as const;

const STRICT_MESSAGE = "strict is not available. Use events_only, signals_only or open.";

export function strictFromScoutMessage(): string {
  return STRICT_MESSAGE;
}

export function draftChoiceLines(settings: unknown): string[] {
  const row = record(settings);
  const pipeline = record(row?.pipeline_settings);
  if (!pipeline) return [];
  const lines: string[] = [];
  if (pipeline.refuse_insolvent === false) lines.push(INCLUDE_CLIENT_LINE);
  else if (pipeline.refuse_insolvent === true) lines.push(REFUSE_CLIENT_LINE);
  const match = pipeline.match_strictness;
  if (match === "events_only" || match === "signals_only" || match === "open" || match === "strict") {
    lines.push(MATCH_CLIENT_LINE[match]);
  }
  return lines;
}

/** Ask only for what the profile screen does not already hold. */
export function profileQuestions(
  profile: { area?: string | null; linkedin?: string | null },
  steps: Array<{ type?: unknown }>,
): { area: boolean; linkedin: boolean } {
  const area = (profile.area || "").trim();
  const linkedin = (profile.linkedin || "").trim();
  const drafted = steps.some((step) => String(step.type || "").trim().toLowerCase() === "linkedin_draft");
  return { area: area.length === 0, linkedin: linkedin.length === 0 && drafted };
}

/**
 * Exact stored settings from sales.scout_get_context pipeline_settings.explicit.
 * Every key here is kept when Scout writes the next draft. Tier keys are dropped.
 */
export function readExplicitPipelineSettings(context: unknown): Record<string, unknown> | null {
  const explicit = record(record(record(context)?.pipeline_settings)?.explicit);
  if (!explicit) return null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(explicit)) {
    if ((STAFF_LIST_SPEC_KEYS as readonly string[]).includes(key)) continue;
    out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * TODO: SD's final 0136 field names are not in yet.
 * This is the only place the runnability shape is named.
 * runnability[] = { step_key, status }.
 */
export const RUNNABILITY_STATUSES = ["runs_now", "waiting_to_connect", "needs_building"] as const;
export type RunnabilityStatus = (typeof RUNNABILITY_STATUSES)[number];
export type StepRunnabilityInfo = { step_key: string; status: RunnabilityStatus };

export const RUNNABILITY_CHIP: Record<RunnabilityStatus, string> = {
  runs_now: "Runs now",
  waiting_to_connect: "Waiting to connect",
  needs_building: "Needs building",
};

/** One client line for a step that is not running yet. No source name and no other date. */
export const CLIENT_NOT_RUNNING_LINE = "Switches on once we've connected the source, usually within the 48-hour setup";

export function runnabilityChip(status: RunnabilityStatus): string {
  return RUNNABILITY_CHIP[status];
}

export function clientRunnabilityLine(status: RunnabilityStatus): string | null {
  return status === "runs_now" ? null : CLIENT_NOT_RUNNING_LINE;
}

/** True when a tool result's runnability list has a step that is not running yet. */
export function runnabilityNeedsWords(value: unknown): boolean {
  const row = record(value);
  const listed = mapRunnability(row?.runnability ?? value);
  return listed.some((item) => clientRunnabilityLine(item.status) !== null);
}

function isRunnabilityStatus(value: string): value is RunnabilityStatus {
  return (RUNNABILITY_STATUSES as readonly string[]).includes(value);
}

/**
 * The only mapper from an engine payload into the placeholder list.
 * It reads the 0136 fields already published. Unrecognised fields are ignored.
 */
export function mapRunnability(engine: unknown): StepRunnabilityInfo[] {
  const row = record(engine);
  const ranked = new Map<string, RunnabilityStatus>();
  const rank: Record<RunnabilityStatus, number> = { runs_now: 0, waiting_to_connect: 1, needs_building: 2 };
  const put = (key: string, status: RunnabilityStatus) => {
    const current = ranked.get(key);
    if (!current || rank[status] >= rank[current]) ranked.set(key, status);
  };
  const takePlaceholder = (value: unknown) => {
    if (!Array.isArray(value)) return;
    for (const item of value) {
      const step = record(item);
      const key = typeof step?.step_key === "string" ? step.step_key.trim() : "";
      const status = typeof step?.status === "string" ? step.status.trim() : "";
      if (key && isRunnabilityStatus(status)) put(key, status);
    }
  };
  takePlaceholder(engine);
  if (row) takePlaceholder(row.runnability);
  if (row && Array.isArray(row.steps)) {
    for (const item of row.steps) {
      const step = record(item);
      const key = typeof step?.step_key === "string" ? step.step_key.trim() : "";
      if (!key) continue;
      if (step?.runnable_now === true) put(key, "runs_now");
      else if (step?.runnable_pending === true) put(key, "waiting_to_connect");
      else if (step?.runnable === false) put(key, "needs_building");
    }
  }
  if (row && Array.isArray(row.blocking_steps)) {
    for (const item of row.blocking_steps) {
      const step = record(item);
      const key = typeof step?.step_key === "string" ? step.step_key.trim() : "";
      if (key) put(key, "needs_building");
    }
  }
  return [...ranked.entries()].map(([step_key, status]) => ({ step_key, status }));
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
