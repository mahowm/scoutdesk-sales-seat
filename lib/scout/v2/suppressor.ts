/**
 * Saving a step sets role suppressor only from a structural marker.
 * Wording is display-only, and only when the step has no role.
 */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function namesSuppressor(value: unknown): boolean {
  const raw = text(value).toLowerCase();
  return raw === "suppressor" || /\bsuppressor\b/.test(raw);
}

function signalNamesSuppressor(value: unknown): boolean {
  if (namesSuppressor(value)) return true;
  if (Array.isArray(value)) return value.some((item) => signalNamesSuppressor(item));
  const row = asRecord(value);
  if (!row) return false;
  return namesSuppressor(row.name) || namesSuppressor(row.role) || namesSuppressor(row.signal);
}

/** The step already says it is a suppressor: key x_, or type, lane or signal. */
export function suppressorMarker(step: unknown, sequence?: Record<string, unknown> | null): boolean {
  const row = asRecord(step);
  if (!row) return false;
  const role = text(row.role).toLowerCase();
  if (role === "suppressor") return true;
  if (role) return false;
  if (text(row.key).toLowerCase().startsWith("x_")) return true;
  const internal = asRecord(row.internal);
  if (namesSuppressor(row.type) || namesSuppressor(row.lane)) return true;
  if (namesSuppressor(internal?.role) || namesSuppressor(internal?.type) || namesSuppressor(internal?.lane)) return true;
  if (signalNamesSuppressor(row.signal) || signalNamesSuppressor(internal?.signal) || signalNamesSuppressor(internal?.signals) || signalNamesSuppressor(internal?.signal_name)) return true;
  const key = text(row.key);
  const triggers = asRecord(asRecord(sequence?.settings)?.signal_chain)?.triggers;
  if (!key || !Array.isArray(triggers)) return false;
  return triggers.some((item) => {
    const trigger = asRecord(item);
    return text(trigger?.step_key) === key && namesSuppressor(trigger?.role);
  });
}

const EXCLUSION_LANGUAGE = /\b(leaves?\s+out|exclude[ds]?|excluding|exclusions?|ruled?\s+out|ruling\s+out)\b/i;
const TARGETING = /\b(target(?:s|ing|ed)?|enter(?:s|ed|ing)?|went into|gone into|going into|goes into|practitioners?|buying from|buy from|bought from|administrators)\b/i;
const BARE_STATUS = /\b(?:(?:a|the)\s+)?compan(?:y|ies)\s+in\s+insolvency\b|\bin\s+insolvency\b|\binsolvent\b|\bdissolv(?:ed|ing|e|ution)\b|\bstruck[-\s]?off\b|\bstrike[-\s]?off\b/i;

/**
 * Display only. A bare status such as "Company in insolvency", or wording that
 * reads as an exclusion. Targeting phrases stay targets.
 */
export function readsAsExclusion(value: string): boolean {
  const copy = value.trim();
  if (!copy) return false;
  if (EXCLUSION_LANGUAGE.test(copy)) return true;
  if (TARGETING.test(copy)) return false;
  return BARE_STATUS.test(copy);
}

/** Sets role to suppressor from a marker only. The client_label is left as Scout wrote it. */
export function withSuppressorRole(step: unknown, sequence?: Record<string, unknown> | null): unknown {
  if (!suppressorMarker(step, sequence)) return step;
  const row = asRecord(step);
  if (!row) return step;
  const internal = asRecord(row.internal);
  const next: Record<string, unknown> = { ...row, role: "suppressor" };
  if (internal) next.internal = { ...internal, role: "suppressor" };
  return next;
}
