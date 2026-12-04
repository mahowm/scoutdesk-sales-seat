import type { HandoffSequence } from "@/lib/scout/handoff";
import { clientSetupLine } from "@/lib/scout/v2/setup";
import type { ResolvedSignals } from "@/lib/scout/v2/signals";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function submitCountIssue(count: number): string | null {
  if (count !== 1) return "Exactly one lead pipeline per call.";
  return null;
}

const START_MODES = new Set(["event_led", "audience_led"]);
const WATCHLIST_ACTIONS = new Set(["wait_for_signal", "enrich_now"]);
export const V2_STEP_TYPES = [
  "signal",
  "watchlist",
  "company_check",
  "research",
  "find_contacts",
  "qualify",
  "assign_bdm",
  "email_draft",
  "linkedin_draft",
  "call_brief",
  "wait",
  "branch",
  "stop",
] as const;

/**
 * Shape scout_create_sequence accepts: start_mode, watchlist_action, and a
 * watchlist step in buying_moments. A bad value is rejected here so the
 * model sees the reason instead of a raw 22023.
 */
export function alignHandoff(sequence: HandoffSequence): { sequence: HandoffSequence; error: string | null } {
  const settings = { ...(asRecord(sequence.settings) ?? {}) };
  const start = settings.start_mode;
  if (start != null && start !== "" && !START_MODES.has(String(start))) {
    return { sequence, error: "start_mode must be event_led or audience_led." };
  }
  const action = settings.watchlist_action;
  if (action != null && action !== "" && !WATCHLIST_ACTIONS.has(String(action))) {
    return { sequence, error: "watchlist_action must be wait_for_signal or enrich_now." };
  }
  if (start !== "audience_led" && action) {
    return { sequence, error: "watchlist_action is only for an audience-led lead pipeline." };
  }
  const steps = Array.isArray(sequence.steps) ? sequence.steps.map((step) => {
    const row = asRecord(step);
    if (!row || row.type !== "watchlist") return step;
    return { ...row, lane: "buying_moments" };
  }) : sequence.steps;
  if (Array.isArray(steps)) {
    for (const step of steps) {
      const type = asRecord(step)?.type;
      if (typeof type === "string" && type && !V2_STEP_TYPES.includes(type as (typeof V2_STEP_TYPES)[number])) {
        return { sequence, error: `Step type ${type} is not used.` };
      }
    }
  }
  const watchlists = Array.isArray(steps) ? steps.filter((step) => asRecord(step)?.type === "watchlist") : [];
  if (start === "audience_led" && watchlists.length !== 1) {
    return { sequence, error: "An audience-led lead pipeline needs one watchlist step." };
  }
  if (start !== "audience_led" && watchlists.length > 0) {
    return { sequence, error: "A watchlist step is only for an audience-led lead pipeline." };
  }
  return {
    sequence: dedupeStepSources({ ...sequence, settings, internal_settings: coerceInternalSettings(sequence.internal_settings), steps }),
    error: null,
  };
}

/** First occurrence wins. The database rejects a source listed twice on one step. */
export function uniqueSourceList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    if (typeof item !== "string") continue;
    const code = item.trim();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    out.push(code);
  }
  return out;
}

export function dedupeStepSources(sequence: HandoffSequence): HandoffSequence {
  if (!Array.isArray(sequence.steps)) return sequence;
  const steps = sequence.steps.map((step) => {
    const row = asRecord(step);
    if (!row) return step;
    const internal = asRecord(row.internal);
    if (!internal) return step;
    const next = { ...internal };
    if ("directory_codes" in next) next.directory_codes = uniqueSourceList(next.directory_codes);
    if ("source_refs" in next) next.source_refs = uniqueSourceList(next.source_refs);
    return { ...row, internal: next };
  });
  return { ...sequence, steps };
}

/** The database rejects a bare string. A note becomes { note }. An array or object is left as it is. */
export function coerceInternalSettings(value: unknown): unknown {
  const row = asRecord(value);
  if (!row) return value;
  const next = { ...row };
  if (typeof next.source_notes === "string") {
    next.source_notes = { note: next.source_notes };
  }
  if (typeof next.readiness === "string") next.readiness = { note: next.readiness };
  if (typeof next.scout_rationale === "string") next.scout_rationale = { note: next.scout_rationale };
  if (typeof next.open_questions === "string") next.open_questions = [next.open_questions];
  return next;
}

/** What would make scout_create_sequence reject the payload before it is sent. */
export function handoffSaveIssue(sequence: HandoffSequence): string | null {
  const internal = asRecord(sequence.internal_settings);
  const notes = internal?.source_notes;
  if (notes != null && typeof notes !== "object") return "internal_settings.source_notes must be a JSON object or array.";
  return null;
}

/** Copy directory codes onto the save payload only. The model result never includes them. */
export function applySignalResolution(sequence: HandoffSequence, resolved: ResolvedSignals): HandoffSequence {
  if (!resolved.available || !Array.isArray(sequence.steps)) return dedupeStepSources(sequence);
  const steps = sequence.steps.map((step) => {
    const row = asRecord(step);
    if (!row) return step;
    const internal = asRecord(row.internal);
    const ids = Array.isArray(internal?.signal_ids) ? internal.signal_ids.filter((id): id is string => typeof id === "string") : [];
    if (!internal || ids.length === 0) return step;
    const directoryCodes = uniqueSourceList(ids.flatMap((id) => resolved.byId[id]?.source_refs ?? []));
    return { ...row, internal: { ...internal, directory_codes: directoryCodes } };
  });
  return dedupeStepSources({ ...sequence, steps });
}

export function signalIdsIn(sequence: HandoffSequence): string[] {
  if (!Array.isArray(sequence.steps)) return [];
  return sequence.steps.flatMap((step) => {
    const internal = asRecord(asRecord(step)?.internal);
    const ids = internal?.signal_ids;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  });
}

/** What the client may see for one step. A watchlist shows its summary only. */
export function clientVisibleStep(step: unknown): string {
  const row = asRecord(step);
  if (!row) return "";
  const setup = clientSetupLine(step);
  let label = "";
  if (row.type === "watchlist") {
    const settings = asRecord(row.client_settings);
    const summary = typeof settings?.summary === "string" ? settings.summary.trim() : "";
    label = summary || (typeof row.client_label === "string" ? row.client_label.trim() : "");
  } else {
    label = typeof row.client_label === "string" ? row.client_label.trim() : "";
  }
  if (!label) return setup || "";
  return setup ? `${label} — ${setup}` : label;
}
