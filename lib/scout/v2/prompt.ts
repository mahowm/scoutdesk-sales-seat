import { readFileSync } from "node:fs";
import { join } from "node:path";
import { callRequestGuidance } from "@/lib/scout/call-request";
import { CLASSIFIED_INDUSTRY_KEYS } from "@/lib/scout/v2/research-record";
import { industryShortlist, type SignalHit } from "@/lib/scout/v2/signals";

const TEMPLATE = readFileSync(join(process.cwd(), "lib/scout/v2/system-prompt.md"), "utf8");

export function londonToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(now);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Client-safe profile lines. No confidence figures and nothing under internal. */
export function clientProfileBlock(context: unknown): string {
  const client = asRecord(asRecord(context)?.client) ?? asRecord(context);
  if (!client) return "none yet";
  const fields: Array<[string, unknown]> = [
    ["Name", client.name ?? client.display_name],
    ["Contact", client.contact ?? client.email],
    ["Website", client.website],
    ["Size", client.size ?? client.size_band],
    ["Age", client.age ?? client.company_age],
    ["Area", client.area_covered ?? client.area ?? client.region],
    ["LinkedIn", text(client.linkedin_url) ? "on file" : ""],
    ["Industry", client.industry ?? client.industry_key],
  ];
  const lines = fields.flatMap(([label, value]) => {
    const shown = text(value);
    return shown ? [`${label}: ${shown}`] : [];
  });
  return lines.join("\n") || "none yet";
}

/** Profile-screen values, so Scout does not ask again for an area or a LinkedIn page already on file. */
export function withClientProfile(
  context: unknown,
  profile: { area_covered?: string | null; linkedin_url?: string | null } | null,
): unknown {
  const area = text(profile?.area_covered);
  const linkedin = text(profile?.linkedin_url);
  if (!area && !linkedin) return context;
  const row = asRecord(context) ?? {};
  const client = asRecord(row.client) ?? {};
  return {
    ...row,
    client: {
      ...client,
      ...(area ? { area_covered: area } : {}),
      ...(linkedin ? { linkedin_url: linkedin } : {}),
    },
  };
}

/** Effective settings from sales.scout_get_context, for the model only. */
export function effectivePipelineNote(context: unknown): string {
  const effective = asRecord(asRecord(asRecord(context)?.pipeline_settings)?.effective);
  if (!effective) return "";
  const lines = ["CURRENT LEAD PIPELINE SETTINGS (already in force):"];
  if (typeof effective.refuse_insolvent === "boolean") lines.push(`refuse_insolvent: ${effective.refuse_insolvent}`);
  const match = text(effective.match_strictness);
  if (match) lines.push(`match_strictness: ${match}`);
  if (typeof effective.daily_intake_limit === "number") lines.push(`daily_intake_limit: ${effective.daily_intake_limit}`);
  if (lines.length === 1) return "";
  lines.push("When you save, keep every key that is already stored. Do not say these field names to the client.");
  return lines.join("\n");
}

export function shortlistBlock(rows: unknown[]): string {
  const hits: SignalHit[] = industryShortlist(rows);
  if (hits.length === 0) return "none yet";
  return JSON.stringify(hits);
}

export function buildV2SystemPrompt(input: {
  now?: Date;
  context?: unknown;
  websiteSummary?: string;
  industryGuide?: string;
  shortlist?: unknown[];
  memory?: string;
  draft?: unknown;
  callRequest?: boolean;
}): string {
  const draftBody = input.draft == null || input.draft === "" ? "" : typeof input.draft === "string" ? input.draft : JSON.stringify(input.draft);
  const draft = [draftBody, effectivePipelineNote(input.context)].filter(Boolean).join("\n\n") || "none yet";
  const filled = TEMPLATE
    .replaceAll("{{today}}", londonToday(input.now))
    .replaceAll("{{client_profile}}", clientProfileBlock(input.context))
    .replaceAll("{{website_summary}}", text(input.websiteSummary) || "")
    .replaceAll("{{industry_guide}}", text(input.industryGuide) || "none yet")
    .replaceAll("{{industry_keys}}", CLASSIFIED_INDUSTRY_KEYS.join(", "))
    .replaceAll("{{industry_shortlist}}", shortlistBlock(input.shortlist ?? []))
    .replaceAll("{{client_memory}}", text(input.memory) || "none yet")
    .replaceAll("{{current_draft}}", draft || "none yet")
    .replaceAll("{{call_help_line}}", callRequestGuidance(input.callRequest === true));
  if (/\{\{[a-z0-9_]+\}\}/i.test(filled)) {
    throw new Error("Scout v2 prompt still has an empty placeholder.");
  }
  return filled;
}
