/**
 * The company filter Scout may write, `settings.pipeline_settings.company_filter` (migration 0189).
 * Nothing is filtered by default. A lead pipeline gets a filter only when the client asks for one.
 * The values come from sales.seq_vocabulary().pipeline_settings.company_filter.values; the staff
 * panel's own labels and readers stay in lib/admin/company-filter.ts and are reused here.
 */

import { SOURCE_LABELS, describeFilter, parseFilterValue, type FilterLabels, type FilterSource } from "@/lib/admin/company-filter";
import { companyFilterVocabulary, type SeqVocabulary } from "@/lib/scout/v2/vocabulary";

export const COMPANY_FILTER_FIELD = "company_filter";

export const COMPANY_FILTER_LIST_KEYS = ["entity_types", "exclude_entity_types", "company_status", "exclude_company_status"] as const;
export type CompanyFilterListKey = (typeof COMPANY_FILTER_LIST_KEYS)[number];

const LIST_USES: Record<CompanyFilterListKey, "entity_types" | "company_status"> = {
  entity_types: "entity_types",
  exclude_entity_types: "entity_types",
  company_status: "company_status",
  exclude_company_status: "company_status",
};

export const NO_COMPANY_FILTER_ROW = "No company filter. Every company is found and tagged";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function isCompanyFilterListKey(key: string): key is CompanyFilterListKey {
  return (COMPANY_FILTER_LIST_KEYS as readonly string[]).includes(key);
}

/** Lower-cased, trimmed, de-duplicated. Null when the value is not a list of strings. */
function cleanList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const entry = item.trim().toLowerCase();
    if (entry && !out.includes(entry)) out.push(entry);
  }
  return out;
}

/** One list's values against the vocabulary. Null when they are all known, else the plain issue for Scout. */
export function companyFilterListIssue(key: CompanyFilterListKey, values: string[], vocabulary?: SeqVocabulary | null): string | null {
  const allowed = companyFilterVocabulary(vocabulary)[LIST_USES[key]];
  const unknown = values.filter((value) => !allowed.includes(value));
  if (!unknown.length) return null;
  return `company_filter.${key} has ${unknown.map((value) => `"${value}"`).join(", ")}, which is not used. Use only: ${allowed.join(", ")}.`;
}

export type CompanyFilterCheck = { filter: Record<string, unknown> | null; error: string | null };

/**
 * Checks and tidies a company filter before it is saved. Unknown keys and values are rejected, and so is
 * one value in both an include list and an exclude list. Empty lists and an empty filter are dropped.
 * show_all is the default email policy, so it is dropped too.
 */
export function checkCompanyFilter(value: unknown, vocabulary?: SeqVocabulary | null): CompanyFilterCheck {
  if (value == null || value === "") return { filter: null, error: null };
  const row = asRecord(value);
  if (!row) return { filter: null, error: "company_filter must be an object with lists, for example {\"exclude_entity_types\":[\"sole_trader\"]}." };
  const vocab = companyFilterVocabulary(vocabulary);
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(row)) {
    if (key === "email_policy") {
      const policy = typeof raw === "string" ? raw.trim().toLowerCase() : "";
      if (raw == null || raw === "") continue;
      if (!vocab.email_policy.includes(policy)) return { filter: null, error: `company_filter.email_policy must be one of: ${vocab.email_policy.join(", ")}.` };
      if (policy !== "show_all") out.email_policy = policy;
      continue;
    }
    if (!isCompanyFilterListKey(key)) {
      return { filter: null, error: `company_filter does not use "${key}". Use only: ${COMPANY_FILTER_LIST_KEYS.join(", ")}.` };
    }
    if (raw == null) continue;
    const list = cleanList(raw);
    if (!list) return { filter: null, error: `company_filter.${key} must be a list of values.` };
    const issue = companyFilterListIssue(key, list, vocabulary);
    if (issue) return { filter: null, error: issue };
    if (list.length) out[key] = list;
  }
  const pairs: Array<[CompanyFilterListKey, CompanyFilterListKey]> = [
    ["entity_types", "exclude_entity_types"],
    ["company_status", "exclude_company_status"],
  ];
  for (const [include, exclude] of pairs) {
    const inList = (out[include] as string[] | undefined) ?? [];
    const outList = (out[exclude] as string[] | undefined) ?? [];
    const both = inList.filter((item) => outList.includes(item));
    if (both.length) {
      return { filter: null, error: `company_filter has ${both.map((item) => `"${item}"`).join(", ")} in both ${include} and ${exclude}. Put each value in one list only.` };
    }
  }
  return { filter: Object.keys(out).length ? out : null, error: null };
}

/** Edit-chat set_setting on the filter or one of its keys. Null when fine. */
export function companyFilterSettingIssue(path: string[], value: unknown, mode: string | undefined, vocabulary?: SeqVocabulary | null): string | null {
  const base = ["settings", "pipeline_settings", COMPANY_FILTER_FIELD];
  if (path.length < base.length || !base.every((part, index) => path[index] === part)) return null;
  const method = mode || "replace";
  if (path.length === base.length) {
    if (method !== "replace") return "company_filter is set whole. Use mode replace with the full filter.";
    if (value == null) return "Use unset_setting to take the company filter off.";
    return checkCompanyFilter(value, vocabulary).error;
  }
  if (path.length > base.length + 1) return "company_filter has no settings below its lists.";
  const key = path[base.length];
  const vocab = companyFilterVocabulary(vocabulary);
  if (key === "email_policy") {
    return typeof value === "string" && vocab.email_policy.includes(value.trim().toLowerCase())
      ? null
      : `company_filter.email_policy must be one of: ${vocab.email_policy.join(", ")}.`;
  }
  if (!isCompanyFilterListKey(key)) return `company_filter does not use "${key}". Use only: ${COMPANY_FILTER_LIST_KEYS.join(", ")}.`;
  const list = cleanList(Array.isArray(value) ? value : typeof value === "string" ? [value] : value == null ? [] : null);
  if (!list) return `company_filter.${key} must be a list of values.`;
  return companyFilterListIssue(key, list, vocabulary);
}

/** Reads a stored filter, whatever it holds, as lists. Null when there is none. */
export function storedCompanyFilter(value: unknown): Record<string, unknown> | null {
  const row = asRecord(value);
  if (!row) return null;
  const out: Record<string, unknown> = {};
  for (const key of COMPANY_FILTER_LIST_KEYS) {
    const list = cleanList(row[key]);
    if (list?.length) out[key] = list;
  }
  if (row.email_policy === "corporate_only") out.email_policy = "corporate_only";
  return Object.keys(out).length ? out : null;
}

// Client wording: plain, no codes.
const ENTITY_PLAIN: Record<string, string> = {
  ltd: "limited companies",
  guarantee: "companies limited by guarantee",
  cic: "community interest companies",
  plc: "public limited companies",
  llp: "LLPs",
  partnership: "partnerships",
  scottish_partnership: "Scottish partnerships",
  sole_trader: "sole traders",
  charity: "charities",
  registered_society: "registered societies",
  public_body: "public bodies",
  overseas: "overseas companies",
  unlimited: "unlimited companies",
  unincorporated: "unincorporated bodies",
  other_corporate: "other incorporated bodies",
  unknown: "companies whose type we cannot tell",
};

const STATUS_PLAIN: Record<string, string> = {
  active: "active",
  dormant: "dormant",
  dissolved: "dissolved",
  insolvent: "insolvent",
  strike_off_proposed: "struck-off",
  other: "other-status",
  unknown: "unknown-status",
};

function joinPlain(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function entityPhrases(codes: string[]): string[] {
  let rest = codes.filter((code) => !(code === "scottish_partnership" && codes.includes("partnership")));
  rest = rest.filter((code) => !((code === "guarantee" || code === "cic") && codes.includes("ltd")));
  const phrases: string[] = [];
  if (["ltd", "plc", "llp"].every((code) => rest.includes(code))) {
    phrases.push("limited companies and LLPs");
    rest = rest.filter((code) => !["ltd", "plc", "llp"].includes(code));
  }
  for (const code of rest) phrases.push(ENTITY_PLAIN[code] || "other kinds of company");
  return phrases;
}

/** Plain lines for the client draft panel. Nothing when there is no filter. No codes. */
export function companyFilterClientLines(settings: unknown): string[] {
  const filter = storedCompanyFilter(settings);
  if (!filter) return [];
  const list = (key: CompanyFilterListKey) => (filter[key] as string[] | undefined) ?? [];
  const lines: string[] = [];
  const only = list("entity_types");
  if (only.length) lines.push(`We only look at ${joinPlain(entityPhrases(only))}`);
  const leaveOut = list("exclude_entity_types");
  if (leaveOut.length) lines.push(`We leave out ${joinPlain(entityPhrases(leaveOut))}`);
  const statusOnly = list("company_status");
  if (statusOnly.length) lines.push(`We only look at ${joinPlain(statusOnly.map((code) => STATUS_PLAIN[code] || "other-status"))} companies`);
  const statusOut = list("exclude_company_status");
  if (statusOut.length) lines.push(`We leave out ${joinPlain(statusOut.map((code) => STATUS_PLAIN[code] || "other-status"))} companies`);
  return lines;
}

/** Staff row value: what the filter does, or that there is none. Reuses the admin panel's readback and labels. */
export function companyFilterStaffValue(value: unknown, labels?: FilterLabels): string {
  const stored = storedCompanyFilter(value);
  const parsed = stored ? parseFilterValue(stored) : null;
  if (!parsed) return NO_COMPANY_FILTER_ROW;
  const lines = describeFilter(parsed, labels);
  // The default email setting is not a filter, so its line is left off.
  return (parsed.emailPolicy === "show_all" ? lines.slice(0, -1) : lines).join(". ");
}

const FILTER_SOURCES: FilterSource[] = ["adjusted", "pipeline", "pipeline_rules", "client", "default"];

export type ContextCompanyFilter = {
  /** Only the lists that hold something. Null when nothing is filtered. */
  filter: Record<string, unknown> | null;
  source: FilterSource | null;
  /** Where it was read: effective (0190) or the stored explicit settings. */
  from: "effective" | "explicit" | null;
};

/**
 * The company filter in force for a lead pipeline. Since 0190, sales.scout_get_context sends it in
 * pipeline_settings.effective.company_filter with its source; before that only explicit (the stored
 * settings) holds it, so explicit is the fallback. The same reader works on a client_pipeline_settings row.
 */
export function contextCompanyFilter(pipelineSettings: unknown): ContextCompanyFilter {
  const row = asRecord(pipelineSettings);
  const effective = asRecord(asRecord(row?.effective)?.company_filter);
  if (effective) {
    const raw = typeof effective.source === "string" ? effective.source.trim() : "";
    const source = FILTER_SOURCES.find((item) => item === raw) ?? null;
    const filter = source === "default" ? null : storedCompanyFilter(effective);
    return { filter, source: filter ? source ?? "pipeline" : source, from: "effective" };
  }
  const stored = storedCompanyFilter(asRecord(row?.explicit)?.company_filter);
  return stored ? { filter: stored, source: "pipeline", from: "explicit" } : { filter: null, source: null, from: null };
}

/** Plain staff words for where a filter comes from. */
export function companyFilterSourceLine(source: FilterSource | null): string | null {
  return source ? SOURCE_LABELS[source] : null;
}
