import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Names for sales.pipeline_step_status. This is the only place they are written.
 * When the interface doc arrives, change the strings here.
 *
 * The call returns one object: an overall colour, today's intake against the
 * daily limit, and an ordered steps array. A one-element array is accepted
 * because PostgREST sometimes wraps a single row.
 */
export const PIPELINE_STEP_STATUS_FIELDS = {
  rpc: "pipeline_step_status",
  sequenceId: "p_sequence_id",
  actAsSession: "p_act_as_session",
  colour: "colour",
  intakeToday: "intake_today",
  dailyLimit: "daily_limit",
  steps: "steps",
  name: "name",
  statusCode: "status_code",
  statusText: "status_text",
  counts: "counts",
  entered: "entered",
  passed: "passed",
  atStep: "at_step",
  held: "held",
} as const;

export const STEP_STATUS_COLOURS = ["green", "amber", "red", "grey"] as const;
export type StepStatusColour = (typeof STEP_STATUS_COLOURS)[number];

/** Short label beside every light, so colour is never the only signal. */
export const STEP_STATUS_COPY: Record<StepStatusColour, { label: string; fallback: string }> = {
  green: { label: "Running", fallback: "Leads are moving through this step." },
  amber: { label: "In progress", fallback: "This step is being connected, or leads are waiting for a result." },
  red: { label: "Fault", fallback: "This step has a fault." },
  grey: { label: "Not reached", fallback: "No leads have reached this step yet." },
};

export type PipelineStepCounts = {
  entered: number;
  passed: number;
  atStep: number;
  held: number;
};

/** Client view of one step. status_code is read and then dropped. */
export type PipelineStepView = {
  name: string;
  colour: StepStatusColour;
  statusText: string;
  counts: PipelineStepCounts;
};

export type PipelineStatusView = {
  colour: StepStatusColour;
  intakeToday: number;
  dailyLimit: number | null;
  steps: PipelineStepView[];
};

export type StepStatusLoad =
  | { state: "ready"; view: PipelineStatusView }
  | { state: "hidden" }
  | { state: "unavailable" };

const NOT_A_FAULT = new Set([
  "not_built",
  "not_built_yet",
  "building",
  "connecting",
  "being_connected",
  "not_connected",
  "waiting",
  "waiting_result",
  "pending",
  "setup",
  "in_progress",
]);

const UNSAFE_TEXT = /PGRST|\bSQLSTATE\b|schema cache|does not exist|permission denied|\bcore\.|\bsales\.[a-z_]+\(|data[-_ ]provider|\bvendor\b|\bsupplier\b|relation ["']|function ["']/i;
const INTERNAL_TOKEN = /[a-z0-9]+_[a-z0-9_]+/i;

const numberFormat = new Intl.NumberFormat("en-GB");

let loggedMissing = false;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function unwrap(data: unknown): Record<string, unknown> | null {
  if (Array.isArray(data)) return record(data[0]);
  return record(data);
}

function whole(value: unknown): number | null {
  const number = typeof value === "number"
    ? value
    : typeof value === "string" && /^\d+$/.test(value.trim())
      ? Number(value.trim())
      : Number.NaN;
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.trunc(number);
}

function count(value: unknown): number {
  return whole(value) ?? 0;
}

function readColour(value: unknown): StepStatusColour {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (text === "green" || text === "amber" || text === "red" || text === "grey") return text;
  return "grey";
}

function notAFault(statusCode: string, statusText: string): boolean {
  if (NOT_A_FAULT.has(statusCode.trim().toLowerCase())) return true;
  return /not built|being built|being connected|our team is (connecting|building)|waiting for/i.test(statusText);
}

/** Red is a real fault only. Building, connecting, and waiting stay amber. */
export function shownColour(colour: StepStatusColour, statusCode: string, statusText: string): StepStatusColour {
  if (colour === "red" && notAFault(statusCode, statusText)) return "amber";
  return colour;
}

function unsafe(value: string): boolean {
  return UNSAFE_TEXT.test(value) || INTERNAL_TOKEN.test(value);
}

function oneLine(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function clientName(value: unknown): string {
  const text = oneLine(value);
  if (!text || unsafe(text)) return "Step";
  return text;
}

function clientStatus(value: unknown, colour: StepStatusColour): string {
  const text = oneLine(value);
  if (!text || unsafe(text)) return STEP_STATUS_COPY[colour].fallback;
  return text;
}

function readCounts(value: unknown): PipelineStepCounts {
  const row = record(value);
  const fields = PIPELINE_STEP_STATUS_FIELDS;
  return {
    entered: count(row?.[fields.entered]),
    passed: count(row?.[fields.passed]),
    atStep: count(row?.[fields.atStep]),
    held: count(row?.[fields.held]),
  };
}

function readStep(value: unknown): PipelineStepView | null {
  const row = record(value);
  if (!row) return null;
  const fields = PIPELINE_STEP_STATUS_FIELDS;
  const statusCode = oneLine(row[fields.statusCode]);
  const rawText = oneLine(row[fields.statusText]);
  const colour = shownColour(readColour(row[fields.colour]), statusCode, rawText);
  return {
    name: clientName(row[fields.name]),
    colour,
    statusText: clientStatus(rawText, colour),
    counts: readCounts(row[fields.counts]),
  };
}

function overallColour(given: StepStatusColour, steps: PipelineStepView[]): StepStatusColour {
  if (given !== "red" || steps.length === 0 || steps.some((step) => step.colour === "red")) return given;
  if (steps.some((step) => step.colour === "amber")) return "amber";
  if (steps.some((step) => step.colour === "green")) return "green";
  return "grey";
}

export function parsePipelineStepStatus(data: unknown): PipelineStatusView | null {
  const row = unwrap(data);
  if (!row) return null;
  const fields = PIPELINE_STEP_STATUS_FIELDS;
  const known = [fields.colour, fields.intakeToday, fields.dailyLimit, fields.steps];
  if (!known.some((key) => Object.prototype.hasOwnProperty.call(row, key))) return null;
  const listed = row[fields.steps];
  const steps = Array.isArray(listed)
    ? listed.map(readStep).filter((step): step is PipelineStepView => step !== null)
    : [];
  const colour = overallColour(readColour(row[fields.colour]), steps);
  return {
    colour,
    intakeToday: count(row[fields.intakeToday]),
    dailyLimit: whole(row[fields.dailyLimit]),
    steps,
  };
}

export function isMissingStepStatusRpc(code?: string | null, message?: string | null): boolean {
  if (code === "PGRST202" || code === "42883") return true;
  return /could not find the function|schema cache|does not exist/i.test(message || "");
}

function logMissing() {
  if (loggedMissing) return;
  loggedMissing = true;
  console.error("sales.pipeline_step_status is not available; step status stays hidden until it is.");
}

export function intakeTodayLine(today: number, limit: number | null): string | null {
  if (limit === null) return null;
  return `${numberFormat.format(today)} of ${numberFormat.format(limit)} today`;
}

export function passedLine(passed: number): string {
  return `${numberFormat.format(passed)} passed`;
}

export function atStepLine(atStep: number): string | null {
  if (atStep <= 0) return null;
  return `${numberFormat.format(atStep)} at this step`;
}

export function heldLine(held: number): string | null {
  if (held <= 0) return null;
  return `${numberFormat.format(held)} held`;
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
      if (isMissingStepStatusRpc(error.code, error.message)) {
        logMissing();
        return { state: "hidden" };
      }
      console.error(`sales.pipeline_step_status failed: ${(error.code || "error").slice(0, 20)}`);
      return { state: "unavailable" };
    }
    const row = record(data);
    if (row && row.applied === false) {
      const message = typeof row.error === "string" ? row.error : "";
      if (isMissingStepStatusRpc(null, message)) {
        logMissing();
        return { state: "hidden" };
      }
      console.error("sales.pipeline_step_status was not applied");
      return { state: "unavailable" };
    }
    const view = parsePipelineStepStatus(data);
    if (!view) {
      console.error("sales.pipeline_step_status returned a shape the portal could not read.");
      return { state: "hidden" };
    }
    return { state: "ready", view };
  } catch {
    console.error("sales.pipeline_step_status failed");
    return { state: "unavailable" };
  }
}
