import { definitionForSave, settingLabel, type SequenceStep } from "@/lib/sequences/model";

export type DiffAction = "add" | "change" | "move" | "keep" | "remove";

export type SeqDiffStep = {
  key: string;
  action: DiffAction;
  label: string;
  changedFields: string[];
  reason: string | null;
};

export type UnexplainedRemoval = {
  id: string;
  text: string;
};

export type SeqDiffView = {
  steps: SeqDiffStep[];
  removals: UnexplainedRemoval[];
  summary: string;
};

const ACTIONS = new Set<DiffAction>(["add", "change", "move", "keep", "remove"]);

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : null;
}

function fields(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => text(item)).filter((field) => field && !/internal|directory|vendor|secret/i.test(field));
}

export function removalReasonIssue(reason: string): string | null {
  const length = reason.trim().length;
  if (length < 5 || length > 500) return "Give a reason of 5 to 500 characters.";
  return null;
}

export function removalWords(value: unknown): UnexplainedRemoval | null {
  if (typeof value === "string") return wordsFromId(value);
  const row = record(value);
  if (!row) return null;
  const id = text(row.id);
  if (!id) return null;
  const kind = text(row.kind) || id.split(":")[0] || "";
  const label = text(row.label);
  const key = text(row.key);
  if (kind === "step") {
    return { id, text: label ? `Step ${label}` : `Step ${key || id.slice("step:".length)}` };
  }
  if (kind === "source") {
    const source = text(row.source).replaceAll("_", " ");
    const where = label ? `“${label}”` : `step ${key}`;
    return { id, text: source ? `Source ${source} on ${where}` : `A source on ${where}` };
  }
  if (kind === "setting") {
    const path = Array.isArray(row.path) ? row.path.map((part) => text(part)).filter(Boolean) : [];
    const name = settingLabel(path[path.length - 1] || id.replace(/^setting:/, "").split(".").pop() || "setting");
    return { id, text: `Setting ${name}` };
  }
  return wordsFromId(id);
}

function wordsFromId(id: string): UnexplainedRemoval | null {
  const value = id.trim();
  if (!value) return null;
  if (value.startsWith("step:")) return { id: value, text: `Step ${value.slice("step:".length)}` };
  if (value.startsWith("source:")) {
    const rest = value.slice("source:".length);
    const split = rest.indexOf(":");
    const key = split < 0 ? rest : rest.slice(0, split);
    const source = split < 0 ? "" : rest.slice(split + 1).replaceAll("_", " ");
    return { id: value, text: source ? `Source ${source} on step ${key}` : `A source on step ${key}` };
  }
  if (value.startsWith("setting:")) {
    const name = settingLabel(value.slice("setting:".length).split(".").pop() || "setting");
    return { id: value, text: `Setting ${name}` };
  }
  return { id: value, text: value };
}

function parseStep(value: unknown): SeqDiffStep | null {
  const row = record(value);
  if (!row) return null;
  const action = text(row.action);
  if (!ACTIONS.has(action as DiffAction)) return null;
  const key = text(row.key) || text(row.label) || action;
  return {
    key,
    action: action as DiffAction,
    label: text(row.label) || key,
    changedFields: fields(row.changed_fields),
    reason: text(row.reason) || null,
  };
}

export function diffSummaryLine(summary: Record<string, unknown> | null, steps: SeqDiffStep[]): string {
  const tally = (action: DiffAction) => steps.filter((step) => step.action === action).length;
  const added = count(summary?.added) ?? tally("add");
  const changed = count(summary?.changed) ?? tally("change");
  const moved = count(summary?.moved) ?? tally("move");
  const removed = count(summary?.removed) ?? tally("remove");
  const kept = tally("keep");
  const parts = [
    `Added ${added}`,
    `Changed ${changed}`,
    `Moved ${moved}`,
    `Kept ${kept}`,
    `Removed ${removed}`,
  ];
  const unexplained = count(summary?.unexplained_removals) ?? count(summary?.removed_without_reason);
  if (unexplained) parts.push(`${unexplained} with no reason`);
  return `${parts.join(". ")}.`;
}

export function parseSeqDiff(value: unknown): SeqDiffView {
  const row = record(value);
  const steps = (Array.isArray(row?.steps) ? row.steps : []).flatMap((item) => {
    const step = parseStep(item);
    return step ? [step] : [];
  });
  const removals = (Array.isArray(row?.unexplained_removals) ? row.unexplained_removals : []).flatMap((item) => {
    const removal = removalWords(item);
    return removal ? [removal] : [];
  });
  return {
    steps,
    removals,
    summary: diffSummaryLine(record(row?.summary), steps),
  };
}

export function removalsAcknowledged(removals: UnexplainedRemoval[], ticked: readonly string[]): boolean {
  return removals.every((item) => ticked.includes(item.id));
}

export type ClientRemoval = { key: string; reason: string } | { path: string[]; reason: string };

/** Reasons for steps and settings the client has taken off a saved lead pipeline. */
export function clientRemovals(input: {
  savedSteps: SequenceStep[];
  steps: SequenceStep[];
  savedSettings: Record<string, unknown>;
  settings: Record<string, unknown>;
  stepReasons: Record<string, string>;
  settingReasons: Record<string, string>;
}): { removals: ClientRemoval[] } | { error: string } {
  const removals: ClientRemoval[] = [];
  for (const step of input.savedSteps) {
    if (input.steps.some((item) => item.key === step.key)) continue;
    const reason = input.stepReasons[step.key] ?? "";
    if (removalReasonIssue(reason)) {
      const name = step.client_label.trim() || step.key;
      return { error: `Say why “${name}” is leaving this lead pipeline. Give a reason of 5 to 500 characters.` };
    }
    removals.push({ key: step.key, reason: reason.trim() });
  }
  for (const [key, value] of Object.entries(input.savedSettings)) {
    if (key === "suggested_link" || typeof value !== "string" || !value.trim()) continue;
    const next = input.settings[key];
    if (typeof next === "string" && next.trim()) continue;
    const reason = input.settingReasons[key] ?? "";
    if (removalReasonIssue(reason)) {
      return { error: `Say why ${settingLabel(key)} is being cleared. Give a reason of 5 to 500 characters.` };
    }
    removals.push({ path: ["settings", key], reason: reason.trim() });
  }
  return { removals };
}

export function clientDefinition(input: {
  steps: SequenceStep[];
  settings: Record<string, unknown>;
  savedSteps: SequenceStep[];
  savedSettings: Record<string, unknown>;
  stepReasons: Record<string, string>;
  settingReasons: Record<string, string>;
}): { definition: Record<string, unknown> } | { error: string } {
  const decided = clientRemovals(input);
  if ("error" in decided) return decided;
  const definition = definitionForSave(input.steps, input.settings);
  if (decided.removals.length === 0) return { definition };
  return { definition: { ...definition, removals: decided.removals } };
}
