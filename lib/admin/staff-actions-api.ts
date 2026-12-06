import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assignArgs,
  createActionArgs,
  parseStaffAction,
  parseStaffActionCount,
  parseStaffActionList,
  parseStaffActionTemplates,
  parseStaffPermissions,
  snoozeArgs,
  staffActionErrorMessage,
  staffActionListArgs,
  templateSaveArgs,
  StaffActionsError,
  type StaffAction,
  type StaffActionCount,
  type StaffActionDraft,
  type StaffActionList,
  type StaffActionQuery,
  type StaffActionTemplate,
  type StaffActionTemplateInput,
  type StaffPermissions,
} from "@/lib/admin/staff-actions";

/**
 * Staff action calls. Every name is sales.admin_* on the signed-in aal2 session.
 * Nothing here sends email or a notification.
 */

type RpcError = { code?: string | null; message?: string | null; details?: string | null; hint?: string | null };

async function call<T>(supabase: SupabaseClient, name: string, params: Record<string, unknown>, parse: (value: unknown) => T): Promise<T> {
  const { data, error } = await supabase.schema("sales").rpc(name, params);
  if (error) {
    const rpc = error as RpcError;
    throw new StaffActionsError(staffActionErrorMessage(rpc), rpc.code, rpc.hint);
  }
  return parse(data);
}

export function adminListStaffActions(supabase: SupabaseClient, query: StaffActionQuery): Promise<StaffActionList> {
  return call(supabase, "admin_list_staff_actions", staffActionListArgs(query), parseStaffActionList);
}

export function adminStaffActionCount(supabase: SupabaseClient): Promise<StaffActionCount> {
  return call(supabase, "admin_staff_action_count", {}, parseStaffActionCount);
}

export function adminMyStaffPermissions(supabase: SupabaseClient): Promise<StaffPermissions> {
  return call(supabase, "admin_my_staff_permissions", {}, parseStaffPermissions);
}

export function adminCreateStaffAction(supabase: SupabaseClient, draft: StaffActionDraft): Promise<StaffAction> {
  return call(supabase, "admin_create_staff_action", createActionArgs(draft), (value) => {
    const action = parseStaffAction(actionOf(value));
    if (!action) throw new StaffActionsError("That action was not saved.");
    return action;
  });
}

export function adminUpdateStaffAction(supabase: SupabaseClient, args: Record<string, unknown>): Promise<StaffAction> {
  return call(supabase, "admin_update_staff_action", args, (value) => {
    const action = parseStaffAction(actionOf(value));
    if (!action) throw new StaffActionsError("That action was not saved.");
    return action;
  });
}

export function adminAssignStaffAction(supabase: SupabaseClient, actionId: string, userId: string | null): Promise<StaffAction> {
  return call(supabase, "admin_assign_staff_action", assignArgs(actionId, userId), (value) => {
    const action = parseStaffAction(actionOf(value));
    if (!action) throw new StaffActionsError("That action was not saved.");
    return action;
  });
}

export function adminSnoozeStaffAction(supabase: SupabaseClient, actionId: string, choice: { for?: string; until?: string }): Promise<StaffAction> {
  return call(supabase, "admin_snooze_staff_action", snoozeArgs(actionId, choice), (value) => {
    const action = parseStaffAction(actionOf(value));
    if (!action) throw new StaffActionsError("That action was not saved.");
    return action;
  });
}

export function adminUnsnoozeStaffAction(supabase: SupabaseClient, actionId: string): Promise<StaffAction> {
  return call(supabase, "admin_unsnooze_staff_action", { p_id: actionId }, (value) => {
    const action = parseStaffAction(actionOf(value));
    if (!action) throw new StaffActionsError("That action was not saved.");
    return action;
  });
}

export function adminRescheduleStaffAction(supabase: SupabaseClient, args: Record<string, unknown>): Promise<StaffAction> {
  return call(supabase, "admin_reschedule_staff_action", args, (value) => {
    const action = parseStaffAction(actionOf(value));
    if (!action) throw new StaffActionsError("That action was not saved.");
    return action;
  });
}

export function adminCompleteStaffAction(supabase: SupabaseClient, actionId: string): Promise<StaffAction> {
  return call(supabase, "admin_complete_staff_action", { p_id: actionId }, (value) => {
    const action = parseStaffAction(actionOf(value));
    if (!action) throw new StaffActionsError("That action was not saved.");
    return action;
  });
}

export function adminDismissStaffAction(supabase: SupabaseClient, actionId: string, reason: string): Promise<StaffAction> {
  return call(supabase, "admin_dismiss_staff_action", { p_id: actionId, p_reason: reason.trim() }, (value) => {
    const action = parseStaffAction(actionOf(value));
    if (!action) throw new StaffActionsError("That action was not saved.");
    return action;
  });
}

export function adminListStaffActionTemplates(supabase: SupabaseClient): Promise<StaffActionTemplate[]> {
  return call(supabase, "admin_list_staff_action_templates", {}, parseStaffActionTemplates);
}

export function adminSaveStaffActionTemplate(supabase: SupabaseClient, input: StaffActionTemplateInput): Promise<StaffActionTemplate> {
  return call(supabase, "admin_save_staff_action_template", templateSaveArgs(input), (value) => {
    const row = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>).template ?? value : value;
    const templates = parseStaffActionTemplates({ templates: [row] });
    const template = templates[0];
    if (!template) throw new StaffActionsError("That recurring action was not saved.");
    return template;
  });
}

function actionOf(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const row = value as Record<string, unknown>;
  return row.action ?? value;
}
