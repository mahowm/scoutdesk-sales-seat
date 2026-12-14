import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isMissingSequenceRpc,
  linkCallArgs,
  sequenceErrorText,
  type SequenceCard,
} from "@/lib/sequences/model";
import { stepSaveErrorFromResult } from "@/lib/sequences/save-error";

/** Every sequence RPC name lives here. Client calls add p_act_as_session last. Staff calls omit it. */
export const SEQUENCE_RPC = {
  listSequences: "list_sequences",
  getSequence: "get_sequence",
  diffVersion: "diff_sequence_version",
  createDraft: "create_sequence_draft",
  scoutCreate: "scout_create_sequence",
  startEdit: "start_sequence_edit",
  saveDraft: "save_sequence_draft",
  submit: "submit_sequence_for_approval",
  withdraw: "withdraw_sequence_version",
  pause: "pause_sequence",
  resume: "resume_sequence",
  setLink: "set_sequence_link",
  archive: "archive_sequence",
  comment: "comment_sequence",
  scoutThread: "scout_pipeline_thread",
  listNotifications: "list_notifications",
  markNotificationsRead: "mark_notifications_read",
  notificationCounts: "notification_counts",
} as const;

export class SequenceError extends Error {
  code: string | null;
  missing: boolean;

  constructor(message: string, code?: string | null) {
    super(message);
    this.name = "SequenceError";
    this.code = code ?? null;
    this.missing = isMissingSequenceRpc(code, message);
  }
}

function compact(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

async function rpc(supabase: SupabaseClient, name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("sales").rpc(name, args);
  if (error) throw new SequenceError(sequenceErrorText(error.code, error.message), error.code);
  const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  if (row && row.applied === false) {
    const message = typeof row.error === "string" ? row.error : null;
    throw new SequenceError(sequenceErrorText(null, message));
  }
  return data;
}

function clientCall(supabase: SupabaseClient, name: string, args: Record<string, unknown>, session: string | null) {
  return rpc(supabase, name, { ...compact(args), p_act_as_session: session });
}

export function salesStaffCall(supabase: SupabaseClient, name: string, args: Record<string, unknown>) {
  return rpc(supabase, name, compact(args));
}

export type SequenceList = { sequences: unknown; can_edit?: boolean; counts?: Record<string, number> };

export function listSequences(supabase: SupabaseClient, session: string | null, input: { status?: string; includeArchived?: boolean } = {}) {
  return clientCall(supabase, SEQUENCE_RPC.listSequences, {
    p_status: input.status || null,
    p_include_archived: input.includeArchived ?? false,
  }, session) as Promise<SequenceList>;
}

export function getSequence(supabase: SupabaseClient, session: string | null, refOrId: string) {
  return clientCall(supabase, SEQUENCE_RPC.getSequence, { p_ref_or_id: refOrId }, session);
}

export function diffSequenceVersion(supabase: SupabaseClient, session: string | null, versionId: string, against?: string | null) {
  return clientCall(supabase, SEQUENCE_RPC.diffVersion, {
    p_version_id: versionId,
    p_against_version_id: against ?? null,
  }, session);
}

export function createSequenceDraft(
  supabase: SupabaseClient,
  session: string | null,
  input: {
    clientId: string;
    name: string;
    clientLabel?: string;
    audience?: string;
    linked?: string | null;
    linkKind?: string;
    linkBack?: boolean;
  },
) {
  return clientCall(supabase, SEQUENCE_RPC.createDraft, {
    p_client_id: input.clientId,
    p_name: input.name,
    p_client_label: input.clientLabel || null,
    p_audience_summary: input.audience || null,
    p_linked_sequence: input.linked || null,
    p_link_kind: input.linked ? (input.linkKind || "leads_sold_to") : null,
    p_link_back: input.linkBack === true,
  }, session);
}

export function scoutCreateSequence(supabase: SupabaseClient, session: string | null, clientId: string, handoff: unknown) {
  return clientCall(supabase, SEQUENCE_RPC.scoutCreate, { p_client_id: clientId, p_handoff: handoff }, session);
}

export function startSequenceEdit(supabase: SupabaseClient, session: string | null, sequenceId: string) {
  return clientCall(supabase, SEQUENCE_RPC.startEdit, { p_sequence_id: sequenceId }, session);
}

/** Staff omit act-as. A client call, or staff acting as a client, sends it. */
export function scoutPipelineThread(
  supabase: SupabaseClient,
  session: string | null,
  input: { sequenceId: string; limit?: number; before?: number | null; scoutSessionId?: string | null },
  staff = false,
) {
  const args = {
    p_sequence_id: input.sequenceId,
    p_limit: input.limit ?? 50,
    p_before: input.before ?? null,
    p_scout_session_id: input.scoutSessionId ?? null,
  };
  if (staff && !session) return salesStaffCall(supabase, SEQUENCE_RPC.scoutThread, args);
  return clientCall(supabase, SEQUENCE_RPC.scoutThread, args, session);
}

export function saveSequenceDraft(
  supabase: SupabaseClient,
  session: string | null,
  input: {
    sequenceId: string;
    expectedVersion: number;
    definition?: Record<string, unknown> | null;
    name?: string | null;
    clientLabel?: string | null;
    audience?: string | null;
  },
) {
  const args: Record<string, unknown> = {
    p_sequence_id: input.sequenceId,
    p_definition: input.definition === undefined ? null : input.definition,
    p_expected_version: input.expectedVersion,
  };
  if (input.name != null) args.p_name = input.name;
  if (input.clientLabel != null) args.p_client_label = input.clientLabel;
  if (input.audience != null) args.p_audience_summary = input.audience;
  return clientCall(supabase, SEQUENCE_RPC.saveDraft, args, session).then((data) => {
    const refused = stepSaveErrorFromResult(data);
    if (refused) throw refused;
    return data;
  });
}

export function submitSequence(supabase: SupabaseClient, session: string | null, versionId: string, note: string) {
  return clientCall(supabase, SEQUENCE_RPC.submit, { p_version_id: versionId, p_note: note || null }, session);
}

export function withdrawSequence(supabase: SupabaseClient, session: string | null, versionId: string, note: string) {
  return clientCall(supabase, SEQUENCE_RPC.withdraw, { p_version_id: versionId, p_note: note || null }, session);
}

export function pauseSequence(supabase: SupabaseClient, session: string | null, sequenceId: string, reason: string) {
  return clientCall(supabase, SEQUENCE_RPC.pause, { p_sequence_id: sequenceId, p_reason: reason || null }, session);
}

export function resumeSequence(supabase: SupabaseClient, session: string | null, sequenceId: string, note: string) {
  return clientCall(supabase, SEQUENCE_RPC.resume, { p_sequence_id: sequenceId, p_note: note || null }, session);
}

export async function setSequenceLink(
  supabase: SupabaseClient,
  session: string | null,
  input: { sequenceId: string; linked: string | null; kind?: string; linkBack?: boolean },
) {
  try {
    return await clientCall(supabase, SEQUENCE_RPC.setLink, linkCallArgs(input), session);
  } catch (err) {
    if (err instanceof SequenceError && err.code === "55000") throw new SequenceError(sequenceErrorText("55000", err.message, "link"), "55000");
    throw err;
  }
}

export function archiveSequence(supabase: SupabaseClient, session: string | null, sequenceId: string, reason: string) {
  return clientCall(supabase, SEQUENCE_RPC.archive, { p_sequence_id: sequenceId, p_reason: reason || null }, session);
}

export function commentSequence(
  supabase: SupabaseClient,
  session: string | null,
  input: { sequenceId: string; body: string; versionId?: string | null; stepKey?: string | null },
) {
  return clientCall(supabase, SEQUENCE_RPC.comment, {
    p_sequence_id: input.sequenceId,
    p_body: input.body,
    p_version_id: input.versionId ?? null,
    p_step_key: input.stepKey || null,
    p_visibility: "client",
  }, session);
}

export function notificationCounts(supabase: SupabaseClient, session: string | null) {
  return clientCall(supabase, SEQUENCE_RPC.notificationCounts, {}, session);
}

export function listNotifications(supabase: SupabaseClient, session: string | null, unreadOnly = true) {
  return clientCall(supabase, SEQUENCE_RPC.listNotifications, {
    p_unread_only: unreadOnly,
    p_limit: 50,
  }, session);
}

/**
 * Null ids mark every unread notification for the signed-in caller.
 * Act-as is refused by the function, so this never sends p_act_as_session.
 */
export function markNotificationsRead(supabase: SupabaseClient, ids: string[] | null) {
  return salesStaffCall(supabase, SEQUENCE_RPC.markNotificationsRead, { p_ids: ids });
}

export type { SequenceCard };
