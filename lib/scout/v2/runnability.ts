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

/**
 * Plain notes from a runnability payload, old or new.
 * These are information for Scout. They do not block submit.
 * Unknown future fields are left unread until their names are confirmed.
 */
export function notesFromRunnability(data: unknown): string[] {
  const row = record(data);
  if (!row) return [];
  const notes: string[] = [];
  const warnings = Array.isArray(row.warnings) ? row.warnings : [];
  for (const item of warnings) {
    if (typeof item === "string") {
      pushUnique(notes, item);
      continue;
    }
    pushUnique(notes, text(record(item)?.message));
  }
  for (const step of blockingStepsFrom(row.blocking_steps)) {
    const line = step.reason ? `${step.step_key || step.step_type}: ${step.reason}` : (step.step_key || step.step_type);
    pushUnique(notes, line);
  }
  if (Array.isArray(row.steps)) {
    for (const item of row.steps) {
      const step = record(item);
      if (!step) continue;
      const reason = text(step.reason) || text(step.message);
      if (!reason) continue;
      const name = text(step.step_key) || text(step.client_label);
      pushUnique(notes, name ? `${name}: ${reason}` : reason);
    }
  }
  return notes;
}

/** @deprecated Use notesFromRunnability. Kept so older tests can import the same strings. */
export function issuesFromRunnability(data: unknown): string[] {
  return notesFromRunnability(data);
}

export function submitErrorFields(error: unknown): { code: string; message: string; details: unknown } {
  const row = record(error);
  return {
    code: text(row?.code),
    message: text(row?.message),
    details: row?.details ?? row?.detail,
  };
}

/**
 * An old 0136 submit error about an unconnected step.
 * It is information for Scout, not a client block and not a reason to refuse the save.
 */
export function runnabilitySubmitNote(error: unknown): string | null {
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
    return { available: true, issues: [], result };
  } catch {
    return empty;
  }
}
