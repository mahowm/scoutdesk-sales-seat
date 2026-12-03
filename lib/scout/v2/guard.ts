import { stripForClient } from "@/lib/scout/redact";

const BANNED = /\b(signals?|triggers?|sources?|vendors?|feeds?|databases?|directory codes?|availability|connection_status|not_connected|not connected|enrichment|intent data)\b/i;

/** Rewrite a sentence that leaks a banned word or a vendor name. Log the hit. Do not show the raw line. */
export function guardClientText(text: string): { text: string; leaked: boolean } {
  const leaked = BANNED.test(text) || stripForClient(text) !== text.trim();
  if (!leaked) return { text: text.trim(), leaked: false };
  console.error("Scout client text failed the banned-word check and was rewritten.");
  const rewritten = text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => (BANNED.test(sentence) || stripForClient(sentence) !== sentence.trim() ? "Our team will check that detail." : sentence))
    .join(" ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: rewritten || "Our team will check that detail.", leaked: true };
}
