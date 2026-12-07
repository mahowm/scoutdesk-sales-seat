import { EDIT_CONFLICT_LINE, isVersionConflict } from "@/lib/scout/edit-save";
import type { ScoutDraft } from "@/lib/scout/v2/draft";
import { visibleDraft } from "@/lib/scout/v2/draft";
import { clientSurfaceLeak } from "@/lib/scout/v2/guard";
import { CLIENT_NOT_RUNNING_LINE, INSOLVENCY_STEP_KEY, SCOUT_MATCH_STRICTNESS } from "@/lib/scout/v2/pipeline-settings";
import { applySignalResolution, contactOrderRejected, ensureInsolvencySources, signalIdsIn } from "@/lib/scout/v2/submit";
import type { SeqVocabulary } from "@/lib/scout/v2/vocabulary";
import { fallbackVocabulary } from "@/lib/scout/v2/vocabulary";

export const EDIT_FULL_SAVE_TAG = "scout_edit_full_save_rejected";
export const EDIT_SOURCE_REDACT_TAG = "scout_edit_source_redacted";
export const SOURCE_LABEL_ISSUE = "That label names a source. Use a plain description.";
export const NO_PENDING_ISSUE = "There are no changes to send yet.";
export const NOT_SAVED_LINE = "That change was not saved. Please send it again.";
export const AWAITING_LINE = "This lead pipeline is already with the ScoutDesk team.";
export const FULL_SAVE_ISSUE = "That action is not available while improving a saved lead pipeline.";

const LANES = new Set(["buying_moments", "get_to_know_them", "good_fit", "reach_out"]);
const OPS = new Set(["add", "replace", "remove", "move", "set_setting", "unset_setting", "set_meta"]);
const SOURCE_FIELDS = new Set(["signal_ids", "custom_sources", "directory_codes", "directory_sources", "source_kinds", "sources"]);
const KEY_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;
const MATCH = new Set<string>(SCOUT_MATCH_STRICTNESS);
const STATES = new Set(["runs_now", "pending_connect", "needs_build"]);

export type EditOp = Record<string, unknown>;

export type EditChatState = {
  sequenceId: string;
  versionId: string;
  contentHash: string;
  pendingOps: EditOp[];
  changeSummary: string;
  lastResult: Record<string, unknown> | null;
  stale: boolean;
};

export type RpcError = { code?: string | null; message?: string | null; details?: string | null; hint?: string | null } | null;
export type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: RpcError }>;

export type SignalLookup = {
  available: boolean;
  byId: Record<string, { source_refs?: string[] }>;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function pathOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function reasonIssue(value: unknown, required: boolean): string | null {
  const reason = text(value);
  if (!reason) return required ? "That change needs the client's reason." : null;
  if (reason.length < 5 || reason.length > 500) return "The reason needs to be between 5 and 500 characters.";
  return null;
}

function labelIssue(value: unknown, names: string[]): string | null {
  const label = text(value);
  if (!label) return null;
  const hit = names.some((name) => name.length >= 3 && label.toLowerCase().includes(name.toLowerCase()));
  if (hit || clientSurfaceLeak(label)) return SOURCE_LABEL_ISSUE;
  return null;
}

function emptyValue(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === "string" && !value.trim()) return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

function sourceRemoved(op: EditOp): boolean {
  const bags = [op, asRecord(op.internal), asRecord(asRecord(op.step)?.internal)].filter(Boolean) as Record<string, unknown>[];
  for (const bag of bags) {
    for (const key of SOURCE_FIELDS) {
      if (key in bag && Array.isArray(bag[key]) && bag[key].length === 0) return true;
    }
  }
  const path = pathOf(op.path).join(".").toLowerCase();
  if ((op.op === "unset_setting" || op.op === "set_setting") && /source/.test(path)) return true;
  if (op.op === "set_setting" && op.mode === "remove_value" && /source/.test(path)) return true;
  return false;
}

function pipelineSettingIssue(path: string[], value: unknown): string | null {
  const joined = path.join(".");
  if (joined === "settings.pipeline_settings.refuse_insolvent" && typeof value !== "boolean") return "refuse_insolvent must be true or false.";
  if (joined === "settings.pipeline_settings.match_strictness") {
    const match = text(value).toLowerCase();
    if (match === "strict") return "strict is not available.";
    if (!MATCH.has(match)) return "match_strictness must be events_only, signals_only or open.";
  }
  if (joined === "settings.pipeline_settings.daily_intake_limit") {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 1000) return "daily_intake_limit must be a whole number from 0 to 1000.";
  }
  return null;
}

function settingPathIssue(path: string[]): string | null {
  if (path.length < 2 || path.length > 8) return "A setting path needs between 2 and 8 parts.";
  if (path[0] === "internal_settings") return "Staff notes cannot be changed from this chat.";
  if (path[0] !== "settings") return "A setting path has to start with settings.";
  return null;
}

function internalSourceIssue(internal: unknown, replace: boolean): string | null {
  const row = asRecord(internal);
  if (!row) return internal == null ? null : "Sources have to be an object.";
  for (const key of Object.keys(row)) {
    if (!SOURCE_FIELDS.has(key)) return replace
      ? "A replace can only change the wording, the client's settings, or the sources."
      : "A new step can only name signal ids and custom sources.";
  }
  if (Array.isArray(row.providers) && row.providers.length) return "Do not name a provider. Use a plain description.";
  return null;
}

/** Portal checks before any engine call. Plain issues, no RPC. */
export function validateEditOps(input: unknown, options: { vocabulary?: SeqVocabulary; sourceNames?: string[] } = {}): {
  issues: string[];
  ops: EditOp[];
  summary: string;
  startOver: boolean;
} {
  const vocabulary = options.vocabulary ?? fallbackVocabulary();
  const names = options.sourceNames ?? [];
  const root = asRecord(input);
  const issues: string[] = [];
  if (!root) return { issues: ["Say what should change."], ops: [], summary: "", startOver: false };
  const summary = text(root.change_summary);
  if (!summary) issues.push("Add a one-line summary for the team.");
  if (summary.length > 300) issues.push("The summary needs to be 300 characters or fewer.");
  const listed = Array.isArray(root.ops) ? root.ops : null;
  if (!listed || listed.length < 1 || listed.length > 40) issues.push("Send between 1 and 40 changes.");
  const ops: EditOp[] = [];
  for (const item of listed ?? []) {
    const op = asRecord(item);
    if (!op || !OPS.has(text(op.op))) {
      issues.push("Each change needs a known action.");
      continue;
    }
    const kind = text(op.op);
    const reason = reasonIssue(op.reason, kind === "remove" || kind === "unset_setting" || (kind === "set_setting" && (emptyValue(op.value) || op.mode === "remove_value")) || sourceRemoved(op));
    if (reason) issues.push(reason);
    const label = labelIssue(op.client_label, names) || labelIssue(asRecord(op.step)?.client_label, names);
    if (label) issues.push(label);
    if (kind === "replace") {
      if (op.type != null || op.lane != null || op.step != null) issues.push("A replace cannot change the type or the lane.");
      if (!text(op.key)) issues.push("A replace needs the step key.");
      const internalIssue = internalSourceIssue(op.internal, true);
      if (internalIssue) issues.push(internalIssue);
    }
    if (kind === "add") {
      const step = asRecord(op.step);
      const type = text(step?.type);
      if (!step || !type || !text(step.client_label)) issues.push("A new step needs a type and a plain label.");
      if (type && !vocabulary.step_types.includes(type)) issues.push(`Step type ${type} is not used.`);
      if (!LANES.has(text(op.lane))) issues.push("A new step needs a lane.");
      const key = text(step?.key);
      if (key && !KEY_PATTERN.test(key)) issues.push("A step key uses letters, digits, _ or -.");
      const internalIssue = internalSourceIssue(step?.internal, false);
      if (internalIssue) issues.push(internalIssue);
    }
    if (kind === "remove" && !text(op.key)) issues.push("A removal needs the step key.");
    if (kind === "move" && !text(op.key)) issues.push("A move needs the step key.");
    if (kind === "set_setting" || kind === "unset_setting") {
      const path = pathOf(op.path);
      const pathIssue = settingPathIssue(path);
      if (pathIssue) issues.push(pathIssue);
      const settingIssue = pipelineSettingIssue(path, op.value);
      if (settingIssue) issues.push(settingIssue);
    }
    if (kind === "set_meta" && !text(op.name) && !text(op.client_label) && !text(op.audience_summary)) {
      issues.push("A rename needs the new name.");
    }
    ops.push(op);
  }
  const turnsOff = ops.some((op) => op.op === "set_setting" && pathOf(op.path).join(".") === "settings.pipeline_settings.refuse_insolvent" && op.value === false);
  if (turnsOff && !ops.some((op) => op.op === "remove" && op.key === INSOLVENCY_STEP_KEY && text(op.reason).length >= 5)) {
    issues.push("Turning insolvency off needs the insolvency step removed, with the client's reason.");
  }
  return { issues, ops, summary, startOver: root.start_over === true };
}

export function plainApplyIssue(error: { message?: string | null; details?: string | null } | null, fallback = NOT_SAVED_LINE): string {
  const message = text(error?.message);
  if (!message) return fallback;
  if (contactOrderRejected(message)) return /^fix before saving/i.test(message) ? message : `Fix before saving: ${message}`;
  if (/silently remove/i.test(message)) return "That change would remove something that is already built. Say which part to remove, and why.";
  if (/awaiting approval/i.test(message)) return AWAITING_LINE;
  const rewritten = message.replace(/\bop (\d+) \(([^)]+)\)/gi, "Change $1 ($2)");
  if (/sqlstate|\bPT\d{3}\b|\b42501\b|\b22023\b|\b55000\b/i.test(rewritten)) return fallback;
  return rewritten.slice(0, 400);
}

export function contentHashFromConflict(error: RpcError): string | null {
  const detail = text(error?.details);
  if (/^[A-Za-z0-9_-]{6,128}$/.test(detail)) return detail;
  const hint = error?.hint || "";
  const match = hint.match(/current_content_hash=([A-Za-z0-9_-]+)/);
  return match?.[1] || null;
}

export function applyEditArgs(input: {
  versionId: string;
  ops: EditOp[];
  hash: string;
  summary: string;
  dryRun: boolean;
  actAs: string | null;
}): Record<string, unknown> {
  return {
    p_version_id: input.versionId,
    p_ops: input.ops,
    p_expected_hash: input.hash,
    p_change_summary: input.summary || null,
    p_dry_run: input.dryRun,
    p_act_as_session: input.actAs,
  };
}

function slimStep(step: unknown): Record<string, unknown> | null {
  const row = asRecord(step);
  if (!row) return null;
  const state = text(row.state);
  return {
    key: text(row.key),
    lane: text(row.lane),
    type: text(row.type),
    label: text(row.label) || text(row.client_label),
    ...(STATES.has(state) ? { state } : {}),
  };
}

/** The model view. No hashes, version ids, provider names, or engine warnings. */
export function modelViewFromEngine(data: unknown, pending: number): { forModel: Record<string, unknown>; warnings: string[]; hash: string; already: boolean; versionId: string } {
  const row = asRecord(data) ?? {};
  const actions = Array.isArray(row.actions) ? row.actions.flatMap((item) => {
    const action = asRecord(item);
    if (!action) return [];
    return [{
      key: text(action.key),
      label: text(action.label),
      action: text(action.action),
      changed_fields: Array.isArray(action.changed_fields) ? action.changed_fields.filter((field): field is string => typeof field === "string") : [],
      reason: text(action.reason) || null,
    }];
  }) : [];
  const steps = Array.isArray(row.steps) ? row.steps.flatMap((item) => {
    const step = slimStep(item);
    return step ? [step] : [];
  }) : [];
  const unexplained = Array.isArray(row.unexplained_removals) ? row.unexplained_removals : [];
  const issues = unexplained.length ? ["A step or setting would be removed without the client asking. Say so and fix it before sending."] : [];
  const notes = steps.some((step) => step.state && step.state !== "runs_now") ? [CLIENT_NOT_RUNNING_LINE] : undefined;
  const warnings = Array.isArray(row.warnings) ? row.warnings.filter((item): item is string => typeof item === "string") : [];
  return {
    forModel: {
      ok: true,
      pending,
      actions,
      steps,
      settings_changed: Array.isArray(row.settings_changed) ? row.settings_changed.filter((item): item is string => typeof item === "string") : [],
      unexplained_removals: unexplained,
      issues,
      ...(notes ? { notes } : {}),
    },
    warnings,
    hash: text(row.content_hash) || text(row.would_be_content_hash),
    already: row.already_applied === true,
    versionId: text(row.version_id),
  };
}

export function pendingChangesText(result: Record<string, unknown> | null): string {
  const actions = Array.isArray(result?.actions) ? result.actions : [];
  const lines = actions.flatMap((item) => {
    const action = asRecord(item);
    if (!action) return [];
    const fields = Array.isArray(action.changed_fields) ? action.changed_fields.filter((field): field is string => typeof field === "string") : [];
    const reason = text(action.reason);
    return [`- ${text(action.label) || text(action.key)}: ${text(action.action)}${fields.length ? ` (${fields.join(", ")})` : ""}${reason ? ` — ${reason}` : ""}`];
  });
  const textBody = lines.join("\n");
  return textBody.length > 600 ? `${textBody.slice(0, 597)}...` : textBody;
}

export function draftFromEditSteps(steps: unknown, name = ""): ScoutDraft | null {
  const sequence = {
    client_label: name,
    steps: Array.isArray(steps) ? steps.map((step) => {
      const row = asRecord(step) ?? {};
      return { key: row.key, lane: row.lane, type: row.type, client_label: row.label || row.client_label };
    }) : [],
  };
  return visibleDraft(sequence).draft;
}

function opsWithSources(ops: EditOp[], resolved: SignalLookup): EditOp[] {
  const steps = ops.map((op) => asRecord(op.step) ?? { ...op, type: "signal", client_label: text(op.client_label) || "Step" });
  const applied = applySignalResolution({ steps }, resolved);
  const nextSteps = Array.isArray(applied.steps) ? applied.steps : steps;
  return ops.map((op, index) => {
    const step = asRecord(nextSteps[index]);
    if (!step) return op;
    const sourced = ensureInsolvencySources({ steps: [step] });
    const done = asRecord(Array.isArray(sourced.steps) ? sourced.steps[0] : null) ?? step;
    if (op.op === "add") return { ...op, step: done };
    if (op.op === "replace") {
      const internal = asRecord(done.internal);
      return internal ? { ...op, internal } : op;
    }
    return op;
  });
}

export async function attachResolvedSources(ops: EditOp[], lookup: (ids: string[]) => Promise<SignalLookup>): Promise<EditOp[]> {
  const ids = signalIdsIn({ steps: ops.map((op) => asRecord(op.step) ?? op) });
  if (!ids.length) return ops.map((op) => {
    if (op.op !== "add" && text(op.key) !== INSOLVENCY_STEP_KEY && text(asRecord(op.step)?.key) !== INSOLVENCY_STEP_KEY) return op;
    const step = asRecord(op.step) ?? { key: op.key, type: "signal", client_label: text(op.client_label) };
    const sourced = ensureInsolvencySources({ steps: [step] });
    const done = Array.isArray(sourced.steps) ? sourced.steps[0] : step;
    return op.op === "add" ? { ...op, step: done } : op;
  });
  return opsWithSources(ops, await lookup(ids));
}

function insolvencyResultIssue(ops: EditOp[], steps: Array<Record<string, unknown>>): string | null {
  const turnsOn = ops.some((op) => op.op === "set_setting" && pathOf(op.path).join(".") === "settings.pipeline_settings.refuse_insolvent" && op.value === true);
  if (turnsOn && !steps.some((step) => step.key === INSOLVENCY_STEP_KEY)) return "Leaving out companies in insolvency needs the insolvency step.";
  return null;
}

export function emptyEditState(sequenceId: string, versionId = "", contentHash = ""): EditChatState {
  return { sequenceId, versionId, contentHash, pendingOps: [], changeSummary: "", lastResult: null, stale: false };
}

export async function proposeSequenceEdits(input: {
  rpc: Rpc;
  state: EditChatState;
  toolInput: unknown;
  actAs: string | null;
  vocabulary?: SeqVocabulary;
  sourceNames?: string[];
  lookup?: (ids: string[]) => Promise<SignalLookup>;
}): Promise<{ state: EditChatState; forModel: Record<string, unknown>; draft: ScoutDraft | null; opCount: number; issueCount: number }> {
  const checked = validateEditOps(input.toolInput, { vocabulary: input.vocabulary, sourceNames: input.sourceNames });
  if (checked.issues.length || !input.state.versionId || !input.state.contentHash) {
    const issues = checked.issues.length ? checked.issues : ["I can't check that change just now. Please refresh the page and try again."];
    return { state: input.state, forModel: { ok: false, issues }, draft: null, opCount: checked.ops.length, issueCount: issues.length };
  }
  const resolved = input.lookup ? await attachResolvedSources(checked.ops, input.lookup) : checked.ops;
  const candidate = checked.startOver ? resolved : [...input.state.pendingOps, ...resolved];
  const applied = await input.rpc("apply_sequence_edits", applyEditArgs({
    versionId: input.state.versionId,
    ops: candidate,
    hash: input.state.contentHash,
    summary: checked.summary,
    dryRun: true,
    actAs: input.actAs,
  }));
  const body = asRecord(applied.data);
  if (applied.error || !body || body.ok === false) {
    const error = applied.error ?? asRecord(body?.error);
    const issues = [plainApplyIssue(error, "That change could not be checked.")];
    return { state: input.state, forModel: { ok: false, issues }, draft: null, opCount: candidate.length, issueCount: issues.length };
  }
  const viewed = modelViewFromEngine(applied.data, candidate.length);
  if (viewed.warnings.length) console.error(`scout_edit_ops_warning count=${viewed.warnings.length}`);
  const steps = Array.isArray(viewed.forModel.steps) ? viewed.forModel.steps as Array<Record<string, unknown>> : [];
  const insolvency = insolvencyResultIssue(candidate, steps);
  const unexplained = Array.isArray(viewed.forModel.unexplained_removals) ? viewed.forModel.unexplained_removals : [];
  if (insolvency || unexplained.length) {
    const issues = [...(viewed.forModel.issues as string[]), ...(insolvency ? [insolvency] : [])];
    return { state: input.state, forModel: { ...viewed.forModel, ok: false, issues }, draft: null, opCount: candidate.length, issueCount: issues.length };
  }
  const state: EditChatState = { ...input.state, pendingOps: candidate, changeSummary: checked.summary, lastResult: viewed.forModel, stale: false };
  return { state, forModel: viewed.forModel, draft: draftFromEditSteps(viewed.forModel.steps), opCount: candidate.length, issueCount: 0 };
}

async function submitApproval(rpc: Rpc, versionId: string, actAs: string | null): Promise<string | null> {
  const sent = await rpc("submit_sequence_for_approval", {
    p_version_id: versionId,
    p_note: "Sent from the Scout chat.",
    p_act_as_session: actAs,
  });
  if (!sent.error) return null;
  const message = text(sent.error.message);
  if (/awaiting approval/i.test(message)) return null;
  if (contactOrderRejected(message)) return plainApplyIssue(sent.error);
  return NOT_SAVED_LINE;
}

export async function submitSequenceEdits(input: {
  rpc: Rpc;
  state: EditChatState;
  actAs: string | null;
  summary?: string;
  beforeSubmit?: () => Promise<void>;
  reload?: () => Promise<{ versionId: string; contentHash: string } | null>;
}): Promise<{ state: EditChatState; forModel: Record<string, unknown>; saved: boolean }> {
  if (!input.state.pendingOps.length) {
    return { state: input.state, forModel: { ok: false, issues: [NO_PENDING_ISSUE] }, saved: false };
  }
  const summary = text(input.summary) || input.state.changeSummary;
  const applyOnce = (versionId: string, hash: string) => input.rpc("apply_sequence_edits", applyEditArgs({
    versionId,
    ops: input.state.pendingOps,
    hash,
    summary,
    dryRun: false,
    actAs: input.actAs,
  }));
  let versionId = input.state.versionId;
  let hash = input.state.contentHash;
  let applied = await applyOnce(versionId, hash);
  if (isVersionConflict(applied.error)) {
    const nextHash = contentHashFromConflict(applied.error) || "";
    const reloaded = input.reload ? await input.reload() : null;
    hash = reloaded?.contentHash || nextHash;
    versionId = reloaded?.versionId || versionId;
    if (!hash) {
      return { state: { ...input.state, stale: true }, forModel: { ok: false, issues: [EDIT_CONFLICT_LINE] }, saved: false };
    }
    const dry = await input.rpc("apply_sequence_edits", applyEditArgs({
      versionId, ops: input.state.pendingOps, hash, summary, dryRun: true, actAs: input.actAs,
    }));
    const dryBody = asRecord(dry.data);
    const unexplained = Array.isArray(dryBody?.unexplained_removals) ? dryBody.unexplained_removals : [];
    if (dry.error || dryBody?.ok === false || unexplained.length) {
      return { state: { ...input.state, stale: true }, forModel: { ok: false, issues: [EDIT_CONFLICT_LINE] }, saved: false };
    }
    applied = await applyOnce(versionId, hash);
    if (isVersionConflict(applied.error)) {
      return { state: { ...input.state, contentHash: hash, versionId, stale: true }, forModel: { ok: false, issues: [EDIT_CONFLICT_LINE] }, saved: false };
    }
  }
  const body = asRecord(applied.data);
  if (applied.error || !body || body.ok === false) {
    const error = applied.error ?? asRecord(body?.error);
    const message = text(error?.message);
    if (/silently remove/i.test(message)) console.error(`scout_edit_silent_removal ${text(error?.details).slice(0, 200)}`);
    return { state: input.state, forModel: { ok: false, issues: [plainApplyIssue(error)] }, saved: false };
  }
  const viewed = modelViewFromEngine(applied.data, input.state.pendingOps.length);
  if (viewed.warnings.length) console.error(`scout_edit_ops_warning count=${viewed.warnings.length}`);
  const nextVersion = viewed.versionId || versionId;
  const nextHash = viewed.hash || hash;
  if (input.beforeSubmit) await input.beforeSubmit();
  const submitIssue = await submitApproval(input.rpc, nextVersion, input.actAs);
  if (submitIssue) return { state: { ...input.state, versionId: nextVersion, contentHash: nextHash }, forModel: { ok: false, issues: [submitIssue] }, saved: false };
  console.info(JSON.stringify({ event: "scout_edit_ops", origin: "edit_ops", draft_saved: true, already_applied: viewed.already }));
  const state: EditChatState = { ...input.state, versionId: nextVersion, contentHash: nextHash, pendingOps: [], changeSummary: "", lastResult: null, stale: false };
  return { state, forModel: { ok: true, submitted: true }, saved: true };
}

/** A label-only replace. Every other step stays byte-for-byte the same. */
export function applyLabelReplace<T extends { key?: string; client_label?: string }>(steps: T[], key: string, label: string): T[] {
  return steps.map((step) => step.key === key ? { ...step, client_label: label } : step);
}

export type EditOpsMemory = {
  recall(userId: string, sessionId: string): Promise<EditChatState | null>;
  remember(userId: string, sessionId: string, state: EditChatState): Promise<void>;
};

function isEditState(value: unknown): value is EditChatState {
  const row = asRecord(value);
  return Boolean(row && typeof row.sequenceId === "string" && Array.isArray(row.pendingOps));
}

export function editOpsMemoryFrom(store: { get(key: string): Promise<unknown | null>; set(key: string, value: unknown): Promise<void> }): EditOpsMemory {
  const key = (userId: string, sessionId: string) => `edit-ops/${userId}/session/${sessionId}`;
  return {
    async recall(userId, sessionId) {
      if (!sessionId) return null;
      const found = await store.get(key(userId, sessionId));
      return isEditState(found) ? found : null;
    },
    async remember(userId, sessionId, state) {
      if (!sessionId) return;
      await store.set(key(userId, sessionId), state);
    },
  };
}
