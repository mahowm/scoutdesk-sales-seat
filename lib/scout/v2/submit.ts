import type { HandoffSequence } from "@/lib/scout/handoff";
import { SCOUT_INTAKE_DEFAULT, SCOUT_INTAKE_MAX, wholeIntake } from "@/lib/sequences/intake";
import { audienceSizeIssue, withNormalisedAudienceSize } from "@/lib/scout/v2/audience-size";
import { audienceAgreementIssue, normaliseListSpec, syncWatchlistAudience } from "@/lib/scout/v2/list-spec";
import {
  DEFAULT_MATCH_STRICTNESS,
  INSOLVENCY_CLIENT_LABEL,
  INSOLVENCY_DIRECTORY_CODES,
  INSOLVENCY_STEP_KEY,
  SCOUT_MATCH_STRICTNESS,
  STAFF_LIST_SPEC_KEYS,
  strictFromScoutMessage,
} from "@/lib/scout/v2/pipeline-settings";
import { checkCompanyFilter, COMPANY_FILTER_FIELD } from "@/lib/scout/v2/company-filter";
import { clientSetupLine } from "@/lib/scout/v2/setup";
import type { ResolvedSignals } from "@/lib/scout/v2/signals";
import { withSuppressorRole } from "@/lib/scout/v2/suppressor";
import { fallbackVocabulary, laneError, roleError, stepTypeError, type SeqVocabulary } from "@/lib/scout/v2/vocabulary";

export { V2_STEP_TYPES } from "@/lib/scout/v2/vocabulary";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function submitCountIssue(count: number): string | null {
  if (count !== 1) return "Exactly one lead pipeline per call.";
  return null;
}

const START_MODES = new Set(["event_led", "audience_led"]);
const WATCHLIST_ACTIONS = new Set(["wait_for_signal", "enrich_now"]);
const SCOUT_MATCH = new Set<string>(SCOUT_MATCH_STRICTNESS);

export type AlignResult = {
  sequence: HandoffSequence;
  error: string | null;
  issues: string[];
  listSpecUsable: boolean;
};

export type AlignOptions = {
  vocabulary?: SeqVocabulary;
  /** Keys already stored on the session pipeline. They win over Scout's values. */
  explicitSettings?: Record<string, unknown> | null;
  /** Write the Gazette and Companies House stream codes only when this is true. */
  attachInsolvencySources?: boolean;
  /** Draft keeps a shown pipeline when a step type is unknown. Save rejects it. */
  mode?: "save" | "draft";
};

function rejected(sequence: HandoffSequence, error: string): AlignResult {
  return { sequence, error, issues: [], listSpecUsable: false };
}

function normaliseStep(step: unknown, sequence: HandoffSequence): unknown {
  const marked = withSuppressorRole(step, sequence);
  const row = asRecord(marked);
  if (!row) return marked;
  const next = { ...row };
  if (typeof next.type === "string") next.type = next.type.trim().toLowerCase();
  if (typeof next.lane === "string") next.lane = next.lane.trim().toLowerCase();
  const internal = asRecord(next.internal);
  if (internal && typeof internal.role === "string") next.internal = { ...internal, role: internal.role.trim().toLowerCase() };
  if (next.type === "watchlist") next.lane = "buying_moments";
  return next;
}

const INSOLVENCY_SOURCE_SET = new Set<string>(INSOLVENCY_DIRECTORY_CODES);

function insolvencyInternal(existing: Record<string, unknown> | null, attach: boolean): Record<string, unknown> {
  const internal: Record<string, unknown> = { ...(existing ?? {}), role: "suppressor" };
  const current = Array.isArray(internal.directory_codes)
    ? internal.directory_codes.filter((item): item is string => typeof item === "string")
    : [];
  if (attach) {
    internal.directory_codes = uniqueSourceList([...current, ...INSOLVENCY_DIRECTORY_CODES]);
  } else {
    const kept = current.filter((code) => !INSOLVENCY_SOURCE_SET.has(code));
    if (kept.length) internal.directory_codes = kept;
    else delete internal.directory_codes;
  }
  return internal;
}

function explicitRecord(value: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!value) return null;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if ((STAFF_LIST_SPEC_KEYS as readonly string[]).includes(key)) continue;
    out[key] = item;
  }
  return Object.keys(out).length ? out : null;
}

function stepRole(step: unknown): string {
  const row = asRecord(step);
  const internal = asRecord(row?.internal);
  const role = internal?.role ?? row?.role;
  return typeof role === "string" ? role.trim().toLowerCase() : "";
}

function stepKey(step: unknown): string {
  const key = asRecord(step)?.key;
  return typeof key === "string" ? key.trim() : "";
}

function isSignal(step: unknown): boolean {
  return asRecord(step)?.type === "signal";
}

function isSuppressor(step: unknown): boolean {
  return stepRole(step) === "suppressor" || stepKey(step) === INSOLVENCY_STEP_KEY;
}

/**
 * Shape scout_create_sequence accepts, plus the per-pipeline choices.
 * A bad value is rejected here so the model sees the reason instead of a raw 22023.
 */
export function alignHandoff(sequence: HandoffSequence, options: AlignOptions = {}): AlignResult {
  const vocabulary = options.vocabulary ?? fallbackVocabulary();
  const mode = options.mode ?? "save";
  const settings = { ...(asRecord(sequence.settings) ?? {}) };
  const start = settings.start_mode;
  if (start != null && start !== "" && !START_MODES.has(String(start))) {
    return rejected(sequence, "start_mode must be event_led or audience_led.");
  }
  const action = settings.watchlist_action;
  if (action != null && action !== "" && !WATCHLIST_ACTIONS.has(String(action))) {
    return rejected(sequence, "watchlist_action must be wait_for_signal or enrich_now.");
  }
  if (start !== "audience_led" && action) {
    return rejected(sequence, "watchlist_action is only for an audience-led lead pipeline.");
  }
  const issues: string[] = [];
  const explicit = explicitRecord(options.explicitSettings);
  const kept = (key: string) => explicit != null && Object.prototype.hasOwnProperty.call(explicit, key);
  const pipelineIn = asRecord(settings.pipeline_settings) ?? {};
  const defaults: string[] = [];
  // Nothing is left out by default (migration 0189). refuse_insolvent stays unset unless the client chose it.
  let refuse: boolean | undefined;
  if (kept("refuse_insolvent")) {
    if (typeof explicit?.refuse_insolvent === "boolean") refuse = explicit.refuse_insolvent;
  } else if (pipelineIn.refuse_insolvent == null || pipelineIn.refuse_insolvent === "") {
    refuse = undefined;
  } else if (typeof pipelineIn.refuse_insolvent !== "boolean") {
    return rejected(sequence, "refuse_insolvent must be true or false.");
  } else {
    refuse = pipelineIn.refuse_insolvent;
  }
  let companyFilter: Record<string, unknown> | null = null;
  if (!kept(COMPANY_FILTER_FIELD)) {
    const checked = checkCompanyFilter(pipelineIn.company_filter, vocabulary);
    if (checked.error) return rejected(sequence, checked.error);
    companyFilter = checked.filter;
  }
  let match: string = DEFAULT_MATCH_STRICTNESS;
  if (kept("match_strictness")) {
    match = String(explicit?.match_strictness);
  } else {
    const sentMatch = pipelineIn.match_strictness;
    const matchMissing = sentMatch == null || sentMatch === "";
    if (!matchMissing) {
      const value = String(sentMatch).trim().toLowerCase();
      if (value === "strict") return rejected(sequence, strictFromScoutMessage());
      if (!SCOUT_MATCH.has(value)) return rejected(sequence, "match_strictness must be events_only, signals_only or open.");
      match = value;
    } else {
      defaults.push("match_strictness");
    }
  }
  const pipelineSettings: Record<string, unknown> = {
    ...(refuse === undefined ? {} : { refuse_insolvent: refuse }),
    ...(companyFilter ? { [COMPANY_FILTER_FIELD]: companyFilter } : {}),
    match_strictness: match,
    ...(explicit ?? {}),
  };
  if (typeof pipelineSettings.refuse_insolvent === "boolean") refuse = pipelineSettings.refuse_insolvent;
  else delete pipelineSettings.refuse_insolvent;
  settings.pipeline_settings = pipelineSettings;
  const attachSources = options.attachInsolvencySources ?? vocabulary.insolvency_sources_active === true;

  const steps = Array.isArray(sequence.steps) ? sequence.steps.map((step) => withNormalisedAudienceSize(normaliseStep(step, sequence))) : [];
  const hard = mode !== "draft";
  for (const step of steps) {
    const row = asRecord(step);
    if (!row) continue;
    const type = typeof row.type === "string" ? row.type : "";
    if (type && !vocabulary.step_types.includes(type)) {
      const message = stepTypeError(type, vocabulary);
      if (hard) return rejected(sequence, message);
      issues.push(message);
    }
    const lane = typeof row.lane === "string" ? row.lane : "";
    if (lane && lane !== "suppressor" && !vocabulary.lanes.includes(lane)) {
      const message = laneError(lane, vocabulary);
      if (hard) return rejected(sequence, message);
      issues.push(message);
    }
    const sizeIssue = audienceSizeIssue(step);
    if (sizeIssue) {
      if (hard) return rejected(sequence, sizeIssue);
      issues.push(sizeIssue);
    }
    const role = stepRole(step);
    if (role && role !== "trigger" && !vocabulary.signal_roles.includes(role)) {
      const message = roleError(role, vocabulary);
      if (hard) return rejected(sequence, message);
      issues.push(message);
    }
  }
  const knownProviders = new Map(vocabulary.providers.map((item) => [item.code, item.engine_ready]));
  for (const step of steps) {
    const row = asRecord(step);
    const internal = asRecord(row?.internal);
    const names = Array.isArray(internal?.providers) ? internal.providers : [];
    for (const item of names) {
      if (typeof item !== "string" || !item.trim()) continue;
      const code = item.trim().toLowerCase();
      if (!knownProviders.has(code)) {
        issues.push(`Provider ${code} is not used. Use one of: ${[...knownProviders.keys()].join(", ")}.`);
      }
    }
  }

  const insolvencyAt = steps.findIndex((step) => stepKey(step) === INSOLVENCY_STEP_KEY);
  // An x_insolvency step with no refuse_insolvent key reads as true.
  if (refuse === undefined && insolvencyAt >= 0) {
    refuse = true;
    pipelineSettings.refuse_insolvent = true;
  }
  if (refuse === false && insolvencyAt >= 0) {
    return rejected(sequence, "Remove x_insolvency or set refuse_insolvent to true.");
  }
  if (refuse === true && insolvencyAt < 0) {
    steps.push({
      key: INSOLVENCY_STEP_KEY,
      lane: "buying_moments",
      type: "signal",
      role: "suppressor",
      client_label: INSOLVENCY_CLIENT_LABEL,
      internal: insolvencyInternal(null, attachSources),
    });
  }
  if (refuse === true && insolvencyAt >= 0) {
    const row = asRecord(steps[insolvencyAt]) ?? {};
    steps[insolvencyAt] = {
      ...row,
      role: "suppressor",
      lane: "buying_moments",
      type: "signal",
      internal: insolvencyInternal(asRecord(row.internal), attachSources),
    };
  }

  const signals = steps.filter(isSignal);
  const others = signals.filter((step) => !isSuppressor(step));
  if (others.length > 4) {
    return rejected(sequence, "A lead pipeline can have at most four signals plus one suppressor.");
  }

  const watchlists = steps.filter((step) => asRecord(step)?.type === "watchlist");
  if (start === "audience_led" && watchlists.length !== 1) {
    return rejected(sequence, "An audience-led lead pipeline needs one watchlist step.");
  }
  if (start !== "audience_led" && watchlists.length > 0) {
    return rejected(sequence, "A watchlist step is only for an audience-led lead pipeline.");
  }

  const rules = { ...(asRecord(settings.qualification_rules) ?? {}) };
  const normalised = normaliseListSpec(rules.list_spec);
  rules.list_spec = normalised.spec;
  settings.qualification_rules = rules;
  syncWatchlistAudience({ settings, steps });
  issues.push(...normalised.issues);
  const agreement = audienceAgreementIssue({ settings, steps });
  if (agreement) issues.push(agreement);

  const internal = { ...(asRecord(coerceInternalSettings(sequence.internal_settings)) ?? {}) };
  let intake = SCOUT_INTAKE_DEFAULT;
  if (kept("daily_intake_limit")) {
    const stored = wholeIntake(explicit?.daily_intake_limit, SCOUT_INTAKE_MAX);
    if (stored !== null) intake = stored;
  } else if (pipelineIn.daily_intake_limit == null || pipelineIn.daily_intake_limit === "") {
    defaults.push("daily_intake_limit");
  } else {
    const sent = wholeIntake(pipelineIn.daily_intake_limit, SCOUT_INTAKE_MAX);
    if (sent === null) return rejected(sequence, "daily_intake_limit must be a whole number from 0 to 1000.");
    intake = sent;
  }
  pipelineSettings.daily_intake_limit = intake;
  if (defaults.length) internal.defaults_applied = defaults;
  if (kept("match_strictness") && explicit?.match_strictness === "strict") internal.staff_strict_preserved = true;

  return {
    sequence: placeContactsAfterQualify(dedupeStepSources({
      ...sequence,
      settings,
      internal_settings: internal,
      steps,
    })),
    error: null,
    issues,
    listSpecUsable: normalised.usable,
  };
}

/** Writes or removes the insolvency sources after signal resolution. */
export function ensureInsolvencySources(sequence: HandoffSequence, sourcesActive = false): HandoffSequence {
  const pipeline = asRecord(asRecord(sequence.settings)?.pipeline_settings);
  if (pipeline?.refuse_insolvent === false || !Array.isArray(sequence.steps)) return sequence;
  const steps = sequence.steps.map((step) => {
    const row = asRecord(step);
    if (!row || row.key !== INSOLVENCY_STEP_KEY) return step;
    return { ...row, role: "suppressor", internal: insolvencyInternal(asRecord(row.internal), sourcesActive) };
  });
  return { ...sequence, steps };
}

/** First occurrence wins. The database rejects a source listed twice on one step. */
export function uniqueSourceList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    if (typeof item !== "string") continue;
    const code = item.trim();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    out.push(code);
  }
  return out;
}

export function dedupeStepSources(sequence: HandoffSequence): HandoffSequence {
  if (!Array.isArray(sequence.steps)) return sequence;
  const steps = sequence.steps.map((step) => {
    const row = asRecord(step);
    if (!row) return step;
    const internal = asRecord(row.internal);
    if (!internal) return step;
    const next = { ...internal };
    if ("directory_codes" in next) next.directory_codes = uniqueSourceList(next.directory_codes);
    if ("source_refs" in next) next.source_refs = uniqueSourceList(next.source_refs);
    return { ...row, internal: next };
  });
  return { ...sequence, steps };
}

const NOTE_FIELDS = ["source_notes", "readiness", "scout_rationale"] as const;

function isNoteScalar(value: unknown): value is string | number | boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

/** The database rejects a bare scalar. A note becomes { note }. An array or object is left as it is. */
export function coerceInternalSettings(value: unknown): unknown {
  const row = asRecord(value);
  if (!row) return value;
  const next: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(row)) {
    if (item === undefined) continue;
    next[key] = item;
  }
  for (const field of NOTE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(next, field)) continue;
    const item = next[field];
    if (isNoteScalar(item)) next[field] = { note: String(item) };
  }
  if (Array.isArray(next.readiness)) next.readiness = { items: next.readiness };
  if (typeof next.open_questions === "string") next.open_questions = [next.open_questions];
  return next;
}

/** JSON type only. The value itself is never written to the log. */
export function jsonValueType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

export function logRejectedInternalField(sequence: HandoffSequence, message: string): void {
  const internal = asRecord(sequence.internal_settings);
  const named = message.match(/internal_settings\.([a-z0-9_]+)/i);
  const field = named?.[1];
  if (!internal || !field || !Object.prototype.hasOwnProperty.call(internal, field)) return;
  console.error(`internal_settings.${field} type=${jsonValueType(internal[field])}`);
}

function isJsonObject(value: unknown): boolean {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

/** What would make seq_check_settings reject the payload before it is sent. */
export function handoffSaveIssue(sequence: HandoffSequence): string | null {
  for (const step of Array.isArray(sequence.steps) ? sequence.steps : []) {
    const sizeIssue = audienceSizeIssue(step);
    if (sizeIssue) return sizeIssue;
  }
  const internal = asRecord(sequence.internal_settings);
  if (!internal) return null;
  const readiness = internal.readiness;
  if (readiness != null && !isJsonObject(readiness)) return "internal_settings.readiness must be a JSON object.";
  for (const field of ["source_notes", "scout_rationale"] as const) {
    const value = internal[field];
    if (value != null && typeof value !== "object") return `internal_settings.${field} must be a JSON object or array.`;
  }
  return null;
}

/** A 22023 from seq_check_settings about the shape of internal_settings. The model can repair it. */
export function internalSettingsShapeRejected(message: string): boolean {
  return /internal_settings\.[a-z0-9_]+ must be a JSON object(?: or array)?/i.test(message);
}

/** Contact order and internal_settings shape are fixed in the same turn. Other failures stay failures. */
export function saveIssueForModel(message: string): string | null {
  const detail = message.trim();
  if (!detail || (!contactOrderRejected(detail) && !internalSettingsShapeRejected(detail))) return null;
  if (/^fix before saving/i.test(detail)) return detail;
  return `Fix before saving: ${detail}`;
}

/** Copy directory codes onto the save payload only. The model result never includes them. */
export function applySignalResolution(sequence: HandoffSequence, resolved: ResolvedSignals): HandoffSequence {
  if (!resolved.available || !Array.isArray(sequence.steps)) return dedupeStepSources(sequence);
  const steps = sequence.steps.map((step) => {
    const row = asRecord(step);
    if (!row) return step;
    const internal = asRecord(row.internal);
    const ids = Array.isArray(internal?.signal_ids) ? internal.signal_ids.filter((id): id is string => typeof id === "string") : [];
    if (!internal || ids.length === 0) return step;
    const directoryCodes = uniqueSourceList(ids.flatMap((id) => resolved.byId[id]?.source_refs ?? []));
    return { ...row, internal: { ...internal, directory_codes: directoryCodes } };
  });
  return dedupeStepSources({ ...sequence, steps });
}

export function signalIdsIn(sequence: HandoffSequence): string[] {
  if (!Array.isArray(sequence.steps)) return [];
  return sequence.steps.flatMap((step) => {
    const internal = asRecord(asRecord(step)?.internal);
    const ids = internal?.signal_ids;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  });
}

const PAID_CONTACT_PROVIDERS = new Set(["fullenrich", "apollo", "hunter", "lusha"]);
const LANE_ORDER = ["buying_moments", "get_to_know_them", "good_fit", "reach_out"];

function stepType(step: Record<string, unknown>): string {
  const type = step.type ?? step.step_type;
  return typeof type === "string" ? type.trim().toLowerCase() : "";
}

function paidProviderNames(step: Record<string, unknown>): string[] {
  const names: string[] = [];
  const internal = asRecord(step.internal);
  if (Array.isArray(internal?.providers)) {
    for (const item of internal.providers) {
      if (typeof item === "string") names.push(item.trim().toLowerCase());
    }
  }
  if (typeof internal?.provider === "string") names.push(internal.provider.trim().toLowerCase());
  if (Array.isArray(step.sources)) {
    for (const item of step.sources) {
      const row = asRecord(item);
      if (typeof row?.provider === "string") names.push(row.provider.trim().toLowerCase());
    }
  }
  return names;
}

function looksUpContacts(step: Record<string, unknown>): boolean {
  if (stepType(step) === "find_contacts") return true;
  return paidProviderNames(step).some((name) => PAID_CONTACT_PROVIDERS.has(name));
}

/** The 0106 check. The client never sees this wording. */
export function contactOrderRejected(message: string): boolean {
  return /paid contact details|before the qualify step|move find_contacts after qualify|contact_before_fit/i.test(message);
}

/**
 * Qualify sits in good_fit. Contact lookup sits after it, at the start of
 * reach_out. A missing qualify step is added only when a contact lookup is present.
 */
export function placeContactsAfterQualify(sequence: HandoffSequence): HandoffSequence {
  if (!Array.isArray(sequence.steps)) return sequence;
  const items = sequence.steps.map((step, index) => {
    const row = asRecord(step);
    return { row: row ? { ...row } : null, step, index };
  });
  if (!items.some((item) => item.row && looksUpContacts(item.row))) return sequence;
  if (!items.some((item) => item.row && stepType(item.row) === "qualify")) {
    items.push({
      row: { key: "g_fit", lane: "good_fit", type: "qualify", client_label: "Check the fit" },
      step: null,
      index: sequence.steps.length,
    });
  }
  for (const item of items) {
    if (!item.row) continue;
    if (stepType(item.row) === "qualify") item.row.lane = "good_fit";
    if (looksUpContacts(item.row)) item.row.lane = "reach_out";
  }
  const laneRank = (lane: unknown) => {
    const at = LANE_ORDER.indexOf(String(lane ?? "").toLowerCase());
    return at < 0 ? LANE_ORDER.length : at;
  };
  items.sort((left, right) => {
    const leftLane = left.row ? laneRank(left.row.lane) : LANE_ORDER.length;
    const rightLane = right.row ? laneRank(right.row.lane) : LANE_ORDER.length;
    if (leftLane !== rightLane) return leftLane - rightLane;
    const leftFirst = left.row && (stepType(left.row) === "qualify" || looksUpContacts(left.row)) ? 0 : 1;
    const rightFirst = right.row && (stepType(right.row) === "qualify" || looksUpContacts(right.row)) ? 0 : 1;
    if (left.row?.lane === right.row?.lane && leftFirst !== rightFirst) return leftFirst - rightFirst;
    return left.index - right.index;
  });
  let position = 0;
  let lane = "";
  const steps = items.map((item) => {
    if (!item.row) return item.step;
    const nextLane = String(item.row.lane ?? "");
    if (nextLane !== lane) {
      lane = nextLane;
      position = 0;
    }
    const next = { ...item.row, position };
    position += 1;
    return next;
  });
  return { ...sequence, steps };
}

/** What the client may see for one step. A watchlist shows its summary only. */
export function clientVisibleStep(step: unknown): string {
  const row = asRecord(step);
  if (!row) return "";
  const setup = clientSetupLine(step);
  let label = "";
  if (row.type === "watchlist") {
    const settings = asRecord(row.client_settings);
    const summary = typeof settings?.summary === "string" ? settings.summary.trim() : "";
    label = summary || (typeof row.client_label === "string" ? row.client_label.trim() : "");
  } else {
    label = typeof row.client_label === "string" ? row.client_label.trim() : "";
  }
  if (!label) return setup || "";
  return setup ? `${label} — ${setup}` : label;
}
