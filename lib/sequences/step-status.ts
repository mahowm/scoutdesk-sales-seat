import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Names for sales.pipeline_step_status (migration 0153). This is the only
 * place they are written.
 *
 * The call is pipeline_step_status(p_sequence_id, p_act_as_session default null).
 * It returns { pipeline, steps, checked_at }. A staff key may arrive for staff
 * who are not acting as a client. pipeline.match_strictness may arrive too.
 * The adapter drops both, and never returns the internal words.
 */
export const PIPELINE_STEP_STATUS_FIELDS = {
  rpc: "pipeline_step_status",
  sequenceId: "p_sequence_id",
  actAsSession: "p_act_as_session",
  pipeline: "pipeline",
  steps: "steps",
  checkedAt: "checked_at",
  staff: "staff",
  colour: "colour",
  headline: "headline",
  summary: "summary",
  green: "green",
  amber: "amber",
  red: "red",
  grey: "grey",
  intakeToday: "intake_today",
  dailyLimit: "daily_intake_limit",
  enrolment: "enrolment",
  enrolmentOn: "on",
  enrolmentText: "text",
  order: "order",
  stepKey: "step_key",
  label: "label",
  description: "description",
  required: "required",
  statusCode: "status_code",
  statusText: "status_text",
  counts: "counts",
  entered: "entered",
  passed: "passed",
  atStep: "at_step",
  held: "held",
  rejected: "rejected",
  review: "review",
  errored: "errored",
  passed7d: "passed_7d",
  countsScope: "counts_scope",
  /** Other steps that show the same stage numbers. The ids are not rendered, and the counts are never added together. */
  sharesCountsWith: "shares_counts_with",
  lastActivityAt: "last_activity_at",
  matchStrictness: "match_strictness",
} as const;

/**
 * Keys and words that must never reach the client panel.
 * match_strictness is an internal setting. Its values are not client copy.
 */
export const STEP_STATUS_STRIP = [
  PIPELINE_STEP_STATUS_FIELDS.staff,
  PIPELINE_STEP_STATUS_FIELDS.matchStrictness,
  "strict",
  "signals_only",
  "events_only",
] as const;

const STRIPPED_WORDS = new RegExp(
  `\\b(?:${STEP_STATUS_STRIP.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`,
  "gi",
);

/** One read when the panel opens, then at most this often. */
export const STEP_STATUS_REFRESH_MS = 60_000;

export const STEP_STATUS_COLOURS = ["green", "amber", "red", "grey"] as const;
export type StepStatusColour = (typeof STEP_STATUS_COLOURS)[number];

/** Text beside every light, so colour is never the only signal. Amber is not a fault. */
export const STEP_STATUS_COPY: Record<StepStatusColour, { label: string; tally: string }> = {
  green: { label: "Running", tally: "running" },
  amber: { label: "In progress", tally: "in progress" },
  red: { label: "Needs attention", tally: "need attention" },
  grey: { label: "Not tracked", tally: "not tracked" },
};

export type StepCounts = {
  entered: number | null;
  passed: number | null;
  atStep: number | null;
  held: number | null;
  rejected: number | null;
  review: number | null;
  errored: number | null;
  passed7d: number | null;
};

/** Client view of one step. status_code is not kept. staff is never copied. */
export type PipelineStepView = {
  order: number;
  label: string;
  description: string;
  required: boolean;
  colour: StepStatusColour;
  statusText: string;
  counts: StepCounts | null;
};

export type PipelineStatusView = {
  colour: StepStatusColour;
  headline: string;
  summary: Record<StepStatusColour, number>;
  intakeToday: number | null;
  dailyLimit: number | null;
  enrolmentText: string;
  checkedAt: string | null;
  steps: PipelineStepView[];
};

export type StepStatusLoad =
  | { state: "ready"; view: PipelineStatusView }
  | { state: "hidden" }
  | { state: "signed_out" }
  | { state: "unavailable" };

const numberFormat = new Intl.NumberFormat("en-GB");
const logged = new Set<string>();

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function unwrap(data: unknown): Record<string, unknown> | null {
  if (Array.isArray(data)) return record(data[0]);
  return record(data);
}

function text(value: unknown): string {
  if (typeof value !== "string") return "";
  STRIPPED_WORDS.lastIndex = 0;
  return value
    .replace(STRIPPED_WORDS, "")
    .replace(/\bsequences\b/gi, "lead pipelines")
    .replace(/\bsequence\b/gi, "lead pipeline")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.])/g, "$1")
    .trim();
}

function countValue(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number"
    ? value
    : typeof value === "string" && /^\d+$/.test(value.trim())
      ? Number(value.trim())
      : Number.NaN;
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.trunc(number);
}

function readColour(value: unknown): StepStatusColour {
  const name = text(value).toLowerCase();
  if (name === "green" || name === "amber" || name === "red" || name === "grey") return name;
  return "grey";
}

function readCounts(value: unknown): StepCounts | null {
  const row = record(value);
  if (!row) return null;
  const fields = PIPELINE_STEP_STATUS_FIELDS;
  return {
    entered: countValue(row[fields.entered]),
    passed: countValue(row[fields.passed]),
    atStep: countValue(row[fields.atStep]),
    held: countValue(row[fields.held]),
    rejected: countValue(row[fields.rejected]),
    review: countValue(row[fields.review]),
    errored: countValue(row[fields.errored]),
    passed7d: countValue(row[fields.passed7d]),
  };
}

function readStep(value: unknown): PipelineStepView | null {
  const row = record(value);
  if (!row) return null;
  const fields = PIPELINE_STEP_STATUS_FIELDS;
  const order = countValue(row[fields.order]);
  return {
    order: order ?? 0,
    label: text(row[fields.label]) || "Step",
    description: text(row[fields.description]),
    required: row[fields.required] === true,
    colour: readColour(row[fields.colour]),
    statusText: text(row[fields.statusText]),
    counts: readCounts(row[fields.counts]),
  };
}

function readSummary(value: unknown): Record<StepStatusColour, number> {
  const row = record(value);
  const fields = PIPELINE_STEP_STATUS_FIELDS;
  return {
    green: countValue(row?.[fields.green]) ?? 0,
    amber: countValue(row?.[fields.amber]) ?? 0,
    red: countValue(row?.[fields.red]) ?? 0,
    grey: countValue(row?.[fields.grey]) ?? 0,
  };
}

export function parsePipelineStepStatus(data: unknown): PipelineStatusView | null {
  const row = unwrap(data);
  if (!row) return null;
  const fields = PIPELINE_STEP_STATUS_FIELDS;
  const pipeline = record(row[fields.pipeline]) ?? row;
  const listed = row[fields.steps] ?? pipeline[fields.steps];
  if (!Array.isArray(listed) && !record(row[fields.pipeline])) return null;
  const steps = (Array.isArray(listed) ? listed : [])
    .map(readStep)
    .filter((step): step is PipelineStepView => step !== null)
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, "en-GB"));
  const enrolment = record(pipeline[fields.enrolment]);
  return {
    colour: readColour(pipeline[fields.colour]),
    headline: text(pipeline[fields.headline]),
    summary: readSummary(pipeline[fields.summary]),
    intakeToday: countValue(pipeline[fields.intakeToday]),
    dailyLimit: countValue(pipeline[fields.dailyLimit]),
    enrolmentText: text(enrolment?.[fields.enrolmentText]),
    checkedAt: text(row[fields.checkedAt]) || null,
    steps,
  };
}

export function isMissingStepStatusRpc(code?: string | null, message?: string | null): boolean {
  if (code === "PGRST202" || code === "42883") return true;
  if (code === "P0002" || code === "42501") return false;
  return /could not find the function|schema cache|does not exist/i.test(message || "");
}

export function intakeTodayLine(today: number | null, limit: number | null): string | null {
  if (today === null || limit === null) return null;
  return `${numberFormat.format(today)} of ${numberFormat.format(limit)} today`;
}

export function summaryLine(summary: Record<StepStatusColour, number>): string {
  return STEP_STATUS_COLOURS
    .map((colour) => `${numberFormat.format(summary[colour])} ${STEP_STATUS_COPY[colour].tally}`)
    .join(", ");
}

/** A dash when the step is not tracked. Zero is a real count. */
export function passedLine(passed: number | null): string {
  if (passed === null) return "—";
  return `${numberFormat.format(passed)} passed`;
}

/** Only leads actually waiting on this step. Shared stage counts are not added. */
export function waitingLine(held: number | null): string | null {
  if (held === null || held <= 0) return null;
  return `${numberFormat.format(held)} waiting`;
}

/** Description, plus rejected, review and at_step when they are above zero. */
export function stepDetail(step: PipelineStepView): string {
  const parts: string[] = [];
  if (step.description) parts.push(step.description);
  const counts = step.counts;
  if (counts) {
    if (counts.rejected !== null && counts.rejected > 0) parts.push(`${numberFormat.format(counts.rejected)} did not fit`);
    if (counts.review !== null && counts.review > 0) parts.push(`${numberFormat.format(counts.review)} with our team for review`);
    if (counts.atStep !== null && counts.atStep > 0) parts.push(`${numberFormat.format(counts.atStep)} at this step`);
  }
  const clean = parts.map((part) => part.replace(/[.\s]+$/g, "")).filter(Boolean);
  return clean.length ? `${clean.join(". ")}.` : "";
}

function logOnce(key: string, line: string) {
  if (logged.has(key)) return;
  logged.add(key);
  console.error(line);
}

export async function loadPipelineStepStatus(
  supabase: SupabaseClient,
  session: string | null,
  sequenceId: string,
): Promise<StepStatusLoad> {
  const id = sequenceId.trim();
  if (!id) return { state: "hidden" };
  const fields = PIPELINE_STEP_STATUS_FIELDS;
  try {
    const { data, error } = await supabase.schema("sales").rpc(fields.rpc, {
      [fields.sequenceId]: id,
      [fields.actAsSession]: session,
    });
    if (error) {
      if (error.code === "42501") return { state: "signed_out" };
      if (error.code === "P0002") return { state: "unavailable" };
      if (isMissingStepStatusRpc(error.code, error.message)) {
        logOnce("missing", "sales.pipeline_step_status is not available; step status stays hidden until it is.");
        return { state: "hidden" };
      }
      logOnce(error.code || "error", `sales.pipeline_step_status failed: ${(error.code || "error").slice(0, 20)}`);
      return { state: "unavailable" };
    }
    const view = parsePipelineStepStatus(data);
    if (!view) {
      logOnce("shape", "sales.pipeline_step_status returned a shape the portal could not read.");
      return { state: "hidden" };
    }
    return { state: "ready", view };
  } catch {
    logOnce("thrown", "sales.pipeline_step_status failed");
    return { state: "unavailable" };
  }
}
