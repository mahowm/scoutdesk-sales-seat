import type { SupabaseClient } from "@supabase/supabase-js";
import { friendlyAdminMessage, type AdminCan } from "@/lib/admin/access";
import { heldDecisionArgs } from "@/lib/admin/held-decisions";
import { preregisterRpcArgs } from "@/lib/admin/preregister";

/**
 * Staff admin calls. Every name is from docs/admin-api-contract.md.
 * They POST through schema `sales` on the signed-in aal2 session.
 * admin_decide_held_lead sends p_act_as_session. The other calls do not.
 */

export class AdminApiError extends Error {
  code: string | null;
  constructor(message: string, code?: string | null) {
    super(message);
    this.name = "AdminApiError";
    this.code = code ?? null;
  }
}

export type AdminWhoami = {
  user_id: string;
  email: string | null;
  display_name: string | null;
  role: string;
  can: AdminCan;
};

function defined(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

async function call<T>(supabase: SupabaseClient, name: string, params?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.schema("sales").rpc(name, params ?? {});
  if (error) throw new AdminApiError(friendlyAdminMessage(error.code, error.message), error.code);
  return data as T;
}

export function adminWhoami(supabase: SupabaseClient) {
  return call<AdminWhoami>(supabase, "admin_whoami");
}

export function adminDashboard(supabase: SupabaseClient) {
  return call<Record<string, unknown>>(supabase, "admin_dashboard");
}

export function adminListClients(supabase: SupabaseClient) {
  return call<Record<string, unknown>[]>(supabase, "admin_list_clients");
}

export function adminGetClient(supabase: SupabaseClient, clientId: string) {
  return call<Record<string, unknown>>(supabase, "admin_get_client", { p_client_id: clientId });
}

export function adminGetClientSuspension(supabase: SupabaseClient, clientId: string) {
  return call<{ suspended?: boolean; last?: Record<string, unknown> | null }>(supabase, "admin_get_client_suspension", {
    p_client_id: clientId,
  });
}

export function adminDisableSignup(supabase: SupabaseClient, input: { clientId: string; note: string }) {
  return call<Record<string, unknown>>(supabase, "admin_disable_signup", {
    p_client_id: input.clientId,
    p_note: input.note.trim(),
  });
}

export function adminReenableSignup(supabase: SupabaseClient, input: { clientId: string; note: string }) {
  return call<Record<string, unknown>>(supabase, "admin_reenable_signup", {
    p_client_id: input.clientId,
    p_note: input.note.trim(),
  });
}

export function adminUpdateClient(
  supabase: SupabaseClient,
  input: {
    clientId: string;
    reason: string;
    status?: string;
    monthlyLeadTarget?: number;
    costCapPerLeadGbp?: number;
  },
) {
  return call<{ ok: boolean; client?: unknown }>(
    supabase,
    "admin_update_client",
    defined({
      p_client_id: input.clientId,
      p_reason: input.reason,
      p_status: input.status,
      p_monthly_lead_target: input.monthlyLeadTarget,
      p_cost_cap_per_lead_gbp: input.costCapPerLeadGbp,
    }),
  );
}

export type AdminUserRow = {
  user_id: string | null;
  name: string | null;
  email: string | null;
  type: string | null;
  status: string | null;
  role: string | null;
  client_id: string | null;
  client_name: string | null;
  branch_id: string | null;
  branch_name: string | null;
  all_branches: boolean | null;
  last_sign_in_at: string | null;
  mfa_enrolled: boolean | null;
  invited_at: string | null;
  created_at: string | null;
  note: string | null;
  signup?: boolean | null;
  requested_company?: string | null;
  role_note?: string | null;
  phone?: string | null;
  invite_status?: string | null;
  invite_sent_at?: string | null;
  request_id?: string | null;
  source?: string | null;
  booking_ref?: string | null;
};

export function adminListUsers(
  supabase: SupabaseClient,
  input: { search?: string | null; clientId?: string | null; includeRevoked?: boolean; includeUnlinked?: boolean } = {},
) {
  return call<AdminUserRow[]>(
    supabase,
    "admin_list_users",
    defined({
      p_search: input.search || undefined,
      p_client_id: input.clientId || undefined,
      p_include_revoked: input.includeRevoked ? true : undefined,
      p_include_unlinked: input.includeUnlinked ? true : undefined,
    }),
  );
}

export function adminPreregisterUser(
  supabase: SupabaseClient,
  input: {
    email: string;
    kind: "staff" | "client";
    role: string;
    displayName?: string;
    clientId?: string;
    branchId?: string;
    allBranches?: boolean;
    note?: string;
  },
) {
  return call<{ ok?: boolean; email?: string; linked?: boolean; next_step?: string }>(
    supabase,
    "admin_preregister_user",
    preregisterRpcArgs(input),
  );
}

export function adminRevokeUser(supabase: SupabaseClient, input: { reason: string; userId?: string | null; email?: string | null }) {
  return call<Record<string, unknown>>(
    supabase,
    "admin_revoke_user",
    defined({
      p_reason: input.reason,
      p_user_id: input.userId || undefined,
      p_email: input.userId ? undefined : input.email || undefined,
    }),
  );
}

export type AdminLeadListRow = {
  lead_id: string;
  client_name: string | null;
  company_name: string | null;
  state: string | null;
  lead_type: string | null;
  state_changed_at: string | null;
  headline: string | null;
  cost_to_date_gbp: number | null;
  total_count: number | null;
};

export function adminListLeads(
  supabase: SupabaseClient,
  input: {
    states?: string[];
    clientId?: string | null;
    source?: string | null;
    leadType?: string | null;
    from?: string | null;
    to?: string | null;
    search?: string | null;
    reviewOnly?: boolean;
    limit?: number;
    offset?: number;
  },
) {
  return call<AdminLeadListRow[]>(
    supabase,
    "admin_list_leads",
    defined({
      p_states: input.states && input.states.length ? input.states : undefined,
      p_client_id: input.clientId || undefined,
      p_source: input.source || undefined,
      p_lead_type: input.leadType || undefined,
      p_from: input.from || undefined,
      p_to: input.to || undefined,
      p_search: input.search || undefined,
      p_review_only: input.reviewOnly ? true : undefined,
      p_limit: input.limit,
      p_offset: input.offset,
    }),
  );
}

export function adminGetLead(supabase: SupabaseClient, leadId: string) {
  return call<Record<string, unknown>>(supabase, "admin_get_lead", { p_lead_id: leadId });
}

export function adminPreviewLeadAs(supabase: SupabaseClient, leadId: string, userId?: string | null) {
  return call<Record<string, unknown>>(
    supabase,
    "admin_preview_lead_as",
    defined({ p_lead_id: leadId, p_user_id: userId || undefined }),
  );
}

export function adminReviewQueue(supabase: SupabaseClient, clientId?: string | null) {
  return call<Record<string, unknown>[]>(
    supabase,
    "admin_review_queue",
    defined({ p_client_id: clientId || undefined }),
  );
}

export function adminSignoffLead(
  supabase: SupabaseClient,
  input: { leadId: string; decision: "approve" | "revise" | "reject"; note?: string; reworkStage?: string },
) {
  return call<Record<string, unknown>>(
    supabase,
    "admin_signoff_lead",
    defined({
      p_lead_id: input.leadId,
      p_decision: input.decision,
      p_note: input.note || undefined,
      p_rework_stage: input.decision === "revise" ? input.reworkStage || "draft_card" : undefined,
    }),
  );
}

/** p_act_as_session is null when staff are not acting as someone. The server text is translated in the UI. */
export async function adminDecideHeldLead(
  supabase: SupabaseClient,
  input: { leadId: string; decision: "fit" | "redraft"; note: string; actAs?: string | null },
) {
  const { data, error } = await supabase.schema("sales").rpc("admin_decide_held_lead", heldDecisionArgs(input));
  if (error) throw new AdminApiError(error.message || "That was not saved.", error.code);
  return data as Record<string, unknown>;
}

export function adminPublishLead(supabase: SupabaseClient, leadId: string) {
  return call<Record<string, unknown>>(supabase, "admin_publish_lead", { p_lead_id: leadId });
}

export function adminLeadAction(
  supabase: SupabaseClient,
  input: { leadId: string; action: "stop" | "reopen" | "undo_rejection" | "requeue_phones"; note: string },
) {
  return call<Record<string, unknown>>(supabase, "admin_lead_action", {
    p_lead_id: input.leadId,
    p_action: input.action,
    p_note: input.note,
  });
}

export function adminCompanyReviews(supabase: SupabaseClient, status: "open" | "all") {
  return call<Record<string, unknown>[]>(
    supabase,
    "admin_company_reviews",
    status === "all" ? { p_status: null } : {},
  );
}

export function adminResolveCompanyReview(
  supabase: SupabaseClient,
  input: { reviewId: string; decision: "match" | "not_found" | "not_a_company"; chNumber?: string; note?: string },
) {
  return call<Record<string, unknown>>(
    supabase,
    "admin_resolve_company_review",
    defined({
      p_review_id: input.reviewId,
      p_decision: input.decision,
      p_ch_number: input.decision === "match" ? input.chNumber : undefined,
      p_note: input.note || undefined,
    }),
  );
}

export function adminPipelineStages(supabase: SupabaseClient) {
  return call<Record<string, unknown>>(supabase, "admin_pipeline_stages");
}

export function adminSpend(supabase: SupabaseClient, input: { from?: string | null; to?: string | null; clientId?: string | null } = {}) {
  return call<Record<string, unknown>>(
    supabase,
    "admin_spend",
    defined({
      p_from: input.from || undefined,
      p_to: input.to || undefined,
      p_client_id: input.clientId || undefined,
    }),
  );
}

export function adminConnections(supabase: SupabaseClient) {
  return call<Record<string, unknown>>(supabase, "admin_connections");
}

export function adminSequences(supabase: SupabaseClient) {
  return call<{ available?: boolean; sequences?: unknown[]; note?: string }>(supabase, "admin_sequences");
}

export type AdminSettingRow = {
  key: string;
  value: unknown;
  updated_at: string | null;
  editable: boolean;
  kind: string | null;
  min_value: number | null;
  max_value: number | null;
  allowed: string[] | null;
  description: string | null;
};

export function adminSettingsGet(supabase: SupabaseClient) {
  return call<AdminSettingRow[]>(supabase, "admin_settings_get");
}

export function adminSettingsSet(supabase: SupabaseClient, input: { key: string; value: unknown; reason: string }) {
  return call<{ ok?: boolean; warning?: string; value?: unknown }>(supabase, "admin_settings_set", {
    p_key: input.key,
    p_value: input.value,
    p_reason: input.reason,
  });
}

export function adminListTasks(
  supabase: SupabaseClient,
  input: {
    clientId?: string | null;
    userId?: string | null;
    leadId?: string | null;
    status?: string | null;
    dueBefore?: string | null;
    limit?: number;
    offset?: number;
  } = {},
) {
  return call<Record<string, unknown>[]>(
    supabase,
    "admin_list_tasks",
    defined({
      p_client_id: input.clientId || undefined,
      p_user_id: input.userId || undefined,
      p_lead_id: input.leadId || undefined,
      p_status: input.status || undefined,
      p_due_before: input.dueBefore || undefined,
      p_limit: input.limit,
      p_offset: input.offset,
    }),
  );
}

export function adminAuditLog(
  supabase: SupabaseClient,
  input: { entityType?: string | null; entityId?: string | null; action?: string | null; actorType?: string | null; limit?: number; offset?: number } = {},
) {
  return call<Record<string, unknown>[]>(
    supabase,
    "admin_audit_log",
    defined({
      p_entity_type: input.entityType || undefined,
      p_entity_id: input.entityId || undefined,
      p_action: input.action || undefined,
      p_actor_type: input.actorType || undefined,
      p_limit: input.limit,
      p_offset: input.offset,
    }),
  );
}
