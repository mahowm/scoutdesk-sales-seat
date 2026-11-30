import type { SupabaseClient } from "@supabase/supabase-js";
import type { AccessStatus } from "@/lib/signup/flow";
import { approveSignupArgs } from "@/lib/signup/flow";

/** Names live here so the backend contract can move without a UI rewrite. */
export const SIGNUP_RPC = {
  myAccessStatus: "my_access_status",
  listSignups: "admin_list_signups",
  approveSignup: "admin_approve_signup",
  rejectSignup: "admin_reject_signup",
  resendInvite: "admin_resend_invite",
} as const;

export const APPROVALS_LATER = "Approvals arrive shortly";

export type SignupRequest = {
  userId: string;
  email: string | null;
  name: string | null;
  company: string | null;
  signedUpAt: string | null;
};

type RpcError = { code?: string | null; message?: string | null };

export function isMissingRpc(error: RpcError | null | undefined): boolean {
  const code = error?.code ?? "";
  const message = error?.message ?? "";
  if (code === "PGRST202" || code === "42883") return true;
  return /could not find the function|schema cache|function .+ does not exist/i.test(message);
}

function asRpc(error: unknown): RpcError {
  if (error && typeof error === "object") return error as RpcError;
  return { message: error instanceof Error ? error.message : "" };
}

export function parseAccessStatus(data: unknown): AccessStatus | null {
  const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  const status = row?.status;
  if (status === "pending" || status === "approved" || status === "rejected") return status;
  return null;
}

export async function readMyAccess(supabase: SupabaseClient): Promise<AccessStatus | null> {
  const { data, error } = await supabase.schema("sales").rpc(SIGNUP_RPC.myAccessStatus);
  if (error) {
    if (isMissingRpc(error)) return null;
    throw new Error(error.message);
  }
  return parseAccessStatus(data);
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function signupRequestsFrom(data: unknown): SignupRequest[] {
  const rows = Array.isArray(data) ? data : [];
  const requests: SignupRequest[] = [];
  for (const item of rows) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const userId = text(row.user_id);
    if (!userId) continue;
    requests.push({
      userId,
      email: text(row.email),
      name: text(row.name) ?? text(row.display_name),
      company: text(row.requested_company) ?? text(row.company) ?? text(row.company_name),
      signedUpAt: text(row.signed_up_at) ?? text(row.created_at),
    });
  }
  return requests;
}

export async function listSignupRequests(supabase: SupabaseClient): Promise<{ available: boolean; rows: SignupRequest[] }> {
  try {
    const { data, error } = await supabase.schema("sales").rpc(SIGNUP_RPC.listSignups);
    if (error) {
      if (isMissingRpc(error)) return { available: false, rows: [] };
      throw new Error(error.message);
    }
    return { available: true, rows: signupRequestsFrom(data) };
  } catch (err) {
    if (isMissingRpc(asRpc(err))) return { available: false, rows: [] };
    throw err;
  }
}

async function callAvailable(supabase: SupabaseClient, name: string, args: Record<string, unknown>): Promise<{ available: boolean }> {
  const { error } = await supabase.schema("sales").rpc(name, args);
  if (error) {
    if (isMissingRpc(error)) return { available: false };
    throw new Error(error.message);
  }
  return { available: true };
}

export function approveSignup(
  supabase: SupabaseClient,
  input: { userId: string; clientId: string; branchIds: string[]; allBranches: boolean; role: string },
) {
  return callAvailable(supabase, SIGNUP_RPC.approveSignup, approveSignupArgs(input));
}

export function rejectSignup(supabase: SupabaseClient, input: { userId: string; note: string }) {
  return callAvailable(supabase, SIGNUP_RPC.rejectSignup, {
    p_user_id: input.userId,
    p_note: input.note,
  });
}

export function resendInvite(supabase: SupabaseClient, userId: string) {
  return callAvailable(supabase, SIGNUP_RPC.resendInvite, { p_user_id: userId });
}
