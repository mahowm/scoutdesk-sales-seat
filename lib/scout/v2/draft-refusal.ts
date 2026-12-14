/**
 * What Scout is told when update_draft is refused, so it can never claim the draft changed.
 *
 * update_draft merges onto the stored draft: a step is matched by its key, and (since a re-sent step
 * often comes back with a new key or none) by its client label when the key does not match. Steps the
 * call leaves out stay. A refusal changes nothing on screen.
 */
import type { HandoffSequence } from "@/lib/scout/handoff";

export const DRAFT_NOT_CHANGED_NOTE =
  "Nothing changed. The client still sees the previous draft. Do not say the draft is updated, on its way or coming. Fix the problem in error and call update_draft again in this turn, or tell the client in plain words that the change did not go through.";

export const DRAFT_STEPS_STAY_NOTE =
  "update_draft keeps every step you leave out, so it cannot remove a step. Name each existing step by the key in current_steps.";

export type DraftStepSummary = { key: string; label: string; role: string | null };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function draftStepKey(step: unknown): string {
  const row = record(step);
  const key = row?.key ?? row?.step_key;
  return typeof key === "string" ? key.trim() : "";
}

/** Lower case, single spaces. Empty when the step has no label. */
export function draftStepLabel(step: unknown): string {
  if (typeof step === "string") return step.trim().toLowerCase().replace(/\s+/g, " ");
  const row = record(step);
  const label = typeof row?.client_label === "string" ? row.client_label : typeof row?.label === "string" ? row.label : "";
  return label.trim().toLowerCase().replace(/\s+/g, " ");
}

function stepRole(step: unknown): string | null {
  const row = record(step);
  const role = row?.role ?? record(row?.internal)?.role;
  return typeof role === "string" && role.trim() ? role.trim() : null;
}

/** The steps as they stand, by key, so Scout can name them on the next call. */
export function draftStepSummary(sequence: HandoffSequence | null | undefined): DraftStepSummary[] {
  const steps = Array.isArray(sequence?.steps) ? sequence.steps : [];
  return steps.slice(0, 40).flatMap((step) => {
    const key = draftStepKey(step);
    const row = record(step);
    const label = typeof row?.client_label === "string" ? row.client_label.trim() : typeof row?.label === "string" ? row.label.trim() : "";
    if (!key && !label) return [];
    return [{ key, label: label.slice(0, 120), role: stepRole(step) }];
  });
}

/** Labels of the steps in a patch that would be added as new (no key or label match on the stored draft). */
export function addedDraftSteps(previous: HandoffSequence | null | undefined, patch: HandoffSequence | null | undefined): string[] {
  const next = Array.isArray(patch?.steps) ? patch.steps : [];
  if (!previous) return [];
  const prior = Array.isArray(previous.steps) ? previous.steps : [];
  const keys = new Set(prior.map(draftStepKey).filter(Boolean));
  const labels = new Set(prior.map(draftStepLabel).filter(Boolean));
  return next.flatMap((step) => {
    const key = draftStepKey(step);
    if (key && keys.has(key)) return [];
    const label = draftStepLabel(step);
    if (label && labels.has(label)) return [];
    const row = record(step);
    const shown = typeof row?.client_label === "string" ? row.client_label.trim() : key;
    return shown ? [shown.slice(0, 120)] : [];
  });
}

/** Fields added to every refused update_draft result. */
export function refusedDraftFields(previous: HandoffSequence | null | undefined, patch: HandoffSequence | null | undefined): {
  changed: false;
  note: string;
  current_steps: DraftStepSummary[];
  added_as_new?: string[];
} {
  const added = addedDraftSteps(previous, patch);
  return {
    changed: false,
    note: previous ? DRAFT_NOT_CHANGED_NOTE + " " + DRAFT_STEPS_STAY_NOTE : DRAFT_NOT_CHANGED_NOTE,
    current_steps: draftStepSummary(previous),
    ...(added.length ? { added_as_new: added } : {}),
  };
}

/** Said when a turn could not change the draft and the model has nothing usable to say. The chat stays usable. */
export const DRAFT_NOT_APPLIED_LINE = "Sorry, that change didn't go through. Could you tell me again what you'd like changed?";

export const DRAFT_UNCHANGED_NOTE =
  "Nothing changed: the draft on screen is exactly as it was. If the client asked for a change, name the step by its key from current_steps and send only that step with its new client_label. Do not say the draft is updated.";

/**
 * A patch step may arrive as a bare label, or with "label" (the shape of the draft the model reads back
 * from the chat) instead of "client_label". Both mean the client label.
 */
export function normaliseDraftPatch(patch: HandoffSequence): HandoffSequence {
  if (!Array.isArray(patch.steps)) return patch;
  const steps = patch.steps.map((step) => {
    if (typeof step === "string") return step.trim() ? { client_label: step.trim() } : step;
    const row = record(step);
    if (!row) return step;
    if (typeof row.client_label !== "string" && typeof row.label === "string" && row.label.trim()) {
      const { label, ...rest } = row;
      return { ...rest, client_label: label };
    }
    return step;
  });
  return { ...patch, steps };
}

/**
 * Steps in a patch that match no stored step by key or label and carry no step type. A new step needs a
 * type, so these are renames or edits of a step the call could not find. They are refused, not added.
 */
export function unplacedPatchSteps(previous: HandoffSequence | null | undefined, patch: HandoffSequence | null | undefined): string[] {
  if (!previous) return [];
  const prior = Array.isArray(previous.steps) ? previous.steps : [];
  const next = Array.isArray(patch?.steps) ? patch.steps : [];
  const keys = new Set(prior.map(draftStepKey).filter(Boolean));
  const labels = new Set(prior.map(draftStepLabel).filter(Boolean));
  return next.flatMap((step) => {
    const key = draftStepKey(step);
    if (key && keys.has(key)) return [];
    const label = draftStepLabel(step);
    if (label && labels.has(label)) return [];
    const row = record(step);
    if (row && typeof row.type === "string" && row.type.trim()) return [];
    const shown = typeof row?.client_label === "string" ? row.client_label.trim() : key;
    return [(shown || "a step").slice(0, 120)];
  });
}

/** The draft as the model reads it next turn: the labels the client sees, plus each step's key. */
export function draftWithKeys<T>(draft: T, sequence: HandoffSequence | null | undefined): T | (T & { current_steps: DraftStepSummary[] }) {
  const steps = draftStepSummary(sequence);
  if (!steps.length || !draft || typeof draft !== "object" || Array.isArray(draft)) return draft;
  return { ...(draft as object), current_steps: steps } as T & { current_steps: DraftStepSummary[] };
}
