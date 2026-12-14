/**
 * Staff control for settings.pipeline_settings.match_strictness.
 * Clients never import this. The word "strict" stays on the staff review page.
 */

import { formatWhen } from "@/lib/format";
import { definitionForSave, sequenceErrorText, type SequenceStep } from "@/lib/sequences/model";
import {
  DEFAULT_MATCH_STRICTNESS,
  MATCH_STRICTNESS_FIELD,
  type MatchStrictness,
} from "@/lib/scout/v2/pipeline-settings";

export type { MatchStrictness };

export const LIVE_PIPELINE_DRAFT_LINE = "Changes to a live lead pipeline go into a new draft for approval.";

export const STRICTNESS_NEEDS_VERSION = "Strictness can be changed once there's a draft or a live version.";

export const STAFF_STRICT_KEPT_LINE = "Staff set this. A Scout draft cannot replace it.";

export const MATCH_STRICTNESS_CHOICES: ReadonlyArray<{
  value: MatchStrictness;
  label: string;
  explanation: string;
}> = [
  {
    value: "events_only",
    label: "Events only",
    explanation: "A lead starts only when a buying moment has happened. The target list is not used to find leads.",
  },
  {
    value: "strict",
    label: "Strict (all required steps connected)",
    explanation: "Firms from the target list start only when every required step is connected.",
  },
  {
    value: "signals_only",
    label: "Signals only (default)",
    explanation: "Fitting firms can start while the buying-moment feeds are still being set up.",
  },
  {
    value: "open",
    label: "Open",
    explanation: "Fitting firms can flow even while other steps are still being set up.",
  },
];

const DRAFT_VERSIONS = new Set(["draft", "changes_requested"]);
const LIVE_VERSIONS = new Set(["live", "approved"]);

const EXPLICIT_SOURCES = new Set(["explicit", "version", "stored", "draft", "staff", "this_version", "pipeline", "set"]);
const DEFAULT_SOURCES = new Set(["default", "global", "global_default", "engine_default", "missing", "unset"]);

export type MatchStrictnessView = {
  value: MatchStrictness;
  sourceLabel: string;
  explicit: boolean;
  staffKept: boolean;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function isMatchStrictness(value: unknown): value is MatchStrictness {
  return MATCH_STRICTNESS_CHOICES.some((choice) => choice.value === value);
}

export function matchStrictnessLabel(value: MatchStrictness): string {
  return MATCH_STRICTNESS_CHOICES.find((choice) => choice.value === value)?.label ?? "Signals only (default)";
}

export function matchStrictnessExplanation(value: MatchStrictness): string {
  return MATCH_STRICTNESS_CHOICES.find((choice) => choice.value === value)?.explanation ?? MATCH_STRICTNESS_CHOICES[2].explanation;
}

export function matchStrictnessSourceLabel(source: string): string {
  const key = source.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (EXPLICIT_SOURCES.has(key)) return "set on this version";
  if (DEFAULT_SOURCES.has(key)) return "global default";
  const plain = key.replaceAll("_", " ").trim();
  return plain || "global default";
}

function sourceIsExplicit(source: string): boolean {
  const key = source.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return EXPLICIT_SOURCES.has(key);
}

/** Effective value and where it came from. A missing value uses the global default. */
export function matchStrictnessView(input: { settings: unknown; internal?: unknown }): MatchStrictnessView {
  const pipeline = record(record(input.settings)?.pipeline_settings) ?? {};
  const effective = record(pipeline.effective);
  const internal = record(input.internal) ?? {};
  const defaults = Array.isArray(internal.defaults_applied)
    ? internal.defaults_applied.filter((item): item is string => typeof item === "string")
    : [];
  const effectiveValue = isMatchStrictness(effective?.match_strictness) ? effective.match_strictness : null;
  const sourceRaw = typeof effective?.match_strictness_source === "string" ? effective.match_strictness_source.trim() : "";

  let value: MatchStrictness = DEFAULT_MATCH_STRICTNESS;
  let sourceLabel = "global default";
  let explicit = false;

  if (effectiveValue && sourceRaw) {
    value = effectiveValue;
    sourceLabel = matchStrictnessSourceLabel(sourceRaw);
    explicit = sourceIsExplicit(sourceRaw);
  } else {
    const stored = isMatchStrictness(pipeline.match_strictness) ? pipeline.match_strictness : null;
    const hasOwn = Object.prototype.hasOwnProperty.call(pipeline, MATCH_STRICTNESS_FIELD) && stored !== null;
    const defaulted = defaults.includes(MATCH_STRICTNESS_FIELD);
    if (hasOwn && !defaulted) {
      value = stored;
      sourceLabel = "set on this version";
      explicit = true;
    } else if (stored) {
      value = stored;
    }
  }

  return {
    value,
    sourceLabel,
    explicit,
    staffKept: internal.staff_strict_preserved === true || value === "strict",
  };
}

/** Drafts and versions sent back for changes can be saved. Live and approved versions cannot. */
export function matchStrictnessCanSave(versionStatus: string, canEdit: boolean): boolean {
  return canEdit && DRAFT_VERSIONS.has(versionStatus);
}

export function matchStrictnessIsLiveLocked(versionStatus: string): boolean {
  return LIVE_VERSIONS.has(versionStatus);
}

/** Same short reason the daily-limit editor on this page already requires. */
export function matchStrictnessReasonIssue(reason: string): string | null {
  if (!reason.trim()) return "A reason is required.";
  return null;
}

/** The live setter stores the reason and refuses anything shorter than 5 characters. */
export function liveMatchReasonIssue(reason: string): string | null {
  if (reason.trim().length < 5) return "A reason needs at least 5 characters.";
  return null;
}

export type MatchSource = "adjusted" | "pipeline" | "global";

export const MATCH_SOURCE_LABEL: Record<MatchSource, string> = {
  adjusted: "Set by staff",
  pipeline: "From the lead pipeline",
  global: "Default",
};

export type StaffAdjustment = {
  value: MatchStrictness | null;
  setAt: string | null;
  setByKind: string | null;
  setBy: string | null;
  reason: string | null;
  inForce: boolean;
  supersededByVersion: number | null;
};

/** Staff shape of seq_card.match_strictness. Client cards do not carry this. */
export type StaffMatchStatus = {
  value: MatchStrictness;
  source: MatchSource;
  sourceLabel: string;
  pipelineValue: MatchStrictness | null;
  globalDefault: MatchStrictness;
  appliesTo: "live_version" | "latest_version" | null;
  versionId: string | null;
  version: number | null;
  canAdjustLive: boolean;
  adjustment: StaffAdjustment | null;
};

export type MatchEditorMode = "draft" | "live" | "locked";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function sourceOf(value: unknown): MatchSource | null {
  if (value === "adjusted" || value === "pipeline" || value === "global") return value;
  return null;
}

function displayName(value: unknown): string | null {
  if (typeof value === "string") {
    const name = value.trim();
    if (!name || /^[0-9a-f-]{32,}$/i.test(name)) return null;
    return name;
  }
  const row = record(value);
  if (!row) return null;
  const name = text(row.display_name) || text(row.name) || text(row.email);
  if (!name || /^[0-9a-f-]{32,}$/i.test(name)) return null;
  return name;
}

function parseAdjustment(value: unknown): StaffAdjustment | null {
  const row = record(value);
  if (!row) return null;
  const superseded = row.superseded_by_version;
  return {
    value: isMatchStrictness(row.value) ? row.value : null,
    setAt: text(row.set_at) || null,
    setByKind: text(row.set_by_kind) || null,
    setBy: displayName(row.set_by),
    reason: text(row.reason) || null,
    inForce: row.in_force === true,
    supersededByVersion: typeof superseded === "number" ? superseded : null,
  };
}

function statusFrom(value: Record<string, unknown>): StaffMatchStatus | null {
  const source = sourceOf(value.source);
  const match = isMatchStrictness(value.value) ? value.value : null;
  if (!source || !match) return null;
  const applies = value.applies_to === "live_version" || value.applies_to === "latest_version" ? value.applies_to : null;
  return {
    value: match,
    source,
    sourceLabel: MATCH_SOURCE_LABEL[source],
    pipelineValue: isMatchStrictness(value.pipeline_value) ? value.pipeline_value : null,
    globalDefault: isMatchStrictness(value.global_default) ? value.global_default : DEFAULT_MATCH_STRICTNESS,
    appliesTo: applies,
    versionId: text(value.version_id) || null,
    version: typeof value.version === "number" ? value.version : null,
    canAdjustLive: value.can_adjust_live === true,
    adjustment: parseAdjustment(value.adjustment),
  };
}

/** Reads the staff card, or the setter's before/after object. */
export function parseStaffMatchStrictness(value: unknown): StaffMatchStatus | null {
  const row = record(value);
  if (!row) return null;
  const nested = record(row.match_strictness);
  if (nested) return statusFrom(nested);
  return statusFrom(row);
}

/** `{ after }` from admin_set_match_strictness, when the call returned the new status. */
export function staffMatchFromSetter(data: unknown): StaffMatchStatus | null {
  const row = record(data);
  return parseStaffMatchStrictness(row?.after) ?? parseStaffMatchStrictness(data);
}

export type DraftMatchWrite = {
  versionId: string | null;
  version: number | null;
  status: string;
  before: MatchStrictness | null;
  after: MatchStrictness | null;
  effective: MatchStrictness | null;
};

function strictnessValue(value: unknown): MatchStrictness | null {
  if (isMatchStrictness(value)) return value;
  const row = record(value);
  if (!row) return null;
  if (isMatchStrictness(row.value)) return row.value;
  if (isMatchStrictness(row.match_strictness)) return row.match_strictness;
  const effective = record(row.effective);
  if (effective) return strictnessValue(effective.match_strictness ?? effective.value);
  return strictnessValue(row.effective);
}

/** `draft` from admin_set_draft_match_strictness. The draft value is read from here, not from the live card. */
export function parseDraftMatchWrite(data: unknown): DraftMatchWrite | null {
  const draft = record(record(data)?.draft);
  if (!draft) return null;
  return {
    versionId: text(draft.version_id) || null,
    version: typeof draft.version === "number" ? draft.version : null,
    status: text(draft.status),
    before: strictnessValue(draft.before),
    after: strictnessValue(draft.after),
    effective: strictnessValue(draft.effective) ?? strictnessValue(draft.after),
  };
}

export function adjustmentNote(adjustment: StaffAdjustment | null): string | null {
  if (!adjustment) return null;
  const when = adjustment.setAt ? formatWhen(adjustment.setAt) : "";
  const dated = when && when !== "—";
  const who = adjustment.setBy
    ? (dated ? `Set by ${adjustment.setBy} on ${when}` : `Set by ${adjustment.setBy}`)
    : (dated ? `Set on ${when}` : "");
  const parts = [who, adjustment.reason || ""].filter(Boolean);
  if (!adjustment.inForce && adjustment.supersededByVersion != null) {
    parts.push(`Superseded by version ${adjustment.supersededByVersion}`);
  }
  return parts.length ? parts.join(". ").replace(/\.\./g, ".") : null;
}

/** Drafts stay on the draft save. A live version uses the setter only when the card allows it. */
export function matchStrictnessEditorMode(input: {
  versionStatus: string;
  canEdit: boolean;
  canAdjustLive: boolean;
}): MatchEditorMode {
  if (DRAFT_VERSIONS.has(input.versionStatus)) return input.canEdit ? "draft" : "locked";
  if (input.canAdjustLive && LIVE_VERSIONS.has(input.versionStatus)) return "live";
  return "locked";
}

/** The locked line stays only when this live version cannot be adjusted. */
export function showLiveDraftLine(versionStatus: string, canAdjustLive: boolean): boolean {
  return LIVE_VERSIONS.has(versionStatus) && !canAdjustLive;
}

/** The version on screen is a draft the setter can update in place. changes_requested is not that draft. */
export function showDraftMatchEditor(versionStatus: string): boolean {
  return versionStatus === "draft";
}

/** A changes-requested version with neither a draft nor a live version cannot take a strictness change. */
export function strictnessNeedsVersion(versionStatus: string, canAdjustLive: boolean): boolean {
  return versionStatus === "changes_requested" && !canAdjustLive;
}

/** Live adjustment, including when this screen is the draft of a live lead pipeline. */
export function showLiveMatchEditor(versionStatus: string, canAdjustLive: boolean): boolean {
  if (!canAdjustLive) return false;
  return LIVE_VERSIONS.has(versionStatus) || DRAFT_VERSIONS.has(versionStatus);
}

export function draftSourceLabel(explicit: boolean): string {
  return explicit ? "From this draft" : "Default";
}

/** Settings of a pending draft when the version on screen is the live one. Missing settings stay hidden. */
export function draftVersionSettings(review: unknown, reviewStatus: string): { settings: Record<string, unknown>; internal: Record<string, unknown> } | null {
  if (DRAFT_VERSIONS.has(reviewStatus)) return null;
  const row = record(review);
  if (!row) return null;
  const sequence = record(row.sequence);
  const candidates = [row.draft_version, row.pending_version, sequence?.latest_version, sequence?.pending_version];
  for (const candidate of candidates) {
    const version = record(candidate);
    if (!version || !DRAFT_VERSIONS.has(text(version.status))) continue;
    const settings = record(version.settings) ?? record(version.client_settings);
    if (!settings) continue;
    // The engine nests it at internal.internal_settings; the top-level field is an older shape.
    return { settings, internal: record(record(version.internal)?.internal_settings) ?? record(version.internal_settings) ?? {} };
  }
  return null;
}

export function matchStrictnessArgs(input: {
  sequenceId: string;
  value: MatchStrictness | null;
  reason: string;
}): Record<string, unknown> {
  return {
    p_sequence_id: input.sequenceId,
    p_value: input.value,
    p_reason: input.reason.trim(),
  };
}

/**
 * A draft save still replaces the whole version, so a step-order check can reject it.
 * 0155's setter only adjusts a live version, and returns 55000 when there is none.
 * Show the engine sentence instead of pretending the choice itself was rejected.
 */
export function draftMatchSaveError(error: { code?: string | null; message?: string | null; details?: string | null; hint?: string | null } | null): string {
  const message = error?.message?.trim() || "";
  const details = error?.details?.trim() || "";
  const hint = error?.hint?.trim() || "";
  const combined = [message, details, hint].filter(Boolean).join(" ");
  if (/paid contact|before the qualify step|find_contacts|contact_before_fit/i.test(combined)) {
    return message || details || "Move the contact lookup to after the fit step, then save again.";
  }
  return sequenceErrorText(error?.code, message || details || null);
}

/** Plain text for admin_set_draft_match_strictness. Hints distinguish the two 55000 cases. */
export function draftStrictnessError(error: { code?: string | null; message?: string | null; details?: string | null; hint?: string | null } | null): string {
  const code = error?.code || "";
  const detail = [error?.message, error?.details, error?.hint].map((item) => item?.trim() || "").filter(Boolean).join(" ");
  const hint = error?.hint?.trim() || "";
  if (code === "42501") {
    if (/aal2|mfa|authenticator/i.test(detail)) return "Confirm your authenticator, then try again.";
    return "Sign in to continue.";
  }
  if (code === "22023") {
    if (/reason/i.test(detail)) return "A reason needs at least 5 characters.";
    return "That choice was not accepted.";
  }
  if (code === "P0002") return "That lead pipeline could not be found.";
  if (code === "55000") {
    if (hint === "pipeline_archived") return "This lead pipeline is archived.";
    if (hint === "no_draft_version") return STRICTNESS_NEEDS_VERSION;
    if (/archiv/i.test(detail)) return "This lead pipeline is archived.";
    return "This lead pipeline has no draft to change.";
  }
  return "That was not saved.";
}

/** Plain text for the four setter errors. No function names. */
export function matchStrictnessError(code?: string | null, message?: string | null): string {
  const detail = message?.trim() || "";
  if (code === "42501") {
    if (/sign-in required|not signed in/i.test(detail)) return "Sign in to continue.";
    if (/aal2|mfa|authenticator/i.test(detail)) return "Confirm your authenticator, then try again.";
    if (/role|staff/i.test(detail)) return "Your role cannot change how closely a lead must match.";
    return "You cannot change how closely a lead must match.";
  }
  if (/aal2|mfa required|authenticator/i.test(detail)) return "Confirm your authenticator, then try again.";
  if (code === "22023") {
    if (/reason/i.test(detail)) return "A reason needs at least 5 characters.";
    return "That choice was not accepted.";
  }
  if (code === "P0002") return "That lead pipeline could not be found.";
  if (code === "55000") {
    if (/archiv/i.test(detail)) return "This lead pipeline is archived.";
    return "This lead pipeline has no live version. Save the choice on its draft.";
  }
  return "That was not saved.";
}

/** Copy every other settings key. Only match_strictness changes. */
export function withMatchStrictness(settings: Record<string, unknown>, value: MatchStrictness): Record<string, unknown> {
  const pipeline = record(settings.pipeline_settings) ?? {};
  return {
    ...settings,
    pipeline_settings: {
      ...pipeline,
      [MATCH_STRICTNESS_FIELD]: value,
    },
  };
}

/**
 * The draft definition for the existing save, or null when this version must not be written.
 * A null result means the caller writes nothing.
 */
export function matchStrictnessDefinition(input: {
  versionStatus: string;
  canEdit: boolean;
  steps: SequenceStep[];
  settings: Record<string, unknown>;
  value: string;
}): Record<string, unknown> | null {
  if (!matchStrictnessCanSave(input.versionStatus, input.canEdit)) return null;
  if (!isMatchStrictness(input.value)) return null;
  return definitionForSave(input.steps, withMatchStrictness(input.settings, input.value));
}
