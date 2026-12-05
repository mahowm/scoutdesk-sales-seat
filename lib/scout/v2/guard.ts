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

