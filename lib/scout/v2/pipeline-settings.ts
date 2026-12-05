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

/** Always attached to the insolvency step. Dissolved and struck-off companies are always refused. */
export const INSOLVENCY_DIRECTORY_CODES = ["the_gazette", "companies_house_streaming_api"] as const;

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
 * Sales wrappers Senior Developer is adding on staging.
 * Set this to false to skip the calls and use the TypeScript fallbacks.
 * A missing function also falls back, even while this stays true.
 * These are sales.* names. The portal never calls core.*.
 */
export const SALES_PIPELINE_RPC_ENABLED = true;

export const SALES_PIPELINE_RPC = {
  seqVocabulary: "seq_vocabulary",
  versionSourceCoverage: "version_source_coverage",
  listSpecValidate: "list_spec_validate",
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

/** Staff strict, if a known settings path already holds it. Scout must not overwrite that. */
export function readStoredMatchStrictness(value: unknown): "strict" | null {
  const row = record(value);
  const candidates = [
    row?.pipeline_settings,
    record(row?.settings)?.pipeline_settings,
    record(record(row?.sequence)?.settings)?.pipeline_settings,
    record(record(row?.current)?.settings)?.pipeline_settings,
    record(record(row?.draft)?.settings)?.pipeline_settings,
  ];
  const sequences = Array.isArray(row?.sequences) ? row.sequences : [];
  for (const item of sequences) {
    candidates.push(record(record(item)?.settings)?.pipeline_settings);
  }
  for (const candidate of candidates) {
    if (record(candidate)?.match_strictness === "strict") return "strict";
  }
  return null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
