import { SAVE_CONFLICT } from "@/lib/sequences/model";

export const STEP_SAVE_FAILED = "We couldn't save these changes. Please try again or ask Scout.";
export const CONTACTS_AFTER_FIT = "Finding contacts has to come after the fit check. Move it below the fit check and save again.";

export class StepSaveError extends Error {
  opIndex: number | null;
  reload: boolean;

  constructor(message: string, opIndex: number | null, reload = false) {
    super(message);
    this.name = "StepSaveError";
    this.opIndex = opIndex;
    this.reload = reload;
  }
}

type EngineError = {
  sqlstate: string;
  message: string;
  hint: string;
  opIndex: number | null;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function opIndexOf(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function oneError(value: unknown): EngineError | null {
  const row = record(value);
  if (!row) return null;
  const message = text(row.message);
  const hint = text(row.hint) || text(row.detail) || text(row.details);
  const sqlstate = text(row.sqlstate) || text(row.code);
  const opIndex = opIndexOf(row.op_index);
  if (!message && !hint && !sqlstate && opIndex === null) return null;
  return { sqlstate, message, hint, opIndex };
}

/** A save or dry run that came back as data instead of raising. Null when the save was accepted. */
export function refusedSaveErrors(data: unknown): EngineError[] | null {
  const row = record(data);
  if (!row || row.ok !== false) return null;
  const listed = Array.isArray(row.errors) ? row.errors.flatMap((item) => {
    const error = oneError(item);
    return error ? [error] : [];
  }) : [];
  if (listed.length) return listed;
  const single = oneError(row.error);
  return single ? [single] : [{ sqlstate: "", message: "", hint: "", opIndex: null }];
}

function contactOrder(value: string): boolean {
  return /paid contact details|before the qualify step|move find_contacts after qualify|contact_before_fit/i.test(value);
}

function leaksInternals(value: string): boolean {
  return /[a-z]+_[a-z0-9_]+/i.test(value)
    || /\b(sqlstate|select|insert|update|delete|plpgsql|pgrst)\b/i.test(value)
    || /\b(fullenrich|apollo|hunter|lusha)\b/i.test(value)
    || /\bPT\d{3}\b/.test(value)
    || /\b(42501|22023|55000|P0002)\b/.test(value);
}

/** Plain British for a client. Known engine sentences are rewritten. Anything with codes or SQL is not shown. */
export function clientStepSaveText(raw: string): string {
  const value = raw.trim();
  if (!value) return STEP_SAVE_FAILED;
  if (value === SAVE_CONFLICT) return SAVE_CONFLICT;
  if (contactOrder(value)) return CONTACTS_AFTER_FIT;
  if (leaksInternals(value)) return STEP_SAVE_FAILED;
  return value;
}

function stepLabel(steps: Array<{ client_label?: string | null }> | undefined, opIndex: number | null): string | null {
  if (opIndex === null || !steps || opIndex >= steps.length) return null;
  const label = steps[opIndex]?.client_label?.trim() || "";
  if (!label || leaksInternals(label)) return null;
  return label;
}

function withStep(text: string, label: string | null): string {
  if (!label) return text;
  return `On "${label}": ${text}`;
}

function chosen(errors: EngineError[]): EngineError {
  return errors.find((error) => contactOrder(`${error.message} ${error.hint}`)) ?? errors[0];
}

export function presentStepSaveFailure(input: {
  data?: unknown;
  thrown?: unknown;
  steps?: Array<{ client_label?: string | null }>;
}): { text: string; reload: boolean } | null {
  const refused = refusedSaveErrors(input.data);
  if (input.thrown instanceof StepSaveError) {
    const label = stepLabel(input.steps, input.thrown.opIndex);
    return { text: withStep(input.thrown.message, label), reload: input.thrown.reload };
  }
  if (refused) {
    const error = chosen(refused);
    const raw = `${error.message} ${error.hint}`.trim();
    const reload = error.sqlstate === "PT409" || error.sqlstate === "409" || /\bPT409\b/.test(raw);
    const text = reload ? SAVE_CONFLICT : clientStepSaveText(raw);
    return { text: withStep(text, stepLabel(input.steps, error.opIndex)), reload };
  }
  if (!input.thrown) return null;
  const message = input.thrown instanceof Error ? input.thrown.message : "";
  const reload = message === SAVE_CONFLICT;
  return { text: clientStepSaveText(message), reload };
}

export function stepSaveErrorFromResult(data: unknown): StepSaveError | null {
  const refused = refusedSaveErrors(data);
  if (!refused) return null;
  const error = chosen(refused);
  const raw = `${error.message} ${error.hint}`.trim();
  const reload = error.sqlstate === "PT409" || error.sqlstate === "409" || /\bPT409\b/.test(raw);
  const text = reload ? SAVE_CONFLICT : clientStepSaveText(raw);
  return new StepSaveError(text, error.opIndex, reload);
}
