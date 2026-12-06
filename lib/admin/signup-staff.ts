import type { SupabaseClient } from "@supabase/supabase-js";
import { approveSignupArgs } from "@/lib/signup/flow";
import { isMissingRpc } from "@/lib/signup/api";

const APPROVE = "admin_approve_signup";
const REJECT = "admin_reject_signup";
const RESEND = "admin_resend_invite";

async function callJson(supabase: SupabaseClient, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.schema("sales").rpc(name, args);
  if (error) {
    if (isMissingRpc(error)) return { available: false };
    throw new Error(error.message);
  }
  const row = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  return { available: true, ...row };
}

export function approveSignup(
  supabase: SupabaseClient,
  input: { userId: string; clientId: string; branchId: string | null; allBranches: boolean; role: string; note?: string | null },
) {
  return callJson(supabase, APPROVE, approveSignupArgs(input));
}

export function rejectSignup(supabase: SupabaseClient, input: { userId: string; note: string }) {
  return callJson(supabase, REJECT, { p_user_id: input.userId, p_note: input.note });
}

export function resendInvite(supabase: SupabaseClient, input: { userId?: string | null; email?: string | null }) {
  const args: Record<string, unknown> = {};
  if (input.userId) args.p_user_id = input.userId;
  if (input.email?.trim()) args.p_email = input.email.trim();
  return callJson(supabase, RESEND, args);
}
