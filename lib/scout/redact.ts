/** A save failure for the model keeps the field path. Client text is cleaned on the server before it is stored. */
export function modelSaveError(message: string): string {
  const trimmed = message.trim();
  return trimmed || "The lead pipeline was not saved.";
}

const HIDDEN_KEYS = new Set([
  "internal",
  "internal_settings",
  "internal_sources",
  "internal_notes",
  "readiness",
  "readiness_note",
  "source_notes",
  "providers",
  "directory_code",
  "directory_codes",
  "connection_status",
  "custom_sources",
  "dossier_receipt",
  "starting_weight",
  "confidence",
  "source_id",
  "source_ids",
]);

/** Drop staff-only keys before anything is stored for the prompt or the panel. */
export function stripHidden(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => stripHidden(item));
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (HIDDEN_KEYS.has(key) || key.startsWith("internal")) continue;
    out[key] = stripHidden(item);
  }
  return out;
}
