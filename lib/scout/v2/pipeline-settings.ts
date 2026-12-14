/**
 * Per-pipeline choices Scout writes. The names are the ones Senior Developer
 * confirmed. Nothing here filters companies by default (migration 0189): a
 * missing refuse_insolvent or company_filter stays missing. The portal fills
 * only match_strictness and daily_intake_limit when Scout omits them.
 *
 * Scout may send events_only, signals_only or open. strict is staff-only.
 */

import { companyFilterClientLines } from "@/lib/scout/v2/company-filter";
import { SCOUT_INTAKE_MAX, intakeDraftLine, wholeIntake } from "@/lib/sequences/intake";

export const REFUSE_INSOLVENT_FIELD = "refuse_insolvent";
export const MATCH_STRICTNESS_FIELD = "match_strictness";

export const SCOUT_MATCH_STRICTNESS = ["events_only", "signals_only", "open"] as const;
export type ScoutMatchStrictness = (typeof SCOUT_MATCH_STRICTNESS)[number];
export type MatchStrictness = ScoutMatchStrictness | "strict";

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
  lines.push(...companyFilterClientLines(pipeline.company_filter));
  const match = pipeline.match_strictness;
  if (match === "events_only" || match === "signals_only" || match === "open" || match === "strict") {
    lines.push(MATCH_CLIENT_LINE[match]);
  }
  const limit = wholeIntake(pipeline.daily_intake_limit, SCOUT_INTAKE_MAX);
  if (limit !== null) lines.push(intakeDraftLine(limit));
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
 * The only place the 0136 step state is named.
 * Each step is { step_key, state, reason }. state is runs_now, pending_connect or needs_build.
 */
export const RUNNABILITY_STATUSES = ["runs_now", "pending_connect", "needs_build"] as const;
export type RunnabilityStatus = (typeof RUNNABILITY_STATUSES)[number];
export type StepRunnabilityInfo = {
  step_key: string;
  status: RunnabilityStatus;
  reason: string;
  client_label: string;
  /** Our team carries this step out. The chip says so, and the engine sentence stays off the screen. */
  team?: boolean;
};

export const RUNNABILITY_CHIP: Record<RunnabilityStatus, string> = {
  runs_now: "Runs now",
  pending_connect: "Waiting to connect",
  needs_build: "Needs building",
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

/** A plain reason. Connector codes and engine field names are left off the screen. */
export function staffPlainReason(reason: string): string | null {
  const text = reason.trim();
  if (!text) return null;
  if (/\b[a-z]+_[a-z0-9_]+\b/.test(text)) return null;
  if (/\b(directory|provider|source_key):/i.test(text)) return null;
  if (/\b[a-z]{4,} is not connected\b/i.test(text)) return null;
  if (/no engine step|engine step runs|carries it out/i.test(text)) return null;
  return text;
}

const PLAIN_STEP_GAP: Record<Exclude<RunnabilityStatus, "runs_now">, string> = {
  pending_connect: "This step is waiting to connect.",
  needs_build: "We need to build this source before it runs.",
};

/** Prefer a plain runnability reason when the build-plan line is empty or full of engine keys. */
export function withPlainStepReasons(plan: StepRunnabilityInfo[], engine: unknown): StepRunnabilityInfo[] {
  const extra = mapRunnability(engine);
  return plan.map((step) => {
    if (staffPlainReason(step.reason)) return step;
    const match = extra.find((item) => item.step_key === step.step_key);
    if (match && staffPlainReason(match.reason)) return { ...step, reason: match.reason };
    return { ...step, reason: "" };
  });
}

/** The build list shows steps that are not running yet, with a plain reason when the engine sent none. */
export function stepsStillToConnect(steps: StepRunnabilityInfo[]): StepRunnabilityInfo[] {
  return steps.filter((step) => step.status !== "runs_now").map((step) => ({
    ...step,
    reason: step.reason.trim() || (step.status === "pending_connect" ? PLAIN_STEP_GAP.pending_connect : PLAIN_STEP_GAP.needs_build),
  }));
}

/**
 * The only mapper from a runnability or build-plan payload.
 * It reads `state` and `reason` on each step. Other fields are ignored.
 */
export function mapRunnability(engine: unknown): StepRunnabilityInfo[] {
  const row = record(engine);
  const ranked = new Map<string, StepRunnabilityInfo>();
  const rank: Record<RunnabilityStatus, number> = { runs_now: 0, pending_connect: 1, needs_build: 2 };
  const put = (key: string, status: RunnabilityStatus, reason: string, label: string, team: boolean) => {
    const current = ranked.get(key);
    if (current && rank[status] < rank[current.status]) return;
    ranked.set(key, {
      step_key: key,
      status,
      reason: team ? "" : (reason || current?.reason || ""),
      client_label: label || current?.client_label || "",
      ...(team || current?.team ? { team: true } : {}),
    });
  };
  const statusOf = (step: Record<string, unknown>): RunnabilityStatus | null => {
    const handledBy = typeof step.handled_by === "string" ? step.handled_by.trim() : "";
    if (handledBy === "your_team") return "runs_now";
    if (handledBy === "nobody") return "needs_build";
    const raw = typeof step.state === "string" ? step.state.trim() : typeof step.status === "string" ? step.status.trim() : "";
    if (isRunnabilityStatus(raw)) return raw;
    if (step.runs_now === true) return "runs_now";
    if (step.pending_connect === true) return "pending_connect";
    if (Array.isArray(step.needs_build) && step.needs_build.length > 0) return "needs_build";
    return null;
  };
  const takeSteps = (value: unknown) => {
    if (!Array.isArray(value)) return;
    for (const item of value) {
      const step = record(item);
      if (!step) continue;
      const key = typeof step.step_key === "string" ? step.step_key.trim() : typeof step.key === "string" ? step.key.trim() : "";
      const status = statusOf(step);
      if (!key || !status) continue;
      const team = step.handled_by === "your_team";
      const given = team ? "" : (typeof step.reason === "string" ? step.reason.trim() : "");
      const label = typeof step.client_label === "string" ? step.client_label.trim() : "";
      put(key, status, given, label, team);
    }
  };
  takeSteps(engine);
  if (row) {
    takeSteps(row.runnability);
    takeSteps(row.steps);
    const nested = record(row.runnability);
    if (nested) takeSteps(nested.steps);
    const plan = record(row.build_plan);
    if (plan) takeSteps(plan.steps);
  }
  return [...ranked.values()];
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
