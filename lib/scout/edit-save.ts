import type { HandoffSequence } from "@/lib/scout/handoff";
import { readPipelineContext } from "@/lib/scout/v2/pipeline-context";
import { handoffSaveIssue, internalSettingsShapeRejected, logRejectedInternalField } from "@/lib/scout/v2/submit";

/** Shown when an edit chat must not take the save. Plain British English. */
export const EDIT_SAVE_REFUSED_LINE = "That change couldn't be saved. Please try again.";

/** Logged when a v1 turn tries to save an edit chat. */
export const EDIT_V1_SAVE_TAG = "scout_edit_v1_save_refused";

/** Logged when a save would drop step keys that are already on the draft. */
export const EDIT_STEP_DROP_TAG = "scout_edit_step_drop_refused";

/**
 * The client line when a colleague saved the draft between our read and our write.
 * The engine code stays in the staff log.
 */
export const EDIT_CONFLICT_LINE = "Someone else just changed this lead pipeline. Refresh the page, then send it again.";

/**
 * An edit keeps the stored name unless the client said the new one.
 * A step label or a tidier phrase from Scout is not a rename.
 */
export function retainPipelineName(
  entry: HandoffSequence,
  existing: { name: string; clientLabel: string },
  clientSaid: string,
): HandoffSequence {
  const next: HandoffSequence = { ...entry };
  const said = clientSaid.toLowerCase();
  const choose = (proposed: unknown, stored: string): string | undefined => {
    const kept = stored.trim();
    const incoming = typeof proposed === "string" ? proposed.trim() : "";
    if (!kept) return incoming || undefined;
    if (incoming && incoming.toLowerCase() !== kept.toLowerCase() && incoming.length >= 3 && said.includes(incoming.toLowerCase())) return incoming;
    return kept;
  };
  const name = choose(next.name, existing.name);
  const label = choose(next.client_label, existing.clientLabel);
  if (name) next.name = name;
  if (label) next.client_label = label;
  return next;
}

/** A new chat still creates a lead pipeline. Only an edit chat saves the existing draft. */
export function saveRoute(purpose: string | null): "draft" | "create" {
  return purpose === "edit_sequence" ? "draft" : "create";
}

/** Step keys on a definition, in order, without blanks or duplicates. */
export function stepKeysFrom(steps: unknown): string[] {
  if (!Array.isArray(steps)) return [];
  const keys: string[] = [];
  for (const step of steps) {
    const row = asRecord(step);
    const raw = row?.key ?? row?.step_key;
    const key = typeof raw === "string" ? raw.trim() : "";
    if (key && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

/** Step keys on the draft this chat is editing. Latest structure wins, then the sequence. */
export function storedDraftStepKeys(context: unknown): string[] {
  const pipeline = asRecord(readPipelineContext(context).value);
  const latest = stepKeysFrom(asRecord(asRecord(pipeline?.structure)?.latest)?.steps);
  if (latest.length) return latest;
  return stepKeysFrom(asRecord(pipeline?.sequence)?.steps);
}

/**
 * Keys on the current draft that the outgoing definition does not keep.
 * A save that sends the whole list, including an added step, drops nothing.
 */
export function droppedStepKeys(existing: string[], outgoing: unknown): string[] {
  const next = new Set(stepKeysFrom(asRecord(outgoing)?.steps));
  return existing.filter((key) => key && !next.has(key));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/**
 * The edit save replaces the whole draft. Explicit pipeline settings are
 * copied on so a missing strictness, intake or insolvency key is not cleared.
 * Links are not part of this call. A failed signal lookup leaves `internal`
 * off, which keeps the sources already stored on the step.
 */
export function prepareEditDefinition(entry: HandoffSequence, options: {
  explicit?: Record<string, unknown> | null;
  signalsResolved: boolean;
}): HandoffSequence {
  const copy: HandoffSequence = { ...entry };
  delete copy.linked_ref;
  delete copy.link_kind;
  delete copy.link_back;
  delete copy.linked_sequence;
  const settings = { ...(asRecord(copy.settings) ?? {}) };
  const pipeline = { ...(asRecord(settings.pipeline_settings) ?? {}), ...(options.explicit ?? {}) };
  settings.pipeline_settings = pipeline;
  copy.settings = settings;
  if (!options.signalsResolved && Array.isArray(copy.steps)) {
    copy.steps = copy.steps.map((step) => {
      if (!step || typeof step !== "object") return step;
      const row = { ...(step as Record<string, unknown>) };
      delete row.internal;
      return row;
    });
  }
  return copy;
}

/** p_definition is the handoff entry itself. There is no sequences wrapper. */
export function editDraftArgs(input: {
  entry: HandoffSequence;
  sequenceId: string;
  expectedVersion: number;
  actAs: string | null;
}): Record<string, unknown> {
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    p_sequence_id: input.sequenceId,
    p_definition: input.entry,
    p_expected_version: input.expectedVersion,
    p_change_summary: text(input.entry.change_summary),
    p_name: text(input.entry.name),
    p_client_label: text(input.entry.client_label),
    p_audience_summary: text(input.entry.audience_summary),
    p_act_as_session: input.actAs,
  };
}

export function isVersionConflict(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false;
  const code = error.code || "";
  const message = error.message || "";
  return code === "PT409" || code === "409" || /\bPT409\b/.test(message);
}

type RpcError = { code?: string | null; message?: string | null; details?: string | null; hint?: string | null } | null;

/** The engine sentence, including the detail field PostgREST keeps beside message. */
export function rpcErrorText(error: RpcError, fallback: string): string {
  const parts = [error?.message, error?.details, error?.hint].map((item) => item?.trim() || "").filter(Boolean);
  return parts.join(" ") || fallback;
}
type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: RpcError }>;

export function versionIdFromSave(data: unknown, fallback: string | null): string {
  const row = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : null;
  return typeof row?.version_id === "string" && row.version_id ? row.version_id : (fallback || "");
}

/** The draft version returned by start_sequence_edit. That is p_expected_version. */
export function draftVersionFromStart(data: unknown): { expectedVersion: number; versionId: string | null } | null {
  const row = asRecord(data);
  if (!row || typeof row.version !== "number") return null;
  return {
    expectedVersion: row.version,
    versionId: typeof row.version_id === "string" && row.version_id ? row.version_id : null,
  };
}

/**
 * save_sequence_draft, then the caller submits that version. A PT409 means the
 * expected version is stale: the caller refetches it with start_sequence_edit
 * and tries once more. A second conflict is the plain line, with no engine code.
 */
export async function saveEditDraft(
  rpc: Rpc,
  input: {
    entry: HandoffSequence;
    sequenceId: string;
    expectedVersion: number;
    versionId: string | null;
    actAs: string | null;
    reload: () => Promise<{ expectedVersion: number; versionId: string | null } | null>;
  },
): Promise<{ data: unknown; versionId: string; conflict: boolean; error: string | null }> {
  const shape = handoffSaveIssue(input.entry);
  if (shape) {
    logRejectedInternalField(input.entry, shape);
    return { data: null, versionId: "", conflict: false, error: shape };
  }
  let expected = input.expectedVersion;
  let fallback = input.versionId;
  let saved = await rpc("save_sequence_draft", editDraftArgs({
    entry: input.entry,
    sequenceId: input.sequenceId,
    expectedVersion: expected,
    actAs: input.actAs,
  }));
  if (isVersionConflict(saved.error)) {
    const next = await input.reload();
    if (!next) return { data: null, versionId: "", conflict: true, error: EDIT_CONFLICT_LINE };
    expected = next.expectedVersion;
    fallback = next.versionId;
    saved = await rpc("save_sequence_draft", editDraftArgs({
      entry: input.entry,
      sequenceId: input.sequenceId,
      expectedVersion: expected,
      actAs: input.actAs,
    }));
  }
  if (isVersionConflict(saved.error)) return { data: saved.data, versionId: "", conflict: true, error: EDIT_CONFLICT_LINE };
  if (saved.error) {
    const text = rpcErrorText(saved.error, "The lead pipeline was not saved.");
    if (saved.error.code === "22023" && internalSettingsShapeRejected(text)) logRejectedInternalField(input.entry, text);
    return { data: saved.data, versionId: "", conflict: false, error: text };
  }
  const versionId = versionIdFromSave(saved.data, fallback);
  if (!versionId) return { data: saved.data, versionId: "", conflict: false, error: "The lead pipeline was not saved." };
  return { data: saved.data, versionId, conflict: false, error: null };
}
