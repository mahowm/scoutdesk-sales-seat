import type { SupabaseClient } from "@supabase/supabase-js";
import { draftMatchSaveError, draftStrictnessError, matchStrictnessArgs, matchStrictnessError, type MatchStrictness } from "@/lib/admin/match-strictness";
import { dailyIntakeLimitArgs, intakeLimitError } from "@/lib/sequences/intake";
import { salesStaffCall, SequenceError } from "@/lib/sequences/api";

const ADMIN_RPC = {
  counts: "admin_sequence_counts",
  queue: "admin_sequence_queue",
  review: "admin_get_sequence_review",
  approve: "admin_approve_sequence_version",
  changes: "admin_request_sequence_changes",
  reject: "admin_reject_sequence_version",
  connectorQueue: "admin_connector_queue",
  updateConnector: "admin_update_connector_queue",
  setDailyIntake: "admin_set_daily_intake_limit",
  setMatchStrictness: "admin_set_match_strictness",
  setDraftMatchStrictness: "admin_set_draft_match_strictness",
} as const;

export function adminSequenceCounts(supabase: SupabaseClient) {
  return salesStaffCall(supabase, ADMIN_RPC.counts, {});
}

export function adminSequenceQueue(supabase: SupabaseClient, status: string, clientId?: string | null) {
  return salesStaffCall(supabase, ADMIN_RPC.queue, {
    p_status: status || "awaiting_approval",
    p_client_id: clientId || null,
  });
}

export function adminSequenceReview(supabase: SupabaseClient, versionId: string) {
  return salesStaffCall(supabase, ADMIN_RPC.review, { p_version_id: versionId });
}

export function adminApproveSequence(
  supabase: SupabaseClient,
  input: {
    versionId: string;
    note?: string;
    liveBy?: string | null;
    setupTasks?: string[] | null;
    acknowledgeRemovals?: string[] | null;
  },
) {
  const args: Record<string, unknown> = {
    p_version_id: input.versionId,
    p_note: input.note || null,
    p_live_by: input.liveBy || null,
    p_setup_tasks: input.setupTasks ?? null,
  };
  if (input.acknowledgeRemovals && input.acknowledgeRemovals.length > 0) {
    args.p_acknowledge_removals = input.acknowledgeRemovals;
  }
  return salesStaffCall(supabase, ADMIN_RPC.approve, args);
}

export async function adminRequestChanges(supabase: SupabaseClient, input: { versionId: string; note: string; stepKey?: string | null; reason?: string | null }) {
  const base = {
    p_version_id: input.versionId,
    p_note: input.note,
    p_step_key: input.stepKey || null,
  };
  if (!input.reason) return salesStaffCall(supabase, ADMIN_RPC.changes, base);
  try {
    return await salesStaffCall(supabase, ADMIN_RPC.changes, { ...base, p_review_reason_code: input.reason });
  } catch (err) {
    if (err instanceof SequenceError && err.missing) {
      return salesStaffCall(supabase, ADMIN_RPC.changes, { ...base, p_note: `Review reason: ${input.reason}. ${input.note}` });
    }
    throw err;
  }
}

export async function adminRejectSequence(supabase: SupabaseClient, input: { versionId: string; reason: string; note: string }) {
  const base = {
    p_version_id: input.versionId,
    p_reason: input.reason,
    p_note: input.note,
  };
  try {
    return await salesStaffCall(supabase, ADMIN_RPC.reject, { ...base, p_review_reason_code: input.reason });
  } catch (err) {
    if (err instanceof SequenceError && err.missing) return salesStaffCall(supabase, ADMIN_RPC.reject, base);
    throw err;
  }
}

export function staffPauseSequence(supabase: SupabaseClient, sequenceId: string, reason: string) {
  return salesStaffCall(supabase, "pause_sequence", { p_sequence_id: sequenceId, p_reason: reason || null });
}

export function adminConnectorQueue(supabase: SupabaseClient, status?: string | null) {
  return salesStaffCall(supabase, ADMIN_RPC.connectorQueue, { p_status: status || null });
}

export function adminUpdateConnector(supabase: SupabaseClient, input: { id: string; status: string; note?: string }) {
  return salesStaffCall(supabase, ADMIN_RPC.updateConnector, {
    p_id: input.id,
    p_status: input.status,
    p_note: input.note || null,
  });
}

export async function setMatchStrictness(
  supabase: SupabaseClient,
  input: { sequenceId: string; value: MatchStrictness | null; reason: string },
) {
  const { data, error } = await supabase.schema("sales").rpc(
    ADMIN_RPC.setMatchStrictness,
    matchStrictnessArgs(input),
  );
  if (error) throw new SequenceError(matchStrictnessError(error.code, error.message), error.code);
  return data;
}

export async function setDraftMatchStrictness(
  supabase: SupabaseClient,
  input: { sequenceId: string; value: MatchStrictness | null; reason: string },
) {
  const { data, error } = await supabase.schema("sales").rpc(
    ADMIN_RPC.setDraftMatchStrictness,
    matchStrictnessArgs(input),
  );
  if (error) throw new SequenceError(draftStrictnessError(error), error.code);
  return data;
}

export async function setDailyIntakeLimit(
  supabase: SupabaseClient,
  input: { sequenceId: string; limit: number; reason: string },
) {
  const { data, error } = await supabase.schema("sales").rpc(
    ADMIN_RPC.setDailyIntake,
    dailyIntakeLimitArgs(input),
  );
  if (error) throw new SequenceError(intakeLimitError(error.code, error.message), error.code);
  return data;
}

export function staffResumeSequence(supabase: SupabaseClient, sequenceId: string, note: string) {
  return salesStaffCall(supabase, "resume_sequence", { p_sequence_id: sequenceId, p_note: note || null });
}

export async function staffSaveDraft(
  supabase: SupabaseClient,
  input: { sequenceId: string; expectedVersion: number; definition: Record<string, unknown>; changeSummary?: string | null },
) {
  const { data, error } = await supabase.schema("sales").rpc("save_sequence_draft", {
    p_sequence_id: input.sequenceId,
    p_definition: input.definition,
    p_expected_version: input.expectedVersion,
    ...(input.changeSummary ? { p_change_summary: input.changeSummary } : {}),
  });
  if (error) throw new SequenceError(draftMatchSaveError(error), error.code);
  return data;
}

/** Sends a draft for approval. An admin can then approve it straight away. */
export function staffSubmitForApproval(supabase: SupabaseClient, versionId: string, note?: string | null) {
  return salesStaffCall(supabase, "submit_sequence_for_approval", { p_version_id: versionId, p_note: note || null });
}

/** Pulls a draft or awaiting version back. Any open Scout chat on it is closed by the engine. */
export function staffWithdrawVersion(supabase: SupabaseClient, versionId: string, note: string) {
  return salesStaffCall(supabase, "withdraw_sequence_version", { p_version_id: versionId, p_note: note });
}
