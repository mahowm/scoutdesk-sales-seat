import { SALES_PIPELINE_RPC, SALES_PIPELINE_RPC_ENABLED } from "@/lib/scout/v2/pipeline-settings";
import type { RpcClient } from "@/lib/scout/v2/vocabulary";
import { isMissingSequenceRpc } from "@/lib/sequences/model";

/** A required step the engine will not submit. Same shape as migration 0136. */
export type BlockingStep = {
  step_key: string;
  step_type: string;
  reason: string;
};

export type StepRunnabilityPreview = {
  available: boolean;
  /** Warning messages and blocking-step lines, in engine order. */
  issues: string[];
  /** The RPC payload, when 0136 answered. */
  result: Record<string, unknown> | null;
};

const FIX_HINT = "Connect one of the step's sources, mark the step optional (internal.optional = true), or remove it.";

/** Shown in the client chat when submit is refused. No step keys and no engine text. */
export const CLIENT_RUNNABILITY_LINE = "I need to sort out a couple of steps before this can go to our team.";

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** `details` is a JSON string from PostgREST, or the array itself. */
export function blockingStepsFrom(value: unknown): BlockingStep[] {
  let parsed = value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const steps: BlockingStep[] = [];
  for (const item of parsed) {
    const row = record(item);
    if (!row) continue;
    const step_key = text(row.step_key);
    const step_type = text(row.step_type);
    const reason = text(row.reason);
    if (!step_key && !step_type && !reason) continue;
    steps.push({ step_key, step_type, reason });
  }
  return steps;
}

function pushUnique(target: string[], line: string) {
  if (line && !target.includes(line)) target.push(line);
}

/** Issues for Scout from a seq_step_runnability payload. Messages are copied as returned. */
export function issuesFromRunnability(data: unknown): string[] {
  const row = record(data);
  if (!row) return [];
  const issues: string[] = [];
  const warnings = Array.isArray(row.warnings) ? row.warnings : [];
  for (const item of warnings) {
    if (typeof item === "string") {
      pushUnique(issues, item);
      continue;
    }
    pushUnique(issues, text(record(item)?.message));
  }
  const blocking = blockingStepsFrom(row.blocking_steps);
  for (const step of blocking) {
    if (step.step_key && issues.some((line) => line.includes(step.step_key))) continue;
    const line = step.reason ? `${step.step_key || step.step_type}: ${step.reason}` : (step.step_key || step.step_type);
    pushUnique(issues, line);
  }
  if (blocking.length) pushUnique(issues, FIX_HINT);
  return issues;
}

export function submitErrorFields(error: unknown): { code: string; message: string; details: unknown } {
  const row = record(error);
  return {
    code: text(row?.code),
    message: text(row?.message),
    details: row?.details ?? row?.detail,
  };
}

export type StaffRunnabilityStep = { key: string; label: string; reason: string };

export type StaffRunnabilityView = {
  steps: StaffRunnabilityStep[];
  warnings: string[];
  technical: string;
};

/** Staff review rows. Blocking steps are separate from the other warnings. */
export function staffRunnabilityView(data: unknown): StaffRunnabilityView | null {
  const row = record(data);
  if (!row) return null;
  const labels = new Map<string, string>();
  if (Array.isArray(row.steps)) {
    for (const item of row.steps) {
      const step = record(item);
      const key = text(step?.step_key);
      const label = text(step?.client_label);
      if (key && label) labels.set(key, label);
    }
  }
  const steps = blockingStepsFrom(row.blocking_steps).map((step) => ({
    key: step.step_key,
    label: labels.get(step.step_key) || step.step_key || step.step_type,
    reason: step.reason,
  }));
  const warnings: string[] = [];
  if (Array.isArray(row.warnings)) {
    for (const item of row.warnings) {
      const warning = record(item);
      if (!warning || warning.code === "required_step_not_runnable") continue;
      const message = text(warning.message);
      if (message && !warnings.includes(message)) warnings.push(message);
    }
  }
  if (steps.length === 0 && warnings.length === 0) return null;
  return {
    steps,
    warnings,
    technical: staffRunnabilityText(data) || warnings.join(" "),
  };
}

/** The engine message plus each step, for the collapsed staff detail. */
export function staffRunnabilityText(data: unknown): string | null {
  const row = record(data);
  if (!row) return null;
  const steps = blockingStepsFrom(row.blocking_steps);
  if (steps.length === 0) return null;
  const keys = steps.map((step) => step.step_key).filter(Boolean);
  const head = `seq_step_not_runnable: required step(s) ${keys.join(", ")} cannot run in the engine, so this version cannot be submitted`;
  const reasons = steps.map((step) => {
    const name = step.step_key || step.step_type || "step";
    return step.reason ? `${name}: ${step.reason}` : name;
  });
  return [head, ...reasons].join(" ");
}

/**
 * A PT422 `seq_step_not_runnable` refusal, with each blocking step's reason.
 * This is for Scout's tool result and the staff review page. Null for every other error.
 */
export function blockingMessageFromSubmit(error: unknown): string | null {
  const fields = submitErrorFields(error);
  if (fields.code !== "PT422" && fields.code !== "422") return null;
  if (!fields.message.startsWith("seq_step_not_runnable")) return null;
  const steps = blockingStepsFrom(fields.details);
  if (steps.length === 0) return fields.message;
  const lines = [fields.message];
  for (const step of steps) {
    const name = step.step_key || step.step_type || "step";
    lines.push(step.reason ? `${name}: ${step.reason}` : name);
  }
  return lines.join(" ");
}

/**
 * Preview an unsaved definition. Uses the signed-in user's JWT.
 * A missing function (live, before 0136) returns no issues and does not throw.
 */
/** The `runnability` object on a save result. Null when that key is absent. */
export function runnabilityFromSave(data: unknown): Record<string, unknown> | null {
  return record(record(data)?.runnability);
}

/** A saved version. Missing on live before 0136, which returns null and does not throw. */
export async function loadVersionRunnability(supabase: RpcClient, versionId: string): Promise<Record<string, unknown> | null> {
  if (!SALES_PIPELINE_RPC_ENABLED || !versionId) return null;
  try {
    const { data, error } = await supabase.schema("sales").rpc(SALES_PIPELINE_RPC.seqStepRunnability, {
      p_version_id: versionId,
    });
    if (error || !record(data)) return null;
    return record(data);
  } catch {
    return null;
  }
}

export async function loadStepRunnability(
  supabase: RpcClient,
  definition: unknown,
  actAs: string | null,
): Promise<StepRunnabilityPreview> {
  const empty: StepRunnabilityPreview = { available: false, issues: [], result: null };
  if (!SALES_PIPELINE_RPC_ENABLED || !definition || typeof definition !== "object") return empty;
  try {
    const { data, error } = await supabase.schema("sales").rpc(SALES_PIPELINE_RPC.seqStepRunnability, {
      p_payload: definition,
      p_act_as_session: actAs,
    });
    if (error) {
      if (!isMissingSequenceRpc(error.code, error.message)) {
        console.error(`sales.seq_step_runnability failed: ${(error.code || "").slice(0, 20)}`);
      }
      return empty;
    }
    const result = record(data);
    if (!result) return empty;
    return { available: true, issues: issuesFromRunnability(result), result };
  } catch {
    return empty;
  }
}
