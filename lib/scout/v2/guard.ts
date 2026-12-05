import { stripForClient } from "@/lib/scout/redact";
import { CLIENT_NOT_RUNNING_LINE } from "@/lib/scout/v2/pipeline-settings";

const BANNED = /\b(signals?|triggers?|sources?|vendors?|feeds?|databases?|directory codes?|availability|connection_status|not_connected|not connected|enrichment|intent data|suppressors?|coverage|target list|list_spec|thin_coverage|x_insolvency|sic|strict|events only|signals only)\b|the_gazette|companies_house_streaming_api/i;

function withoutApprovedLine(text: string): string {
  return text.split(CLIENT_NOT_RUNNING_LINE).join(" ").replace(/[^.!?\n]*48-hour setup[^.!?\n]*/gi, " ");
}

/** True when text destined for a client names staff-only pipeline detail. */
export function clientSurfaceLeak(text: string): boolean {
  const rest = withoutApprovedLine(text);
  return BANNED.test(rest) || /\b(lusha|apollo|hunter|fullenrich|brightdata|tpscheck|companies house|bright data)\b/i.test(rest);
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
