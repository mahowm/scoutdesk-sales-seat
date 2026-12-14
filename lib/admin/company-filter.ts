import type { SupabaseClient } from "@supabase/supabase-js";
import { SequenceError } from "@/lib/sequences/api";

/**
 * Migration 0189: a lead pipeline can narrow the companies it works through a
 * company filter. Staff read it with sales.admin_company_filter and change it
 * with sales.admin_set_company_filter. Admin only.
 */

export type EmailPolicy = "show_all" | "corporate_only";

export type CompanyFilterValue = {
  entityTypes: string[];
  excludeEntityTypes: string[];
  companyStatus: string[];
  excludeCompanyStatus: string[];
  emailPolicy: EmailPolicy;
};

export type FilterSource = "adjusted" | "pipeline" | "pipeline_rules" | "client" | "default";

export type FilterOption = { value: string; label: string };

export type FilterAdjustment = {
  filter: CompanyFilterValue;
  setAt: string | null;
  setBy: string | null;
  reason: string | null;
};

export type CompanyFilterState = {
  ref: string | null;
  effective: CompanyFilterValue;
  source: FilterSource;
  setAt: string | null;
  setBy: string | null;
  reason: string | null;
  /** The filter the lead pipeline itself carries, when it has one. */
  pipelineValue: CompanyFilterValue | null;
  adjustment: FilterAdjustment | null;
  entityOptions: FilterOption[];
  statusOptions: FilterOption[];
  emailOptions: FilterOption[];
};

/** Labels for describing a filter. Every list is optional; the plain names below fill any gap. */
export type FilterLabels = Partial<Pick<CompanyFilterState, "entityOptions" | "statusOptions" | "emailOptions">>;

export type FilterScope = { sequenceId: string } | { clientId: string };

/** Plain names for company kinds. Matches core.entity_type_label; the vocabulary itself sends codes only. */
export const ENTITY_LABELS: Record<string, string> = {
  ltd: "Private limited company",
  guarantee: "Company limited by guarantee",
  cic: "Community interest company",
  plc: "Public limited company",
  llp: "Limited liability partnership",
  partnership: "Partnership",
  scottish_partnership: "Scottish partnership",
  sole_trader: "Sole trader",
  charity: "Charitable incorporated organisation",
  registered_society: "Registered society",
  public_body: "Public body",
  overseas: "Overseas company",
  unlimited: "Private unlimited company",
  unincorporated: "Unincorporated body",
  other_corporate: "Other incorporated body",
  unknown: "Company type not known",
};

export const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  dormant: "Dormant",
  dissolved: "Dissolved",
  insolvent: "Insolvent",
  strike_off_proposed: "Proposed for strike-off",
  other: "Another status",
  unknown: "Status not known",
};

/** Fallback names for the email setting, used when the read has no vocabulary_labels. */
export const EMAIL_POLICY_LABELS: Record<EmailPolicy, string> = {
  show_all: "Every address is shown, with a note where needed",
  corporate_only: "Limited companies and other corporate subscribers only",
};

export const SOURCE_LABELS: Record<FilterSource, string> = {
  adjusted: "Set by our team on the live lead pipeline",
  pipeline: "Set in the lead pipeline itself",
  pipeline_rules: "From the lead pipeline's own rules",
  client: "Set for this client's leads outside a lead pipeline",
  default: "No filter. Every company is found and flagged",
};

export const FILTER_FAMILIES_NOTE =
  "Private limited company also covers guarantee companies and community interest companies. Partnership also covers Scottish partnerships.";

const STATUS_PRESETS = {
  any: { companyStatus: [] as string[], excludeCompanyStatus: [] as string[] },
  active_only: { companyStatus: ["active"], excludeCompanyStatus: [] as string[] },
  open_only: { companyStatus: [] as string[], excludeCompanyStatus: ["dissolved", "insolvent", "strike_off_proposed"] },
} as const;

export type StatusMode = "any" | "active_only" | "open_only" | "custom";

export const STATUS_MODE_LABELS: Record<Exclude<StatusMode, "custom">, string> = {
  any: "Any status",
  active_only: "Active only",
  open_only: "Leave out dissolved, insolvent and strike-off",
};

export const EMPTY_FILTER: CompanyFilterValue = {
  entityTypes: [],
  excludeEntityTypes: [],
  companyStatus: [],
  excludeCompanyStatus: [],
  emailPolicy: "show_all",
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function list(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const entry = text(item);
    if (entry && !out.includes(entry)) out.push(entry);
  }
  return out;
}

export function parseFilterValue(value: unknown): CompanyFilterValue | null {
  const row = record(value);
  if (!row) return null;
  return {
    entityTypes: list(row.entity_types),
    excludeEntityTypes: list(row.exclude_entity_types),
    companyStatus: list(row.company_status),
    excludeCompanyStatus: list(row.exclude_company_status),
    emailPolicy: row.email_policy === "corporate_only" ? "corporate_only" : "show_all",
  };
}

/** Options from the vocabulary. A list of codes uses the plain names above; a list of {value,label} keeps the engine's label. */
export function vocabularyOptions(value: unknown, labels: Record<string, string>): FilterOption[] {
  if (!Array.isArray(value)) return [];
  const out: FilterOption[] = [];
  for (const item of value) {
    const row = record(item);
    const code = row ? text(row.value) ?? text(row.code) : text(item);
    if (!code || out.some((option) => option.value === code)) continue;
    const label = (row && text(row.label)) || labels[code] || tidy(code);
    out.push({ value: code, label });
  }
  return out;
}

function lowerFirst(value: string): string {
  return value ? value.charAt(0).toLowerCase() + value.slice(1) : value;
}

function tidy(code: string): string {
  const words = code.replace(/[_-]+/g, " ").trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
}

/**
 * Options for one list. Since 0190 sales.admin_company_filter sends vocabulary_labels ({value,label} pairs, the
 * engine's own names); vocabulary stays codes only. The labelled list wins; the codes with the plain names above
 * are the fallback, and a code the labels leave out is still offered.
 */
export function labelledOptions(labelled: unknown, codes: unknown, fallback: Record<string, string>): FilterOption[] {
  const fromLabels = vocabularyOptions(labelled, fallback);
  const fromCodes = vocabularyOptions(codes, fallback);
  if (!fromLabels.length) return fromCodes;
  return [...fromLabels, ...fromCodes.filter((option) => !fromLabels.some((item) => item.value === option.value))];
}

export function emailPolicyLabel(policy: EmailPolicy, options: FilterOption[] = []): string {
  return options.find((option) => option.value === policy)?.label ?? EMAIL_POLICY_LABELS[policy];
}

export function entityLabel(code: string, options: FilterOption[] = []): string {
  return options.find((option) => option.value === code)?.label ?? ENTITY_LABELS[code] ?? tidy(code);
}

export function statusLabel(code: string, options: FilterOption[] = []): string {
  return options.find((option) => option.value === code)?.label ?? STATUS_LABELS[code] ?? tidy(code);
}

const SOURCES: FilterSource[] = ["adjusted", "pipeline", "pipeline_rules", "client", "default"];

/** The read from sales.admin_company_filter, or null when it is not in the expected shape. */
export function parseCompanyFilter(data: unknown): CompanyFilterState | null {
  const row = record(data);
  const effectiveRow = record(row?.effective);
  const effective = parseFilterValue(effectiveRow);
  if (!row || !effectiveRow || !effective) return null;
  const rawSource = text(effectiveRow.source);
  const source = SOURCES.find((item) => item === rawSource) ?? "default";
  const vocab = record(row.vocabulary);
  const labels = record(row.vocabulary_labels);
  const emailOptions = labelledOptions(labels?.email_policy, vocab?.email_policy, EMAIL_POLICY_LABELS);
  const adjustmentRow = record(row.adjustment);
  const adjustmentFilter = parseFilterValue(adjustmentRow?.filter);
  return {
    ref: text(row.ref),
    effective,
    source,
    setAt: text(effectiveRow.set_at),
    setBy: text(effectiveRow.set_by),
    reason: text(effectiveRow.reason),
    pipelineValue: parseFilterValue(row.pipeline_value),
    adjustment: adjustmentRow && adjustmentFilter
      ? {
          filter: adjustmentFilter,
          setAt: text(adjustmentRow.set_at),
          setBy: text(adjustmentRow.set_by_label),
          reason: text(adjustmentRow.reason),
        }
      : null,
    entityOptions: labelledOptions(labels?.entity_types, vocab?.entity_types, ENTITY_LABELS),
    statusOptions: labelledOptions(labels?.company_status, vocab?.company_status, STATUS_LABELS),
    emailOptions: emailOptions.length
      ? emailOptions
      : (Object.keys(EMAIL_POLICY_LABELS) as EmailPolicy[]).map((value) => ({ value, label: EMAIL_POLICY_LABELS[value] })),
  };
}

/** Arguments for sales.admin_company_filter. A pipeline passes its id; a client-level row passes null and the client id. */
export function companyFilterReadArgs(scope: FilterScope): Record<string, unknown> {
  if ("sequenceId" in scope) return { p_sequence_id: scope.sequenceId };
  return { p_sequence_id: null, p_client_id: scope.clientId };
}

/** The filter object the setter takes. Only the five known keys are sent. */
export function filterPayload(value: CompanyFilterValue): Record<string, unknown> {
  return {
    entity_types: value.entityTypes,
    exclude_entity_types: value.excludeEntityTypes,
    company_status: value.companyStatus,
    exclude_company_status: value.excludeCompanyStatus,
    email_policy: value.emailPolicy,
  };
}

/** Arguments for sales.admin_set_company_filter. A null filter clears the adjustment. */
export function companyFilterSetArgs(input: { scope: FilterScope; filter: CompanyFilterValue | null; reason: string }): Record<string, unknown> {
  const base = {
    p_filter: input.filter ? filterPayload(input.filter) : null,
    p_reason: input.reason.trim(),
  };
  if ("sequenceId" in input.scope) return { p_sequence_id: input.scope.sequenceId, ...base };
  return { p_sequence_id: null, ...base, p_client_id: input.scope.clientId };
}

export function companyFilterReasonIssue(reason: string): string | null {
  return reason.trim().length >= 5 ? null : "Give a reason of at least 5 characters.";
}

export function companyFilterError(error: { code?: string | null; message?: string | null } | null | undefined): string {
  const code = error?.code ?? "";
  const message = (error?.message ?? "").toLowerCase();
  if (message.includes("p_reason")) return "Give a reason of at least 5 characters.";
  if (code === "42501" || /not authori[sz]ed|permission|aal2|mfa/.test(message)) return "Only staff with edit access can change this.";
  if (code === "P0002") return "That lead pipeline or client could not be found.";
  if (code === "55000" && message.includes("archived")) return "This lead pipeline is archived, so its company filter cannot change.";
  if (code === "55000") return "This lead pipeline has no live version yet. Set the filter in its draft instead.";
  if (code === "22023") return "That company filter could not be saved. Check the choices and try again.";
  return "That was not saved.";
}

export function statusModeOf(value: Pick<CompanyFilterValue, "companyStatus" | "excludeCompanyStatus">): StatusMode {
  const same = (a: string[], b: readonly string[]) => a.length === b.length && b.every((item) => a.includes(item));
  for (const mode of ["any", "active_only", "open_only"] as const) {
    const preset = STATUS_PRESETS[mode];
    if (same(value.companyStatus, preset.companyStatus) && same(value.excludeCompanyStatus, preset.excludeCompanyStatus)) return mode;
  }
  return "custom";
}

export function withStatusMode(value: CompanyFilterValue, mode: Exclude<StatusMode, "custom">): CompanyFilterValue {
  const preset = STATUS_PRESETS[mode];
  return { ...value, companyStatus: [...preset.companyStatus], excludeCompanyStatus: [...preset.excludeCompanyStatus] };
}

/** Toggle a company kind in the include list or the leave-out list. A kind is never in both. */
export function withEntityToggle(value: CompanyFilterValue, list: "include" | "exclude", code: string): CompanyFilterValue {
  const key = list === "include" ? "entityTypes" : "excludeEntityTypes";
  const other = list === "include" ? "excludeEntityTypes" : "entityTypes";
  const has = value[key].includes(code);
  return {
    ...value,
    [key]: has ? value[key].filter((item) => item !== code) : [...value[key], code],
    [other]: value[other].filter((item) => item !== code),
  };
}

export function sameFilter(a: CompanyFilterValue, b: CompanyFilterValue): boolean {
  const same = (x: string[], y: string[]) => x.length === y.length && x.every((item) => y.includes(item));
  return same(a.entityTypes, b.entityTypes)
    && same(a.excludeEntityTypes, b.excludeEntityTypes)
    && same(a.companyStatus, b.companyStatus)
    && same(a.excludeCompanyStatus, b.excludeCompanyStatus)
    && a.emailPolicy === b.emailPolicy;
}

/** Plain sentences for a filter, for the read-only lines. */
export function describeFilter(value: CompanyFilterValue, state?: FilterLabels): string[] {
  const kinds = (codes: string[]) => codes.map((code) => entityLabel(code, state?.entityOptions)).join(", ");
  const statuses = (codes: string[]) => codes.map((code) => statusLabel(code, state?.statusOptions)).join(", ");
  const lines: string[] = [];
  if (value.entityTypes.length) lines.push(`Only: ${kinds(value.entityTypes)}`);
  if (value.excludeEntityTypes.length) lines.push(`Leaves out: ${kinds(value.excludeEntityTypes)}`);
  if (value.companyStatus.length) lines.push(`Only status: ${statuses(value.companyStatus)}`);
  if (value.excludeCompanyStatus.length) lines.push(`Leaves out status: ${statuses(value.excludeCompanyStatus)}`);
  lines.push(`Emails: ${lowerFirst(emailPolicyLabel(value.emailPolicy, state?.emailOptions))}`);
  if (lines.length === 1) lines.unshift("Every kind of company and every status");
  return lines;
}

export async function loadCompanyFilter(supabase: SupabaseClient, scope: FilterScope): Promise<CompanyFilterState> {
  const { data, error } = await supabase.schema("sales").rpc("admin_company_filter", companyFilterReadArgs(scope));
  if (error) throw new SequenceError(error.code === "P0002" ? companyFilterError(error) : "The company filter could not be loaded.", error.code);
  const parsed = parseCompanyFilter(data);
  if (!parsed) throw new SequenceError("The company filter came back in a shape we do not recognise.");
  return parsed;
}

export async function saveCompanyFilter(
  supabase: SupabaseClient,
  input: { scope: FilterScope; filter: CompanyFilterValue | null; reason: string },
): Promise<unknown> {
  const issue = companyFilterReasonIssue(input.reason);
  if (issue) throw new SequenceError(issue, "22023");
  const { data, error } = await supabase.schema("sales").rpc("admin_set_company_filter", companyFilterSetArgs(input));
  if (error) throw new SequenceError(companyFilterError(error), error.code);
  return data;
}
