import { SALES_PIPELINE_RPC, SALES_PIPELINE_RPC_ENABLED, STAFF_LIST_SPEC_KEYS } from "@/lib/scout/v2/pipeline-settings";
import { isMissingSequenceRpc } from "@/lib/sequences/model";
import type { RpcClient } from "@/lib/scout/v2/vocabulary";

const ENTITY_ALIASES: Record<string, string> = {
  ltd: "ltd",
  limited: "ltd",
  llp: "llp",
  plc: "plc",
};

const SIC_CAP = 25;

export type ListSpecResult = {
  spec: Record<string, unknown>;
  issues: string[];
  usable: boolean;
};

export type ListSpecCheck = {
  usable: boolean;
  problems: string[];
  unknownRegions: string[];
  source: "sales.list_spec_validate" | "typescript";
};

const logged = new Set<string>();

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function logFallback() {
  if (logged.has("list_spec_validate")) return;
  logged.add("list_spec_validate");
  console.error("sales.list_spec_validate is not available; using the portal list check.");
}

function digits(value: string): string {
  return /^\d{2,5}$/.test(value) ? value : "";
}

function sicList(value: unknown, issues: string[]): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const raw = typeof item === "number" && Number.isInteger(item) ? String(item) : typeof item === "string" ? item.trim() : "";
    const code = digits(raw);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    out.push(code);
  }
  if (out.length > SIC_CAP) {
    issues.push("Sector codes are capped at 25.");
    return out.slice(0, SIC_CAP);
  }
  return out;
}

function postcodeAreas(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const area = item.trim().toUpperCase();
    if (!/^[A-Z]{1,2}$/.test(area) || seen.has(area)) continue;
    seen.add(area);
    out.push(area);
  }
  return out;
}

function words(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const text = item.trim();
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

function entityTypes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const alias = ENTITY_ALIASES[item.trim().toLowerCase().replace(/\./g, "")];
    if (!alias || seen.has(alias)) continue;
    seen.add(alias);
    out.push(alias);
  }
  return out;
}

function nonNegative(value: unknown): number | null | undefined {
  if (value == null || value === "") return value == null ? null : undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return value;
}

function whole(value: unknown): number | null | undefined {
  const number = nonNegative(value);
  if (number == null) return number;
  if (!Number.isInteger(number)) return undefined;
  return number;
}

function exclusions(value: unknown): Array<{ name: string }> {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: Array<{ name: string }> = [];
  for (const item of value) {
    const row = record(item);
    const name = typeof row?.name === "string" ? row.name.trim() : "";
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push({ name });
  }
  return out;
}

/**
 * Soft normalisation. Empty sector codes are an issue, not a block.
 * Tier and discovery keys are removed.
 */
export function normaliseListSpec(value: unknown): ListSpecResult {
  const issues: string[] = [];
  const row = record(value);
  if (!row) {
    issues.push("The target list has no sector codes, so it cannot start.");
    return { spec: { sic_prefixes: [] }, issues, usable: false };
  }
  let strippedStaff = false;
  for (const key of Object.keys(row)) {
    if ((STAFF_LIST_SPEC_KEYS as readonly string[]).includes(key)) strippedStaff = true;
  }
  if (strippedStaff) issues.push("Tier and discovery keys are set by staff; removed.");

  const spec: Record<string, unknown> = {};
  const sic = sicList(row.sic_prefixes, issues);
  spec.sic_prefixes = sic;
  if ("postcode_areas" in row) spec.postcode_areas = postcodeAreas(row.postcode_areas);
  if ("regions" in row) spec.regions = words(row.regions);
  if ("entity_types" in row) spec.entity_types = entityTypes(row.entity_types);
  if ("min_company_age_years" in row) {
    const age = nonNegative(row.min_company_age_years);
    if (age !== undefined) spec.min_company_age_years = age;
  }
  if ("min_staff" in row) {
    const staff = whole(row.min_staff);
    if (staff !== undefined) spec.min_staff = staff;
  }
  if ("max_staff" in row) {
    const staff = whole(row.max_staff);
    if (staff !== undefined) spec.max_staff = staff;
  }
  if ("exclusions" in row) spec.exclusions = exclusions(row.exclusions);
  if (sic.length === 0) issues.push("The target list has no sector codes, so it cannot start.");
  return { spec, issues, usable: sic.length > 0 };
}

function sameSet(left: unknown, right: unknown, upper = false): boolean {
  const list = (value: unknown) => {
    if (!Array.isArray(value)) return [];
    return value.flatMap((item) => {
      if (typeof item === "number" && Number.isInteger(item)) return [String(item)];
      if (typeof item !== "string") return [];
      const text = item.trim();
      return text ? [upper ? text.toUpperCase() : text.toLowerCase()] : [];
    }).sort();
  };
  const a = list(left);
  const b = list(right);
  if (a.length === 0 || b.length === 0) return true;
  return a.join("\n") === b.join("\n");
}

function codesIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value === "string") return value.match(/\d{2,5}/g) ?? [];
  return [];
}

/**
 * The target list is the copy that is kept. A watchlist audience is updated to match it,
 * so the two records are not left disagreeing for Scout to narrate.
 */
export function syncWatchlistAudience(sequence: { settings?: unknown; steps?: unknown }): void {
  const settings = record(sequence.settings);
  const spec = record(record(settings?.qualification_rules)?.list_spec);
  const steps = Array.isArray(sequence.steps) ? sequence.steps : [];
  if (!spec) return;
  for (const step of steps) {
    const row = record(step);
    if (!row || row.type !== "watchlist") continue;
    const internal = record(row.internal) ?? {};
    const audience = { ...(record(internal.audience) ?? {}) };
    for (const key of ["sic_prefixes", "postcode_areas", "regions", "entity_types"] as const) {
      if (key in spec) audience[key] = spec[key];
    }
    row.internal = { ...internal, audience };
  }
}

function named(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];
}

/**
 * Drop areas the checker does not recognise. If that would leave no area,
 * put the last accepted area back.
 */
export function withoutUnknownRegions(
  spec: Record<string, unknown>,
  unknownRegions: string[],
  previous: Record<string, unknown> | null,
): Record<string, unknown> {
  const unknown = new Set(unknownRegions.map((item) => item.trim().toLowerCase()).filter(Boolean));
  if (unknown.size === 0) return spec;
  const next = { ...spec };
  const keep = (value: unknown) => named(value).filter((item) => !unknown.has(item.trim().toLowerCase()));
  const restore = (key: "regions" | "postcode_areas", kept: string[]) => {
    const prior = named(previous?.[key]);
    next[key] = kept.length === 0 && prior.length > 0 ? prior : kept;
  };
  if (Array.isArray(next.regions) || named(previous?.regions).length > 0) restore("regions", Array.isArray(next.regions) ? keep(next.regions) : named(next.regions));
  if (Array.isArray(next.postcode_areas)) restore("postcode_areas", keep(next.postcode_areas));
  return next;
}

/** Soft issue when an audience-led watchlist and the target list disagree. */
export function audienceAgreementIssue(sequence: { settings?: unknown; steps?: unknown }): string | null {
  const settings = record(sequence.settings);
  const start = settings?.start_mode;
  const steps = Array.isArray(sequence.steps) ? sequence.steps : [];
  const watch = steps.map(record).find((step) => step?.type === "watchlist");
  if (start !== "audience_led" && !watch) return null;
  const spec = record(record(settings?.qualification_rules)?.list_spec);
  const audience = record(record(watch?.internal)?.audience);
  if (!spec || !audience) return null;
  const sicOk = sameSet(spec.sic_prefixes, audience.sic_prefixes ?? codesIn(audience.industry));
  const areaOk = sameSet(spec.postcode_areas, audience.postcode_areas, true);
  const regionOk = sameSet(spec.regions, audience.regions);
  const entityOk = sameSet(spec.entity_types, audience.entity_types);
  if (sicOk && areaOk && regionOk && entityOk) return null;
  return "The watchlist and the target list disagree on sector codes, areas, or company types.";
}

function stringProblems(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => (typeof item === "string" && item.trim() ? [item.trim()] : []));
}

export function listSpecCheckFromPayload(data: unknown): Omit<ListSpecCheck, "source"> | null {
  const row = record(data);
  if (!row || typeof row.usable !== "boolean") return null;
  return {
    usable: row.usable,
    problems: stringProblems(row.problems),
    unknownRegions: stringProblems(row.unknown_regions ?? row.unknownRegions),
  };
}

/**
 * Calls sales.list_spec_validate when it exists.
 * Until then, the TypeScript normalisation result is the check.
 */
export async function validateListSpec(
  supabase: RpcClient | null,
  spec: Record<string, unknown>,
  typescript: { usable: boolean; problems: string[] },
): Promise<ListSpecCheck> {
  const fallback: ListSpecCheck = {
    usable: typescript.usable,
    problems: typescript.problems,
    unknownRegions: [],
    source: "typescript",
  };
  if (!SALES_PIPELINE_RPC_ENABLED || !supabase) return fallback;
  try {
    const { data, error } = await supabase.schema("sales").rpc(SALES_PIPELINE_RPC.listSpecValidate, { p_spec: spec });
    if (error) {
      if (isMissingSequenceRpc(error.code, error.message)) logFallback();
      else logFallback();
      return fallback;
    }
    const parsed = listSpecCheckFromPayload(data);
    if (!parsed) {
      logFallback();
      return fallback;
    }
    return { ...parsed, source: "sales.list_spec_validate" };
  } catch {
    logFallback();
    return fallback;
  }
}
