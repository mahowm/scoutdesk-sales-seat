import { SALES_PIPELINE_RPC_ENABLED } from "@/lib/scout/v2/pipeline-settings";

const SEQ_STEP_RUNNABILITY = "seq_step_runnability";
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

type WarningItem = { code: string; level: string; message: string };

function warningItems(data: unknown): WarningItem[] {
  const row = record(data);
  const warnings = Array.isArray(row?.warnings) ? row.warnings : [];
  const items: WarningItem[] = [];
  for (const item of warnings) {
    if (typeof item === "string") {
      items.push({ code: "", level: "", message: item.trim() });
      continue;
    }
    const warning = record(item);
    if (!warning) continue;
    items.push({
      code: text(warning.code),
      level: text(warning.level),
      message: text(warning.message),
    });
  }
  return items.filter((item) => item.message || item.code);
}

function isSpendWarning(item: WarningItem): boolean {
  if (item.level === "info" || item.code === "step_needs_build" || item.code === "step_pending_connect") return false;
  if (item.level === "spend_rule" || item.code === "contact_before_fit") return true;
  return /paid contact|contact_before_fit|before the (qualify|fit) step/i.test(item.message);
}

/** Info warnings are notes. Only the paid-contact rule counts as something to fix before saving. */
export function blockingWarningCount(data: unknown): number {
  return warningItems(data).filter(isSpendWarning).length;
}

const LANE_LABEL: Record<string, string> = {
  buying_moments: "Buying moments",
  get_to_know_them: "Get to know them",
  good_fit: "Good fit",
  reach_out: "Reach out",
};

const TYPE_LABEL: Record<string, string> = {
  find_contacts: "Find contacts",
  qualify: "Check the fit",
  assign_bdm: "Assign to a BDM",
  company_check: "Company check",
  research: "Research",
  signal: "Signal",
  watchlist: "Watchlist",
  email_draft: "Email draft",
  linkedin_draft: "LinkedIn draft",
  call_brief: "Call brief",
  wait: "Wait",
  branch: "Branch",
  stop: "Finish",
};

function stepRows(data: unknown): Array<{ key: string; type: string; lane: string; label: string }> {
  const row = record(data);
  const listed = Array.isArray(row?.steps) ? row.steps : [];
  const out: Array<{ key: string; type: string; lane: string; label: string }> = [];
  for (const item of listed) {
    const step = record(item);
    if (!step) continue;
    out.push({
      key: text(step.step_key) || text(step.key),
      type: text(step.step_type) || text(step.type),
      lane: text(step.lane),
      label: text(step.client_label),
    });
  }
  return out;
}

/** Engine keys in a spend-rule sentence become the step's display name. */
export function plainSpendMessage(message: string, data: unknown): string {
  const replacements: Array<[string, string]> = [];
  for (const step of stepRows(data)) {
    const label = step.label || TYPE_LABEL[step.type] || "";
    if (step.key && label) replacements.push([step.key, label]);
  }
  for (const [key, label] of Object.entries(TYPE_LABEL)) replacements.push([key, label]);
  for (const [key, label] of Object.entries(LANE_LABEL)) replacements.push([key, label]);
  replacements.sort((left, right) => right[0].length - left[0].length);
  let text = message;
  const used = new Set<string>();
  for (const [key, label] of replacements) {
    if (!key || used.has(key)) continue;
    used.add(key);
    text = text.replace(new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), label);
  }
  return text.replace(/[ ]{2,}/g, " ").trim();
}

/** Staff and Scout see this as something to fix. Info warnings are not included. */
export function spendRuleLines(data: unknown): string[] {
  const lines: string[] = [];
  for (const item of warningItems(data)) {
    if (!isSpendWarning(item)) continue;
    const message = plainSpendMessage(item.message || "Paid contact lookup comes before the fit step.", data);
    pushUnique(lines, /^fix before saving/i.test(message) ? message : `Fix before saving: ${message}`);
  }
  return lines;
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
    const { data, error } = await supabase.schema("sales").rpc(SEQ_STEP_RUNNABILITY, {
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
    const { data, error } = await supabase.schema("sales").rpc(SEQ_STEP_RUNNABILITY, {
      p_payload: definition,
      p_act_as_session: actAs,
    });
    if (error) {
      if (error.code === "22023") {
        const message = text(error.message) || "That draft was not accepted.";
        console.error(`sales.seq_step_runnability failed: 22023`);
        return { available: false, issues: [message], result: null };
      }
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

export function heldLeadLine(count: number): string {
  const leads = Math.max(0, Math.floor(count));
  if (leads === 1) return "1 lead waiting at this step";
  return `${leads} leads waiting at this step`;
}

export type HeldStep = { sequenceId: string; stepKey: string; heldLeads: number };

/** Counts of leads waiting at a step. Empty when that list was not sent. */
export function heldStepsFrom(data: unknown): HeldStep[] {
  const row = record(data);
  const list = Array.isArray(row?.by_step) ? row.by_step : [];
  const steps: HeldStep[] = [];
  for (const item of list) {
    const step = record(item);
    const stepKey = typeof step?.step_key === "string" ? step.step_key.trim() : "";
    const heldLeads = typeof step?.held_leads === "number" ? step.held_leads : 0;
    if (!stepKey || heldLeads <= 0) continue;
    steps.push({
      sequenceId: typeof step?.sequence_id === "string" ? step.sequence_id : "",
      stepKey,
      heldLeads,
    });
  }
  return steps;
}
