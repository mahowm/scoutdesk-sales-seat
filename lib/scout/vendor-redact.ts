import "server-only";
import { appendDraftFence, splitStoredDraft, type ScoutDraft } from "@/lib/scout/v2/draft";
import { clientSurfaceLeak } from "@/lib/scout/v2/guard";
import { CLIENT_NOT_RUNNING_LINE } from "@/lib/scout/v2/pipeline-settings";

/** Names that must never appear in text a client can read. Longest first. Server only. */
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

const VENDOR_PHRASE = "a contact-data provider";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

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

function withoutApprovedLine(text: string): string {
  return text.split(CLIENT_NOT_RUNNING_LINE).join(" ").replace(/[^.!?\n]*48-hour setup[^.!?\n]*/gi, " ");
}

/** Rewrite a sentence that leaks a banned word or a vendor name. Log the hit. Do not show the raw line. */
export function guardClientText(text: string): { text: string; leaked: boolean } {
  const leaked = clientSurfaceLeak(text) || stripForClient(withoutApprovedLine(text)) !== withoutApprovedLine(text).trim();
  if (!leaked) return { text: text.trim(), leaked: false };
  console.error("Scout client text failed the banned-word check and was rewritten.");
  const rewritten = text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => (sentence.includes(CLIENT_NOT_RUNNING_LINE) ? sentence : (clientSurfaceLeak(sentence) || stripForClient(sentence) !== sentence.trim() ? "Our team will check that detail." : sentence)))
    .join(" ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: rewritten || "Our team will check that detail.", leaked: true };
}

function redactDraft(draft: ScoutDraft): ScoutDraft {
  return {
    ...draft,
    name: stripForClient(draft.name),
    audience: stripForClient(draft.audience),
    steps: draft.steps.map((step) => ({ ...step, label: stripForClient(step.label) })),
    ...(draft.choices ? { choices: draft.choices.map((line) => stripForClient(line)) } : {}),
  };
}

/** Assistant rows saved before server-side redaction still get cleaned when they are read. */
export function redactStoredMessage(content: string): string {
  const split = splitStoredDraft(content);
  const reply = stripForClient(split.reply);
  return split.draft ? appendDraftFence(reply, redactDraft(split.draft)) : reply;
}

export function redactHistoryPayload(data: unknown): unknown {
  if (!data || typeof data !== "object") return data;
  const row = data as Record<string, unknown>;
  if (!Array.isArray(row.messages)) return data;
  return {
    ...row,
    messages: row.messages.map((item) => {
      if (!item || typeof item !== "object") return item;
      const message = item as Record<string, unknown>;
      if (message.role !== "assistant" || typeof message.content !== "string") return item;
      return { ...message, content: redactStoredMessage(message.content) };
    }),
  };
}
