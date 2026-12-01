import type { SupabaseClient } from "@supabase/supabase-js";
import { recordOutcomeArgs } from "@/lib/sales/outcome-args";
import { normaliseWebsite, upsertProfileArgs } from "@/lib/sales/profile-website";
import type {
  ActAsAuditRow,
  ActAsEndResult,
  ActAsSessionRow,
  ActAsStartInput,
  ActAsStartResult,
  DraftFeedbackInput,
  DraftFeedbackResult,
  BdmTask,
  LeadDetail,
  LeadSummary,
  MyProfile,
  MoveLeadStageResult,
  OutcomeInput,
  OutcomeResult,
  PreferenceList,
  PreferenceWriteResult,
  ProfileInput,
  ProfileWriteResult,
} from "@/lib/sales/types";

/**
 * Every sales RPC name lives here. Adjust a name in this map only.
 * `request_redraft` is present so the name stays easy to find, and the
 * method refuses to call it while the backend has the feature switched off.
 */
export const SALES_RPC = {
  listLeads: "list_leads",
  getLead: "get_lead",
  recordOutcome: "record_outcome",
  moveLeadStage: "move_lead_stage",
  getMyProfile: "get_my_profile",
  upsertMyProfile: "upsert_my_profile",
  listMyPreferences: "list_my_preferences",
  addPreference: "add_preference",
  updatePreference: "update_preference",
  deactivatePreference: "deactivate_preference",
  giveDraftFeedback: "give_draft_feedback",
  requestRedraft: "request_redraft",
  listMyFeedback: "list_my_feedback",
  listMyRedrafts: "list_my_redrafts",
  startActAs: "start_act_as",
  endActAs: "end_act_as",
  listActAsSessions: "list_act_as_sessions",
  getActAsAudit: "get_act_as_audit",
  listTasks: "list_tasks",
  createTask: "create_task",
  updateTask: "update_task",
  deleteTask: "delete_task",
} as const;

export class SalesError extends Error {
  code: string | null;

  constructor(message: string, code?: string | null) {
    super(message);
    this.name = "SalesError";
    this.code = code ?? null;
  }
}

function compact(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

async function call<T>(
  supabase: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await supabase.schema("sales").rpc(fn, compact(args));
  if (error) throw new SalesError(error.message, error.code);
  return data as T;
}

export function createSalesClient(supabase: SupabaseClient, actAsSession: string | null) {
  const session = actAsSession;

  return {
    names: SALES_RPC,

    listLeads(since?: string | null) {
      return call<LeadSummary[]>(supabase, SALES_RPC.listLeads, {
        p_since: since ?? null,
        p_act_as_session: session,
      });
    },

    getLead(publishedLeadId: string) {
      return call<LeadDetail>(supabase, SALES_RPC.getLead, {
        p_published_lead_id: publishedLeadId,
        p_act_as_session: session,
      });
    },

    recordOutcome(input: OutcomeInput) {
      return call<OutcomeResult>(supabase, SALES_RPC.recordOutcome, recordOutcomeArgs(input, session));
    },

    moveLeadStage(input: {
      publishedLeadId: string;
      toState: string;
      reasonCode?: string | null;
      occurredAt?: string | null;
      note?: string | null;
      dealValueGbp?: number | null;
    }) {
      const args: Record<string, unknown> = {
        p_published_lead_id: input.publishedLeadId,
        p_to_state: input.toState,
        p_act_as_session: session,
      };
      if (input.reasonCode) args.p_reason_code = input.reasonCode;
      if (input.occurredAt) args.p_occurred_at = input.occurredAt;
      if (input.note) args.p_note = input.note;
      if (input.dealValueGbp != null) args.p_deal_value_gbp = input.dealValueGbp;
      return call<MoveLeadStageResult>(supabase, SALES_RPC.moveLeadStage, args);
    },

    listTasks(input?: { dueBefore?: string | null; status?: "open" | "done" | "snoozed" | null }) {
      const args: Record<string, unknown> = {};
      if (input?.dueBefore) args.p_due_before = input.dueBefore;
      if (input?.status) args.p_status = input.status;
      args.p_act_as_session = session;
      return call<BdmTask[]>(supabase, SALES_RPC.listTasks, args);
    },

    createTask(input: { leadId?: string | null; title: string; dueAt?: string | null; type?: BdmTask["type"]; note?: string | null }) {
      const args: Record<string, unknown> = { p_title: input.title, p_type: input.type ?? "other" };
      if (input.leadId) args.p_lead_id = input.leadId;
      if (input.dueAt) args.p_due_at = input.dueAt;
      if (input.note) args.p_note = input.note;
      args.p_act_as_session = session;
      return call<{ applied: boolean; error?: string; task?: BdmTask }>(supabase, SALES_RPC.createTask, args);
    },

    updateTask(input: {
      taskId: string;
      status?: "open" | "done" | "snoozed" | null;
      dueAt?: string | null;
      snoozedUntil?: string | null;
      title?: string | null;
      note?: string | null;
    }) {
      const args: Record<string, unknown> = { p_task_id: input.taskId };
      if (input.status) args.p_status = input.status;
      if (input.dueAt) args.p_due_at = input.dueAt;
      if (input.snoozedUntil) args.p_snoozed_until = input.snoozedUntil;
      if (input.title) args.p_title = input.title;
      if (input.note != null) args.p_note = input.note;
      args.p_act_as_session = session;
      return call<{ applied: boolean; error?: string; task?: BdmTask }>(supabase, SALES_RPC.updateTask, args);
    },

    deleteTask(taskId: string) {
      return call<{ applied: boolean; error?: string; deleted_task_id?: string }>(supabase, SALES_RPC.deleteTask, {
        p_task_id: taskId,
        p_act_as_session: session,
      });
    },

    getMyProfile() {
      return call<MyProfile>(supabase, SALES_RPC.getMyProfile, {
        p_act_as_session: session,
      });
    },

    upsertMyProfile(input: ProfileInput, website?: { enabled: boolean; value?: string | null; clientId?: string | null }) {
      return call<ProfileWriteResult>(supabase, SALES_RPC.upsertMyProfile, upsertProfileArgs(input, session, website));
    },

    setClientWebsite(clientId: string, website: string) {
      return call<ProfileWriteResult>(supabase, SALES_RPC.upsertMyProfile, {
        p_website: normaliseWebsite(website),
        p_client_id: clientId,
        p_act_as_session: session,
      });
    },

    listMyPreferences(includeInactive: boolean, clientId?: string | null) {
      return call<PreferenceList>(supabase, SALES_RPC.listMyPreferences, {
        p_include_inactive: includeInactive,
        p_client_id: clientId ?? null,
        p_act_as_session: session,
      });
    },

    addPreference(instruction: string, scope: "user" | "client", clientId?: string | null) {
      return call<PreferenceWriteResult>(supabase, SALES_RPC.addPreference, {
        p_instruction: instruction,
        p_scope: scope,
        p_client_id: clientId ?? null,
        p_act_as_session: session,
      });
    },

    updatePreference(preferenceId: string, instruction: string) {
      return call<PreferenceWriteResult>(supabase, SALES_RPC.updatePreference, {
        p_preference_id: preferenceId,
        p_instruction: instruction,
        p_act_as_session: session,
      });
    },

    deactivatePreference(preferenceId: string) {
      return call<PreferenceWriteResult>(supabase, SALES_RPC.deactivatePreference, {
        p_preference_id: preferenceId,
        p_act_as_session: session,
      });
    },

    giveDraftFeedback(input: DraftFeedbackInput) {
      return call<DraftFeedbackResult>(supabase, SALES_RPC.giveDraftFeedback, {
        p_published_lead_id: input.publishedLeadId,
        p_rating: input.rating ?? null,
        p_thumbs: input.thumbs ?? null,
        p_categories: input.categories ?? null,
        p_comment: input.comment ?? null,
        p_suggested_rewrite: input.suggestedRewrite ?? null,
        p_apply_as_preference: input.applyAsPreference ?? false,
        p_preference_text: input.preferenceText ?? null,
        p_person_id: input.personId ?? null,
        p_asset: input.asset ?? "overall",
        p_redraft_request_id: null,
        p_act_as_session: session,
      });
    },

    /**
     * The backend still exposes this function, and it is switched off.
     * The seat does not call it.
     */
    requestRedraft(): never {
      throw new SalesError(
        `${SALES_RPC.requestRedraft} is disabled. Drafts are reviewed by a person; a redraft is not requested from the seat.`,
        "disabled",
      );
    },

    startActAs(input: ActAsStartInput) {
      return call<ActAsStartResult>(supabase, SALES_RPC.startActAs, {
        p_target_user_id: input.targetUserId,
        p_reason: input.reason,
        p_mode: input.mode ?? "full",
        p_client_id: input.clientId ?? null,
        p_expires_at: input.expiresAt ?? null,
      });
    },

    endActAs(sessionId: string) {
      return call<ActAsEndResult>(supabase, SALES_RPC.endActAs, {
        p_session_id: sessionId,
      });
    },

    listActAsSessions(since?: string | null) {
      return call<ActAsSessionRow[]>(supabase, SALES_RPC.listActAsSessions, {
        p_since: since ?? null,
        p_act_as_session: session,
      });
    },

    getActAsAudit(sessionId: string) {
      return call<ActAsAuditRow[]>(supabase, SALES_RPC.getActAsAudit, {
        p_session_id: sessionId,
        p_act_as_session: session,
      });
    },
  };
}

export type SalesClient = ReturnType<typeof createSalesClient>;
