/** Names that must never appear in text a client can read. Longest first. */
const VENDOR_NAMES = [
  "Companies House Streaming",
  "Companies House Public Data API",
  "Companies House",
  "Bright Data",
  "Sales Navigator",
  "Barbour ABI",
  "Reed Jobseeker",
  "Dealfront",
  "Leadfeeder",
  "Trustpilot",
  "FullEnrich",
  "fullenrich",
  "Beauhurst",
  "TPSCheck",
  "tpscheck",
  "NewsAPI.ai",
  "NewsAPI",
  "Glenigan",
  "Snitcher",
  "Bombora",
  "Tussell",
  "Stotles",
  "Adzuna",
  "GDELT",
  "Apollo",
  "Hunter",
  "Lusha",
  "PlanIt",
];

const HIDDEN_WORDS = [
  "internal_settings",
  "internal_sources",
  "directory_codes",
  "directory_code",
  "custom_sources",
  "source_notes",
  "readiness_note",
  "lawful_basis_note",
  "access_method",
  "dossier_receipt",
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A save failure for the model keeps the field path. Client text still uses stripForClient. */
export function modelSaveError(message: string): string {
  const trimmed = message.trim();
  return trimmed || "The lead pipeline was not saved.";
}

/** Remove vendor names and internal field names from text shown to a client. */
export function stripForClient(text: string): string {
  let out = text;
  for (const name of VENDOR_NAMES) {
    out = out.replace(new RegExp(escapeRegExp(name), "gi"), "");
  }
  for (const word of HIDDEN_WORDS) {
    out = out.replace(new RegExp(`\\b${escapeRegExp(word)}\\b`, "gi"), "");
  }
  return out
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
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
