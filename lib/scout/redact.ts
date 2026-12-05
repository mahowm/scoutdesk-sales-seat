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

const VENDOR_PHRASE = "a contact-data provider";

/** Replace vendor names with one plain phrase, instead of leaving a gap. */
export function stripForClient(text: string): string {
  const name = `(?:\\*\\*)?(?:${VENDOR_NAMES.map(escapeRegExp).join("|")})(?:\\*\\*)?`;
  const phrase = escapeRegExp(VENDOR_PHRASE);
  let out = text.replace(new RegExp(`${name}(?:\\s*(?:,|or|and)\\s*${name})+`, "gi"), VENDOR_PHRASE);
  out = out.replace(new RegExp(name, "gi"), VENDOR_PHRASE);
  out = out.replace(new RegExp(`(?:${phrase}\\s*(?:,|or|and)\\s*)+${phrase}`, "gi"), VENDOR_PHRASE);
  for (const word of HIDDEN_WORDS) {
    out = out.replace(new RegExp(`\\b${escapeRegExp(word)}\\b`, "gi"), "");
  }
  return out
    .replace(/\byour a contact-data provider\b/gi, "your contact-data provider")
    .replace(/\ba a contact-data provider\b/gi, "a contact-data provider")
    .replace(/\*{2,}/g, "")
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
