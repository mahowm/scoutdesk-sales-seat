/**
 * Admin-only view and save of a lead pipeline's full setup. Client pages must not import this.
 *
 * The engine returns each step's stored `internal` merged with two computed keys, `readiness` and
 * `sources`. A save that sends a step's `internal` rebuilds that step's sources from it (and only from
 * it), so a staff save either leaves `internal` out (the engine keeps the previous version's internal
 * and sources) or sends it with the sources rebuilt from what the engine returned.
 */
import { AUDIENCE_MAX_SIZE, NO_LIMIT, normaliseAudienceMaxSize } from "@/lib/scout/v2/audience-size";
import { LANES, orderedSteps, type SequenceStep } from "@/lib/sequences/model";

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

const LANE_IDS = new Set<string>(LANES.map((lane) => lane.id));

/** Keys the engine adds when it reads a step. They are not part of what was saved. */
export const COMPUTED_INTERNAL_KEYS = ["readiness", "sources", "adapter_status", "directory_source"] as const;
/** Keys the engine turns into source rows when a step's internal is sent. */
const SOURCE_INPUT_KEYS = ["directory_source_id", "directory_code", "source_id", "source_code", "custom_source", "directory_source_ids", "directory_codes", "custom_sources", "provider", "providers"];

/** The per-step build status the engine adds next to the step for staff. */
export type StaffStepSetup = {
  connectionStatus: string | null;
  queueId: string | null;
  queueRequest: string | null;
  keyNeeded: string | null;
  queueRequests: Array<Record<string, unknown>>;
  setupEstimate: string | null;
};

export type StaffStep = SequenceStep & {
  /** The step's internal as the engine returned it, computed keys included. Null for a step added here. */
  internal: Record<string, unknown> | null;
  position: number | null;
  setup: StaffStepSetup;
};

export type StaffRemoval = { key: string; reason: string };

/** Staff parse. Unlike parseSteps, nothing is hidden: client_settings and internal are kept whole. */
export function parseStaffSteps(value: unknown): StaffStep[] {
  if (!Array.isArray(value)) return [];
  const steps: StaffStep[] = [];
  for (const item of value) {
    const row = record(item);
    if (!row) continue;
    const key = text(row.key) || text(row.step_key);
    if (!key) continue;
    const lane = text(row.lane);
    const queueRequests = Array.isArray(row.queue_requests) ? row.queue_requests.map(record).filter((entry): entry is Record<string, unknown> => entry !== null) : [];
    steps.push({
      key,
      lane: LANE_IDS.has(lane) ? lane : "buying_moments",
      type: text(row.type) || text(row.step_type) || "qualify",
      client_label: text(row.client_label) || "Untitled step",
      client_settings: { ...(record(row.client_settings) ?? {}) },
      ...(row.setting_up === true ? { setting_up: true } : {}),
      ...(text(row.setup_estimate) ? { setup_estimate: text(row.setup_estimate) } : {}),
      internal: record(row.internal) ? { ...(record(row.internal) as Record<string, unknown>) } : null,
      position: typeof row.position === "number" ? row.position : null,
      setup: {
        connectionStatus: text(row.connection_status) || null,
        queueId: text(row.queue_id) || null,
        queueRequest: text(row.queue_request) || null,
        keyNeeded: text(row.key_needed) || null,
        queueRequests,
        setupEstimate: text(row.setup_estimate) || null,
      },
    });
  }
  return steps;
}

/** Steps back from the shared step editor. Extra staff fields ride along on each object; a new step gets none. */
export function asStaffSteps(steps: SequenceStep[]): StaffStep[] {
  return steps.map((step) => {
    const staff = step as Partial<StaffStep> & SequenceStep;
    return {
      ...staff,
      internal: staff.internal ?? null,
      position: staff.position ?? null,
      setup: staff.setup ?? { connectionStatus: null, queueId: null, queueRequest: null, keyNeeded: null, queueRequests: [], setupEstimate: null },
    };
  });
}

/** internal_settings sits at review_version.internal.internal_settings. The top-level field is an older shape. */
export function reviewInternalSettings(reviewVersion: unknown): Record<string, unknown> {
  const row = record(reviewVersion);
  if (!row) return {};
  const nested = record(record(row.internal)?.internal_settings);
  if (nested) return { ...nested };
  return { ...(record(row.internal_settings) ?? {}) };
}

export function reviewContentHash(reviewVersion: unknown): string | null {
  return text(record(record(reviewVersion)?.internal)?.content_hash) || null;
}

/** The settings exactly as stored. The client parse drops some keys; a staff save must not. */
export function reviewRawSettings(reviewVersion: unknown): Record<string, unknown> {
  const row = record(reviewVersion);
  return { ...(record(row?.settings) ?? record(row?.client_settings) ?? {}) };
}

/** What an admin sees and edits: the stored internal without the keys the engine computes. */
export function editableInternal(internal: Record<string, unknown> | null): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(internal ?? {}) };
  for (const key of COMPUTED_INTERNAL_KEYS) delete out[key];
  return out;
}

/** Sources as the save expects them, rebuilt from the `sources` list the engine returned. */
export function sourceInputsFrom(internal: Record<string, unknown> | null): Record<string, unknown> {
  const sources = Array.isArray(internal?.sources) ? internal.sources : [];
  const directoryIds: string[] = [];
  const custom: unknown[] = [];
  const providers: string[] = [];
  for (const item of sources) {
    const row = record(item);
    if (!row) continue;
    const directory = text(record(row.directory_source)?.id);
    const customSource = record(row.custom_source);
    const provider = text(row.provider);
    if (directory) {
      if (!directoryIds.includes(directory)) directoryIds.push(directory);
    } else if (customSource) custom.push(customSource);
    else if (provider && !providers.includes(provider)) providers.push(provider);
  }
  return {
    ...(directoryIds.length ? { directory_source_ids: directoryIds } : {}),
    ...(custom.length ? { custom_sources: custom } : {}),
    ...(providers.length ? { providers } : {}),
  };
}

/**
 * A step's internal ready to send. Computed keys go; the sources come back as inputs so the step keeps
 * them. If the admin already wrote source inputs, those are used as they are.
 */
export function stepInternalForSave(original: Record<string, unknown> | null, edited?: Record<string, unknown>): Record<string, unknown> {
  const base = editableInternal(edited ?? original);
  if (SOURCE_INPUT_KEYS.some((key) => key in base)) return base;
  return { ...base, ...sourceInputsFrom(original) };
}

/**
 * The definition a staff save sends. internal_settings is always included, so a staff save never
 * wipes hidden setup or Scout's reasoning.
 * - "carry": a step whose internal was not edited is sent without it, so the engine keeps that step's
 *   stored internal and sources from the draft being saved over. Use it when saving the draft on screen.
 * - "explicit": every saved step is sent with its internal and rebuilt sources. Use it when a new draft
 *   is made from another version (awaiting approval, live or paused).
 */
export function definitionForStaffSave(input: {
  steps: StaffStep[];
  settings: Record<string, unknown>;
  internalSettings: Record<string, unknown>;
  mode: "carry" | "explicit";
  editedInternal?: Record<string, Record<string, unknown>>;
  removals?: StaffRemoval[];
}): Record<string, unknown> {
  const edited = input.editedInternal ?? {};
  const keys = new Set(input.steps.map((step) => step.key));
  const removals = (input.removals ?? []).filter((item) => !keys.has(item.key) && item.reason.trim());
  const steps = (orderedSteps(input.steps) as StaffStep[]).map((step) => {
    const out: Record<string, unknown> = {
      key: step.key,
      lane: LANE_IDS.has(step.lane) ? step.lane : "buying_moments",
      type: step.type,
      client_label: step.client_label.trim() || "Untitled step",
      client_settings: step.client_settings,
    };
    const changed = edited[step.key];
    if (changed) out.internal = stepInternalForSave(step.internal, changed);
    else if (input.mode === "explicit" && step.internal) out.internal = stepInternalForSave(step.internal);
    return out;
  });
  return {
    settings: { ...input.settings },
    internal_settings: { ...input.internalSettings },
    steps,
    ...(removals.length ? { removals: removals.map((item) => ({ key: item.key, reason: item.reason.trim() })) } : {}),
  };
}

export const REMOVAL_REASON_MIN = 5;
export const REMOVAL_REASON_MAX = 500;

export function removalReasonIssue(reason: string): string | null {
  const length = reason.trim().length;
  if (length < REMOVAL_REASON_MIN) return `Give a reason of at least ${REMOVAL_REASON_MIN} characters.`;
  if (length > REMOVAL_REASON_MAX) return `Keep the reason to ${REMOVAL_REASON_MAX} characters or fewer.`;
  return null;
}

/** The size box shows a whole number, "No limit", or nothing. */
export function audienceSizeText(internal: Record<string, unknown> | null): string {
  const value = record(internal?.audience)?.max_size;
  if (value === undefined || value === null) return "";
  const checked = normaliseAudienceMaxSize(value);
  if (!checked.ok) return typeof value === "object" ? JSON.stringify(value) : String(value);
  return checked.value === NO_LIMIT ? "No limit" : String(checked.value);
}

/** Writes audience.max_size from what the admin typed. Empty clears it. Anything else outside 1..2000 is refused. */
export function withAudienceSize(
  internal: Record<string, unknown>,
  typed: string,
): { ok: true; internal: Record<string, unknown> } | { ok: false; error: string } {
  const raw = typed.trim();
  const audience = { ...(record(internal.audience) ?? {}) };
  if (!raw) {
    delete audience.max_size;
    return { ok: true, internal: { ...internal, audience } };
  }
  if (!/^(\d+|no[\s_-]?limit|none)$/i.test(raw)) {
    return { ok: false, error: `Use a whole number from 1 to ${AUDIENCE_MAX_SIZE.toLocaleString("en-GB")}, or No limit.` };
  }
  const checked = normaliseAudienceMaxSize(/^\d+$/.test(raw) ? Number(raw) : raw);
  if (!checked.ok || checked.value === null || checked.value === undefined) {
    return { ok: false, error: `Use a whole number from 1 to ${AUDIENCE_MAX_SIZE.toLocaleString("en-GB")}, or No limit.` };
  }
  audience.max_size = checked.value;
  return { ok: true, internal: { ...internal, audience } };
}

/** An edited JSON object. Invalid JSON, a non-object, or a bad audience size is refused with a plain line. */
export function parseJsonObject(textValue: string, label: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(textValue.trim() || "{}");
  } catch {
    return { ok: false, error: `${label} is not valid JSON.` };
  }
  const value = record(parsed);
  if (!value) return { ok: false, error: `${label} must be a JSON object, in curly brackets.` };
  const audience = record(value.audience);
  if (audience && audience.max_size !== undefined && audience.max_size !== null) {
    const checked = normaliseAudienceMaxSize(audience.max_size);
    if (!checked.ok) return { ok: false, error: `audience.max_size must be a whole number from 1 to ${AUDIENCE_MAX_SIZE}, or "${NO_LIMIT}". It is the number of companies to watch, not their size.` };
    if (checked.changed) value.audience = { ...audience, max_size: checked.value };
  }
  return { ok: true, value };
}

export type StaffEditMode = "edit" | "edit_before_approving" | "new_draft" | "none";

/**
 * Which edit an admin is offered for the version on screen.
 * - draft / changes_requested: edit in place.
 * - awaiting_approval: withdraw, then edit a new draft.
 * - any other version (live, superseded, withdrawn, rejected): open a new draft, or the draft that is already open.
 */
export function staffEditMode(input: { canEdit: boolean; versionStatus: string; sequenceStatus: string }): StaffEditMode {
  if (!input.canEdit || !input.versionStatus || input.sequenceStatus === "archived") return "none";
  if (input.versionStatus === "draft" || input.versionStatus === "changes_requested") return "edit";
  if (input.versionStatus === "awaiting_approval") return "edit_before_approving";
  return "new_draft";
}

export function newDraftLabel(sequenceStatus: string): string {
  return sequenceStatus === "live" || sequenceStatus === "paused" ? "Edit lead pipeline" : "Open as a draft";
}

const OPEN_VERSIONS = new Set(["draft", "changes_requested", "awaiting_approval"]);

/** The pipeline's latest version when it is still open, so an admin goes there instead of making another draft. */
export function openVersionFor(sequence: unknown, currentVersionId: string): { versionId: string; status: string } | null {
  const latest = record(record(sequence)?.latest_version);
  const versionId = text(latest?.version_id);
  const status = text(latest?.status);
  if (!versionId || versionId === currentVersionId || !OPEN_VERSIONS.has(status)) return null;
  return { versionId, status };
}

export function latestVersionNumber(sequence: unknown): number | null {
  const latest = record(record(sequence)?.latest_version);
  return typeof latest?.version === "number" ? latest.version : null;
}

export type StaffDraftCalls = {
  withdraw: (versionId: string, note: string) => Promise<unknown>;
  save: (input: { sequenceId: string; expectedVersion: number; definition: Record<string, unknown>; changeSummary: string }) => Promise<unknown>;
};

export const WITHDRAW_NOTE = "Withdrawn by admin for edits";

function savedVersionId(result: unknown): string {
  return text(record(result)?.version_id);
}

/**
 * Edit before approving: withdraw the awaiting version, then save its full staff definition as a new
 * draft. A failure after the withdraw says so plainly, so the admin knows the version is no longer awaiting.
 */
export async function editBeforeApproving(
  calls: StaffDraftCalls,
  input: { versionId: string; version: number; sequenceId: string; definition: Record<string, unknown> },
): Promise<{ versionId: string }> {
  let withdrawn: unknown;
  try {
    withdrawn = await calls.withdraw(input.versionId, WITHDRAW_NOTE);
  } catch (err) {
    throw new Error(`This version could not be pulled back for edits, so nothing changed. ${err instanceof Error ? err.message : ""}`.trim());
  }
  const expectedVersion = latestVersionNumber(record(withdrawn)?.sequence) ?? input.version;
  try {
    const saved = await calls.save({ sequenceId: input.sequenceId, expectedVersion, definition: input.definition, changeSummary: "Admin edit before approval" });
    const versionId = savedVersionId(saved);
    if (!versionId) throw new Error("No draft came back.");
    return { versionId };
  } catch (err) {
    throw new Error(`This version was pulled back from approval, but the editable draft could not be opened. Use "Open as a draft" to try again. ${err instanceof Error ? err.message : ""}`.trim());
  }
}

/** Edit a live or paused pipeline: go to the open draft if there is one, else save a new draft from this version. */
export async function openDraftForEdit(
  calls: Pick<StaffDraftCalls, "save">,
  input: { sequence: unknown; currentVersionId: string; fallbackVersion: number; sequenceId: string; definition: Record<string, unknown> },
): Promise<{ versionId: string; existing: boolean }> {
  const open = openVersionFor(input.sequence, input.currentVersionId);
  if (open) return { versionId: open.versionId, existing: true };
  const expectedVersion = latestVersionNumber(input.sequence) ?? input.fallbackVersion;
  const saved = await calls.save({ sequenceId: input.sequenceId, expectedVersion, definition: input.definition, changeSummary: "Admin edit" });
  const versionId = savedVersionId(saved);
  if (!versionId) throw new Error("The draft could not be opened. Reload and try again.");
  return { versionId, existing: false };
}

/** The Hidden setup panel: known internal_settings keys first, then anything else; plus the staff settings. */
export const HIDDEN_SETUP_KEYS = ["coverage", "defaults_applied", "open_questions", "readiness", "scout_rationale", "source_notes"] as const;

export function hiddenSetupRows(internalSettings: Record<string, unknown>, settings: Record<string, unknown>): Array<{ label: string; value: unknown }> {
  const rows: Array<{ label: string; value: unknown }> = [];
  for (const key of HIDDEN_SETUP_KEYS) if (key in internalSettings) rows.push({ label: key, value: internalSettings[key] });
  for (const [key, value] of Object.entries(internalSettings)) {
    if (!(HIDDEN_SETUP_KEYS as readonly string[]).includes(key)) rows.push({ label: key, value });
  }
  if ("pipeline_settings" in settings) rows.push({ label: "settings.pipeline_settings", value: settings.pipeline_settings });
  const listSpec = record(settings.qualification_rules)?.list_spec;
  if (listSpec !== undefined) rows.push({ label: "settings.qualification_rules.list_spec", value: listSpec });
  for (const key of ["start_mode", "watchlist_action", "signal_chain"]) if (key in settings) rows.push({ label: `settings.${key}`, value: settings[key] });
  return rows;
}

/** The step fields an admin most needs, in order, then the rest of internal. */
export const STEP_INTERNAL_KEYS = ["audience", "rules", "role", "angles", "assignee", "checks", "match", "condition", "signal_ids", "scout_rationale", "note"] as const;

export function stepInternalRows(internal: Record<string, unknown> | null): Array<{ label: string; value: unknown }> {
  const shown = editableInternal(internal);
  const rows: Array<{ label: string; value: unknown }> = [];
  for (const key of STEP_INTERNAL_KEYS) if (key in shown) rows.push({ label: key, value: shown[key] });
  for (const [key, value] of Object.entries(shown)) if (!(STEP_INTERNAL_KEYS as readonly string[]).includes(key)) rows.push({ label: key, value });
  return rows;
}

export function prettyValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "—";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value, null, 2);
}

/** Admin list: pipeline cards from admin_sequences(), for the Paused and All views. */
export type PipelineCardItem = {
  sequenceId: string;
  versionId: string;
  status: string;
  clientId: string;
  raw: Record<string, unknown>;
};

export function pipelineCardItems(result: unknown, view: "paused" | "all", clientId = ""): PipelineCardItem[] {
  const list = Array.isArray(record(result)?.sequences) ? (record(result)?.sequences as unknown[]) : [];
  const items: PipelineCardItem[] = [];
  for (const entry of list) {
    const row = record(entry);
    if (!row) continue;
    const status = text(row.status);
    if (status === "archived") continue;
    if (view === "paused" && status !== "paused") continue;
    if (clientId && text(row.client_id) !== clientId) continue;
    const latest = record(row.latest_version);
    const live = record(row.live_version);
    const open = OPEN_VERSIONS.has(text(latest?.status));
    const versionId = view === "paused"
      ? text(live?.version_id) || text(latest?.version_id)
      : (open ? text(latest?.version_id) : "") || text(live?.version_id) || text(latest?.version_id);
    if (!versionId) continue;
    items.push({ sequenceId: text(row.sequence_id), versionId, status, clientId: text(row.client_id), raw: row });
  }
  return items;
}

export function pipelineCardCounts(result: unknown, clientId = ""): { paused: number; all: number } {
  return {
    paused: pipelineCardItems(result, "paused", clientId).length,
    all: pipelineCardItems(result, "all", clientId).length,
  };
}

/** Adds Paused (next to Live) and All to the version-status tabs. */
export function withPipelineTabs(
  tabs: Array<{ id: string; label: string; count: number }>,
  counts: { paused: number; all: number } | null,
): Array<{ id: string; label: string; count: number }> {
  const base = tabs.filter((tab) => tab.id !== "paused" && tab.id !== "all");
  const paused = { id: "paused", label: "Paused", count: counts?.paused ?? 0 };
  const liveAt = base.findIndex((tab) => tab.id === "live");
  const out = liveAt >= 0 ? [...base.slice(0, liveAt + 1), paused, ...base.slice(liveAt + 1)] : [...base, paused];
  return [...out, { id: "all", label: "All", count: counts?.all ?? 0 }];
}

export const PIPELINE_VIEWS = new Set(["paused", "all"]);

/** Version number shown on a pipeline card for the version it links to. */
export function pipelineCardVersion(item: PipelineCardItem): number | null {
  for (const field of ["latest_version", "live_version"]) {
    const version = record(item.raw[field]);
    if (version && text(version.version_id) === item.versionId && typeof version.version === "number") return version.version;
  }
  return null;
}
