import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ActAsAuditRow,
  ActAsEndResult,
  ActAsSessionRow,
  ActAsStartInput,
  ActAsStartResult,
  DraftFeedbackInput,
  DraftFeedbackResult,
  LeadDetail,
  LeadSummary,
  MyProfile,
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
      return call<OutcomeResult>(supabase, SALES_RPC.recordOutcome, {
        p_published_lead_id: input.publishedLeadId,
        p_event: input.event,
        p_reason_code: input.reasonCode ?? null,
        p_note: input.note ?? null,
        p_deal_value_gbp: input.dealValueGbp ?? null,
        p_occurred_at: input.occurredAt ?? null,
        p_person_id: input.personId ?? null,
        p_act_as_session: session,
      });
    },

    getMyProfile() {
      return call<MyProfile>(supabase, SALES_RPC.getMyProfile, {
        p_act_as_session: session,
      });
    },

    upsertMyProfile(input: ProfileInput) {
      return call<ProfileWriteResult>(supabase, SALES_RPC.upsertMyProfile, {
        p_display_name: input.display_name,
        p_job_title: input.job_title,
        p_area_covered: input.area_covered,
        p_phone: input.phone,
        p_linkedin_url: input.linkedin_url,
        p_about: input.about,
        p_products_focus: input.products_focus,
        p_tone_preferences: input.tone_preferences,
        p_sign_off: input.sign_off,
        p_languages: input.languages,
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
