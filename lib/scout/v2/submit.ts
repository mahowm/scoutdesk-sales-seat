import type { HandoffSequence } from "@/lib/scout/handoff";
import { clientSetupLine } from "@/lib/scout/v2/setup";
import type { ResolvedSignals } from "@/lib/scout/v2/signals";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function submitCountIssue(count: number): string | null {
  if (count !== 1) return "Exactly one sequence per call.";
  return null;
}

/** Copy directory codes onto the save payload only. The model result never includes them. */
export function applySignalResolution(sequence: HandoffSequence, resolved: ResolvedSignals): HandoffSequence {
  if (!resolved.available || !Array.isArray(sequence.steps)) return sequence;
  const steps = sequence.steps.map((step) => {
    const row = asRecord(step);
    if (!row) return step;
    const internal = asRecord(row.internal);
    const ids = Array.isArray(internal?.signal_ids) ? internal.signal_ids.filter((id): id is string => typeof id === "string") : [];
    if (!internal || ids.length === 0) return step;
    const directoryCodes = ids.flatMap((id) => resolved.byId[id]?.directory_codes ?? []);
    return { ...row, internal: { ...internal, directory_codes: directoryCodes } };
  });
  return { ...sequence, steps };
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
