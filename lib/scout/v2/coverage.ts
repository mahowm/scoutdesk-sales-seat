import type { FilterLabels } from "@/lib/admin/company-filter";
import { companyFilterSourceLine, companyFilterStaffValue, contextCompanyFilter } from "@/lib/scout/v2/company-filter";
import { SALES_PIPELINE_RPC, SALES_PIPELINE_RPC_ENABLED } from "@/lib/scout/v2/pipeline-settings";
import { isMissingSequenceRpc } from "@/lib/sequences/model";
import type { RpcClient } from "@/lib/scout/v2/vocabulary";

export type SourceKind = "directory" | "custom" | "provider";

export type StepSource = {
  kind: SourceKind;
  code?: string;
  connectionStatus?: string | null;
};

export type CoverageStep = {
  key: string;
  clientLabel: string;
  lane: string;
  type: string;
  role: string | null;
  sources: StepSource[];
};

export type CoverageInput = {
  startMode: string;
  watchlistAction: string | null;
  listSpecUsable: boolean;
  steps: CoverageStep[];
  now?: string;
};

export type UncoveredStep = {
  key: string;
  client_label: string;
  reason: "not_connected" | "building" | "broken" | "custom_source" | "no_source";
};

export type ThinCoverage = {
  thin: boolean;
  level: "good" | "thin" | "none";
  list_spec_usable: boolean;
  fallback: "target_list" | "none";
  uncovered_steps: UncoveredStep[];
  computed_at: string;
};

const START_ROLES = new Set(["main", "monitor", "confirming", "optional"]);
const logged = new Set<string>();

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function logFallback() {
  if (logged.has("version_source_coverage")) return;
  logged.add("version_source_coverage");
  console.error("sales.version_source_coverage is not available; coverage stays hidden until it is.");
}

function mappedStatus(status: string): UncoveredStep["reason"] | "connected" {
  const value = status.trim().toLowerCase();
  if (value === "connected") return "connected";
  if (value === "building") return "building";
  if (value === "broken") return "broken";
  if (value === "retired" || value === "not_connected" || value === "not connected") return "not_connected";
  return "not_connected";
}

function reasonRank(reason: UncoveredStep["reason"]): number {
  if (reason === "broken") return 4;
  if (reason === "building") return 3;
  if (reason === "not_connected") return 2;
  if (reason === "custom_source") return 1;
  return 0;
}

export function stepCoverage(step: CoverageStep, listSpecUsable: boolean): { covered: boolean; reason: UncoveredStep["reason"] } {
  if (step.type === "watchlist") {
    return listSpecUsable ? { covered: true, reason: "no_source" } : { covered: false, reason: "no_source" };
  }
  let best: UncoveredStep["reason"] = "no_source";
  let sawDirectory = false;
  let sawCustom = false;
  for (const source of step.sources) {
    if (source.kind === "provider") continue;
    if (source.kind === "custom") {
      sawCustom = true;
      continue;
    }
    sawDirectory = true;
    const status = source.connectionStatus ? mappedStatus(source.connectionStatus) : "not_connected";
    if (status === "connected") return { covered: true, reason: "no_source" };
    if (reasonRank(status) > reasonRank(best)) best = status;
  }
  if (!sawDirectory && sawCustom) return { covered: false, reason: "custom_source" };
  if (!sawDirectory) return { covered: false, reason: "no_source" };
  return { covered: false, reason: best };
}

function isSuppressor(step: CoverageStep): boolean {
  return step.role === "suppressor" || step.key === "x_insolvency";
}

function isStart(step: CoverageStep, startMode: string): boolean {
  if (isSuppressor(step)) return false;
  if (step.type === "watchlist" && startMode === "audience_led") return true;
  return step.type === "signal" && step.lane === "buying_moments" && !!step.role && START_ROLES.has(step.role);
}

function directoryStatusKnown(step: CoverageStep): boolean {
  if (step.type === "watchlist") return true;
  return step.sources.every((source) => source.kind !== "directory" || !!source.connectionStatus);
}

/**
 * Pure coverage figure. Suppressor steps and provider sources do not count.
 * Retired and broken are not connected. known is false when a start step's
 * directory source has no status, so the caller can hide the banner.
 */
export function computeThinCoverage(input: CoverageInput): ThinCoverage & { known: boolean } {
  const starts = input.steps.filter((step) => isStart(step, input.startMode));
  const known = starts.every(directoryStatusKnown);
  const judged = starts.map((step) => ({ step, ...stepCoverage(step, input.listSpecUsable) }));
  const anyCovered = judged.some((item) => item.covered);
  let good = false;
  if (input.startMode === "audience_led") {
    const watch = judged.find((item) => item.step.type === "watchlist");
    const monitorCovered = judged.some((item) => item.step.role === "monitor" && item.covered);
    good = anyCovered && !!watch?.covered && (monitorCovered || input.watchlistAction === "enrich_now");
  } else {
    const main = judged.find((item) => item.step.role === "main" && item.step.type === "signal");
    good = anyCovered && !!main?.covered;
  }
  const level: ThinCoverage["level"] = good ? "good" : input.listSpecUsable ? "thin" : "none";
  const uncovered = judged.filter((item) => !item.covered).map((item) => ({
    key: item.step.key,
    client_label: item.step.clientLabel || item.step.key,
    reason: item.reason,
  }));
  return {
    thin: level !== "good",
    level,
    list_spec_usable: input.listSpecUsable,
    fallback: level === "thin" ? "target_list" : "none",
    uncovered_steps: uncovered,
    computed_at: input.now || new Date().toISOString(),
    known,
  };
}

function inheritStatus(codes: string[], status: string | null, kind: SourceKind): StepSource[] {
  return codes.map((code) => ({ kind, code, connectionStatus: status }));
}

/** Handoff step or a version_source_coverage step, shaped for the pure function. */
export function coverageStepFrom(value: unknown): CoverageStep | null {
  const row = record(value);
  if (!row) return null;
  const internal = record(row.internal);
  const role = (text(row.role) || text(internal?.role) || "").toLowerCase() || null;
  const type = (text(row.type) || text(row.step_type)).toLowerCase();
  const inherited = (text(row.connection_status) || text(internal?.connection_status) || "").toLowerCase() || null;
  const sources: StepSource[] = [];
  if (Array.isArray(row.sources)) {
    for (const item of row.sources) {
      const source = record(item);
      if (!source) continue;
      const kindText = (text(source.source_kind) || text(source.kind)).toLowerCase();
      const kind: SourceKind = kindText === "custom" ? "custom" : kindText === "provider" ? "provider" : "directory";
      const status = text(source.connection_status) || text(source.connectionStatus) || (kind === "directory" ? inherited || "" : "");
      sources.push({
        kind,
        code: text(source.code) || text(source.provider) || undefined,
        connectionStatus: status || null,
      });
    }
  }
  const codes = [
    ...(Array.isArray(internal?.directory_codes) ? internal.directory_codes : []),
    ...(text(internal?.directory_code) ? [internal?.directory_code] : []),
  ].filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  if (sources.length === 0 && codes.length > 0) sources.push(...inheritStatus(codes, inherited, "directory"));
  if (sources.length === 0 && inherited) sources.push({ kind: "directory", connectionStatus: inherited });
  const custom = Array.isArray(internal?.custom_sources) ? internal.custom_sources : internal?.custom_source ? [internal.custom_source] : [];
  for (const item of custom) {
    const customRow = record(item);
    sources.push({ kind: "custom", code: text(customRow?.name) || undefined, connectionStatus: null });
  }
  const providers = Array.isArray(internal?.providers) ? internal.providers : [];
  for (const item of providers) {
    if (typeof item === "string" && item.trim()) sources.push({ kind: "provider", code: item.trim().toLowerCase(), connectionStatus: null });
  }
  return {
    key: text(row.key),
    clientLabel: text(row.client_label) || text(row.clientLabel),
    lane: (text(row.lane) || "buying_moments").toLowerCase(),
    type,
    role,
    sources,
  };
}

export function coverageFromSequence(
  sequence: { settings?: unknown; steps?: unknown },
  options?: { listSpecUsable?: boolean; now?: string },
): ThinCoverage | null {
  const settings = record(sequence.settings) ?? {};
  const spec = record(record(settings.qualification_rules)?.list_spec);
  const prefixes = Array.isArray(spec?.sic_prefixes) ? spec.sic_prefixes.filter((item) => typeof item === "string" && item.trim()) : [];
  const listSpecUsable = options?.listSpecUsable ?? prefixes.length > 0;
  const steps = (Array.isArray(sequence.steps) ? sequence.steps : []).flatMap((step) => {
    const shaped = coverageStepFrom(step);
    return shaped ? [shaped] : [];
  });
  const result = computeThinCoverage({
    startMode: text(settings.start_mode) || "event_led",
    watchlistAction: text(settings.watchlist_action) || null,
    listSpecUsable,
    steps,
    now: options?.now,
  });
  if (!result.known) return null;
  const { known, ...stored } = result;
  void known;
  return stored;
}

export function withCoverageSnapshot<T extends { internal_settings?: unknown; settings?: unknown; steps?: unknown }>(
  sequence: T,
  options?: { listSpecUsable?: boolean; now?: string },
): T {
  const coverage = coverageFromSequence(sequence, options);
  const internal = { ...(record(sequence.internal_settings) ?? {}) };
  if (!coverage) delete internal.thin_coverage;
  else internal.thin_coverage = coverage;
  return { ...sequence, internal_settings: internal };
}

export function readStoredCoverage(version: unknown): ThinCoverage | null {
  const row = record(version);
  // review_version nests it at internal.internal_settings; the top-level field is an older shape.
  const internal = record(record(row?.internal)?.internal_settings) ?? record(row?.internal_settings);
  const snap = record(internal?.thin_coverage) ?? record(row?.thin_coverage);
  if (!snap) return null;
  if (snap.level !== "good" && snap.level !== "thin" && snap.level !== "none") return null;
  const reasons = ["not_connected", "building", "broken", "custom_source", "no_source"] as const;
  const uncovered = Array.isArray(snap.uncovered_steps) ? snap.uncovered_steps.flatMap((item) => {
    const step = record(item);
    if (!step) return [];
    const reason = reasons.find((allowed) => allowed === text(step.reason));
    if (!reason) return [];
    return [{ key: text(step.key), client_label: text(step.client_label), reason }];
  }) : [];
  return {
    thin: snap.level !== "good",
    level: snap.level,
    list_spec_usable: snap.list_spec_usable !== false,
    fallback: snap.fallback === "target_list" ? "target_list" : "none",
    uncovered_steps: uncovered,
    computed_at: text(snap.computed_at),
  };
}

function weakReason(step: Record<string, unknown>): UncoveredStep["reason"] {
  const sources = Array.isArray(step.sources) ? step.sources : [];
  let custom = false;
  let broken = false;
  let building = false;
  for (const item of sources) {
    const source = record(item);
    if (!source) continue;
    const kind = text(source.source_kind).toLowerCase();
    const status = text(source.connection_status).toLowerCase();
    const rating = text(source.rating).toLowerCase();
    if (kind === "custom") custom = true;
    if (status === "broken" || rating === "broken") broken = true;
    if (status === "building") building = true;
  }
  if (broken) return "broken";
  if (building) return "building";
  if (custom && sources.length === 1) return "custom_source";
  if (!sources.length) return "no_source";
  return "not_connected";
}

/** Uses the rating sales.version_source_coverage already computed. */
function coverageFromRpc(data: unknown): ThinCoverage | null {
  const row = record(data);
  if (!row) return null;
  if (row.level !== "good" && row.level !== "thin" && row.level !== "none") return readStoredCoverage({ thin_coverage: row });
  const uncovered = (Array.isArray(row.steps) ? row.steps : []).flatMap((item) => {
    const step = record(item);
    if (!step) return [];
    const rating = text(step.rating).toLowerCase();
    if (rating !== "thin" && rating !== "none") return [];
    return [{
      key: text(step.key) || text(step.step_key),
      client_label: text(step.client_label) || text(step.key) || text(step.step_key),
      reason: weakReason(step),
    }];
  });
  const usable = row.list_spec_usable === true;
  return {
    thin: row.level !== "good",
    level: row.level,
    list_spec_usable: usable,
    fallback: row.fallback === "target_list" || (row.fallback == null && usable) ? "target_list" : "none",
    uncovered_steps: uncovered,
    computed_at: text(row.computed_at),
  };
}

/** Staff read. Unknown hides the banner. Never called with a service-role key. */
export async function loadVersionSourceCoverage(supabase: RpcClient, versionId: string): Promise<ThinCoverage | "unknown"> {
  if (!SALES_PIPELINE_RPC_ENABLED || !versionId) return "unknown";
  try {
    const { data, error } = await supabase.schema("sales").rpc(SALES_PIPELINE_RPC.versionSourceCoverage, { p_version_id: versionId });
    if (error) {
      logFallback();
      return "unknown";
    }
    return coverageFromRpc(data) ?? "unknown";
  } catch {
    logFallback();
    return "unknown";
  }
}

const REASON_LABEL: Record<UncoveredStep["reason"], string> = {
  not_connected: "not connected",
  building: "building",
  broken: "broken",
  custom_source: "custom source",
  no_source: "no source",
};

export function coverageBannerText(coverage: ThinCoverage, listCodes: string[] = []): { tone: "good" | "warn" | "danger"; text: string } {
  if (coverage.level === "good") return { tone: "good", text: "Coverage OK" };
  if (coverage.level === "none") {
    const codes = listCodes.length ? ` (sector codes ${listCodes.join(", ")})` : "";
    // The engine rates "none" when no step has a connected source. If the target list can start leads, say so.
    if (coverage.list_spec_usable && coverage.fallback === "target_list") {
      return {
        tone: "warn",
        text: `No buying moment is connected yet. Leads start from the target list${codes} only, until one is.`,
      };
    }
    if (listCodes.length) {
      return {
        tone: "danger",
        text: `No coverage. No buying moment is connected, and the target list${codes} is not being used to start leads. Nothing will reach this lead pipeline until a connector is fixed or the list is switched on.`,
      };
    }
    return {
      tone: "danger",
      text: "No coverage. The target list has no sector codes and no buying moment is connected. Nothing will reach this lead pipeline until the list or a connector is fixed.",
    };
  }
  const list = coverage.uncovered_steps
    .map((step) => `${step.client_label || step.key} (${REASON_LABEL[step.reason]})`)
    .join(", ");
  const who = list ? ` The buying moments below are not connected yet: ${list}.` : "";
  return {
    tone: "warn",
    text: `Thin coverage.${who} Leads can start from the target list only.`,
  };
}

export function staffCoverageBanner(input: {
  live: ThinCoverage | "unknown" | null;
  snapshot: ThinCoverage | null;
  scoutNote?: string | null;
  insolvencySourcesActive?: boolean;
  /** The target list's sector codes, so the banner never says there are none when there are. */
  listCodes?: string[];
  /** The saved match setting. A Scout note that says events only is dropped when the setting is something else. */
  matchStrictness?: string | null;
}): null | {
  tone: "good" | "warn" | "danger";
  text: string;
  note: string | null;
  snapshotNote: string | null;
} {
  const liveFigure = input.live && input.live !== "unknown" ? input.live : null;
  const figure = liveFigure ?? input.snapshot;
  if (!figure) return null;
  const banner = coverageBannerText(figure, input.listCodes ?? []);
  let snapshotNote: string | null = null;
  if (liveFigure && input.snapshot && liveFigure.level !== input.snapshot.level) {
    const when = input.snapshot.computed_at
      ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(new Date(input.snapshot.computed_at))
      : "the save";
    snapshotNote = `When this was saved (${when}) the figure was ${input.snapshot.level}.`;
  }
  const inactive = input.insolvencySourcesActive === false ? "Insolvency sources are not yet active. They are not connected." : "";
  const scout = text(input.scoutNote);
  const stale = /events[_ ]only/i.test(scout) && !!input.matchStrictness && input.matchStrictness !== "events_only";
  const note = [scout && !stale ? `Scout's note when it saved this: ${scout}` : "", inactive].filter(Boolean).join(" ") || null;
  return { ...banner, note, snapshotNote };
}

export function queueCoverageBadge(value: unknown): "Thin coverage" | "No coverage" | null {
  const row = record(value);
  const direct = readStoredCoverage(row) ?? readStoredCoverage(record(row?.version));
  if (!direct) return null;
  if (direct.level === "thin") return "Thin coverage";
  if (direct.level === "none") return "No coverage";
  return null;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim()) : [];
}

export function targetListReadback(spec: unknown): string[] {
  const row = record(spec);
  if (!row) return [];
  const lines: string[] = [];
  const sic = stringList(row.sic_prefixes);
  lines.push(sic.length ? `Sector codes: ${sic.join(", ")}` : "Sector codes: none");
  const areas = stringList(row.postcode_areas);
  const regions = stringList(row.regions);
  if (areas.length) lines.push(`Areas: ${areas.join(", ")}`);
  else if (regions.length) lines.push(`Areas: ${regions.join(", ")}`);
  else lines.push("Areas: all of the UK");
  const types = stringList(row.entity_types);
  if (types.length) lines.push(`Company types: ${types.join(", ")}`);
  if (typeof row.min_company_age_years === "number") lines.push(`Age: ${row.min_company_age_years} years or more`);
  const min = typeof row.min_staff === "number" ? row.min_staff : null;
  const max = typeof row.max_staff === "number" ? row.max_staff : null;
  if (min != null && max != null) lines.push(`Size: ${min} to ${max} staff`);
  else if (min != null) lines.push(`Size: at least ${min} staff`);
  else if (max != null) lines.push(`Size: at most ${max} staff`);
  const names = (Array.isArray(row.exclusions) ? row.exclusions : []).flatMap((item) => {
    const name = text(record(item)?.name);
    return name ? [name] : [];
  });
  if (names.length) lines.push(`Leave out: ${names.join(", ")}`);
  return lines;
}

export type StaffChoiceRow = { label: string; value: string; flag: string | null };

function companyFilterRow(pipeline: Record<string, unknown>, options: { effective?: unknown; labels?: FilterLabels }): StaffChoiceRow {
  const read = contextCompanyFilter({
    ...(record(options.effective) ? { effective: { company_filter: options.effective } } : {}),
    explicit: pipeline,
  });
  return {
    label: "Company filter",
    value: companyFilterStaffValue(read.filter, options.labels),
    flag: read.filter && read.from === "effective" ? companyFilterSourceLine(read.source) : null,
  };
}

/**
 * steps is optional. An x_insolvency step with no refuse_insolvent key reads as true.
 * options.effective is the engine's company filter with its source (0190), when the caller has it for this
 * version; otherwise the version's own stored company_filter is shown. options.labels are the engine's names.
 */
export function staffChoiceRows(
  settings: unknown,
  internal: unknown,
  steps?: unknown,
  options: { effective?: unknown; labels?: FilterLabels } = {},
): StaffChoiceRow[] {
  const pipeline = record(record(settings)?.pipeline_settings) ?? {};
  const bag = record(internal) ?? {};
  const defaults = Array.isArray(bag.defaults_applied) ? bag.defaults_applied.filter((item): item is string => typeof item === "string") : [];
  const match = typeof pipeline.match_strictness === "string" ? pipeline.match_strictness : "signals_only";
  const matchValue: Record<string, string> = {
    events_only: "Events only: only when something has happened",
    signals_only: "Signals only (default): fitting firms too, while the rest is set up",
    open: "Open: as many fitting firms as possible",
    strict: "Strict (staff only): wait until every step is ready",
  };
  const hasInsolvencyStep = Array.isArray(steps) && steps.some((step) => record(step)?.key === "x_insolvency");
  const insolvencyValue = pipeline.refuse_insolvent === false
    ? "Include companies in an insolvency process"
    : pipeline.refuse_insolvent === true || hasInsolvencyStep
      ? "Leave them out"
      : "Not left out (warning shown)";
  const staffFlag = bag.staff_strict_preserved === true || match === "strict" ? "Staff set this. A Scout draft cannot replace it." : null;
  return [
    {
      label: "Insolvency",
      value: insolvencyValue,
      flag: defaults.includes("refuse_insolvent") ? "Default applied" : null,
    },
    companyFilterRow(pipeline, options),
    {
      label: "How closely a lead must match",
      value: matchValue[match] || match,
      flag: [defaults.includes("match_strictness") ? "Default applied" : null, staffFlag].filter(Boolean).join(". ") || null,
    },
  ];
}
