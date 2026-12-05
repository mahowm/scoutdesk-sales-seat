/**
 * A step that rules a company out. The same test is used when a draft is
 * saved and when an older draft is read back.
 */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Company-status exclusions, in the words Scout and the client use. */
const EXCLUSION_COPY = /\b(insolvenc(?:y|ies|t)?|liquidat(?:e|ed|ion|or|ors)?|(?:in|under) administration|administration order|dissolv(?:e|ed|ing|ution)?|struck[-\s]?off|strike[-\s]?off|winding[-\s]?up|wound up|receivership|bankrupt(?:cy|t)?)\b/i;

function namesSuppressor(value: unknown): boolean {
  const raw = text(value).toLowerCase();
  return raw === "suppressor" || /\bsuppressor\b/.test(raw);
}

function signalNamesSuppressor(value: unknown): boolean {
  if (namesSuppressor(value)) return true;
  if (Array.isArray(value)) return value.some((item) => signalNamesSuppressor(item));
  const row = asRecord(value);
  if (!row) return false;
  return namesSuppressor(row.name) || namesSuppressor(row.role) || namesSuppressor(row.client_label) || namesSuppressor(row.signal);
}

export function exclusionCopy(value: string): boolean {
  return EXCLUSION_COPY.test(value);
}

/** Key x_, a suppressor type, lane or signal, or copy about insolvency and the like. */
export function stepIsSuppressor(step: unknown, sequence?: Record<string, unknown> | null): boolean {
  if (typeof step === "string") return exclusionCopy(step);
  const row = asRecord(step);
  if (!row) return false;
  if (text(row.key).toLowerCase().startsWith("x_")) return true;
  const internal = asRecord(row.internal);
  if (namesSuppressor(row.role) || namesSuppressor(row.type) || namesSuppressor(row.lane)) return true;
  if (namesSuppressor(internal?.role) || namesSuppressor(internal?.type) || namesSuppressor(internal?.lane)) return true;
  if (signalNamesSuppressor(row.signal) || signalNamesSuppressor(internal?.signal) || signalNamesSuppressor(internal?.signals) || signalNamesSuppressor(internal?.signal_name)) return true;
  const settings = asRecord(row.client_settings);
  const copy = [
    text(row.client_label),
    text(row.label),
    text(row.name),
    text(row.description),
    text(settings?.summary),
    text(settings?.description),
    text(internal?.description),
    text(internal?.note),
    text(asRecord(internal?.audience)?.description),
  ].filter(Boolean).join(" ");
  if (exclusionCopy(copy)) return true;
  const key = text(row.key);
  const triggers = asRecord(asRecord(sequence?.settings)?.signal_chain)?.triggers;
  if (!key || !Array.isArray(triggers)) return false;
  return triggers.some((item) => {
    const trigger = asRecord(item);
    return text(trigger?.step_key) === key && namesSuppressor(trigger?.role);
  });
}

/** Sets role to suppressor. The client_label is left as Scout wrote it. */
export function withSuppressorRole(step: unknown, sequence?: Record<string, unknown> | null): unknown {
  if (!stepIsSuppressor(step, sequence)) return step;
  const row = asRecord(step);
  if (!row) return step;
  const internal = asRecord(row.internal);
  const next: Record<string, unknown> = { ...row, role: "suppressor" };
  if (internal) next.internal = { ...internal, role: "suppressor" };
  return next;
}
