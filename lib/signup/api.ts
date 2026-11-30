import type { SupabaseClient } from "@supabase/supabase-js";
import { approveSignupArgs, approveWebsiteBookingArgs } from "@/lib/signup/flow";

/** Names live here so the backend contract can move without a UI rewrite. */
export const SIGNUP_RPC = {
  myAccessStatus: "my_access_status",
  setSignupProfile: "set_signup_profile",
  requestAccess: "request_access",
  approveSignup: "admin_approve_signup",
  rejectSignup: "admin_reject_signup",
  approveWebsiteBooking: "admin_approve_website_booking",
  rejectWebsiteBooking: "admin_reject_website_booking",
  resendInvite: "admin_resend_invite",
} as const;

export const APPROVALS_LATER = "Approvals arrive shortly";

export type AccessProfile = {
  display_name: string | null;
  phone: string | null;
  job_title: string | null;
};

export type MyAccess = {
  status: "pending" | "approved" | "rejected";
  kind: string | null;
  email: string | null;
  client_name: string | null;
  requested_company: string | null;
  role_note: string | null;
  profile: AccessProfile;
  mfa_enrolled: boolean;
  aal: string | null;
  next_step: string | null;
};

type RpcError = { code?: string | null; message?: string | null };

export function isMissingRpc(error: RpcError | null | undefined): boolean {
  const code = error?.code ?? "";
  const message = error?.message ?? "";
  if (code === "PGRST202" || code === "42883") return true;
  return /could not find the function|schema cache|function .+ does not exist/i.test(message);
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function parseMyAccess(data: unknown): MyAccess | null {
  if (!data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  const status = row.status;
  if (status !== "pending" && status !== "approved" && status !== "rejected") return null;
  const profile = row.profile && typeof row.profile === "object" ? (row.profile as Record<string, unknown>) : {};
  return {
    status,
    kind: text(row.kind),
    email: text(row.email),
    client_name: text(row.client_name),
    requested_company: text(row.requested_company),
    role_note: text(row.role_note),
    profile: {
      display_name: text(profile.display_name),
      phone: text(profile.phone),
      job_title: text(profile.job_title),
    },
    mfa_enrolled: row.mfa_enrolled === true,
    aal: text(row.aal),
    next_step: text(row.next_step),
  };
}

export async function readMyAccess(supabase: SupabaseClient): Promise<MyAccess | null> {
  const { data, error } = await supabase.schema("sales").rpc(SIGNUP_RPC.myAccessStatus);
  if (error) {
    if (isMissingRpc(error)) return null;
    throw new Error(error.message);
  }
  return parseMyAccess(data);
}

async function callJson(supabase: SupabaseClient, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.schema("sales").rpc(name, args);
  if (error) {
    if (isMissingRpc(error)) return { available: false };
    throw new Error(error.message);
  }
  const row = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  return { available: true, ...row };
}

export function setSignupProfile(
  supabase: SupabaseClient,
  input: { displayName: string; phone: string; jobTitle: string },
) {
  const args: Record<string, unknown> = { p_display_name: input.displayName.trim() };
  if (input.phone.trim()) args.p_phone = input.phone.trim();
  if (input.jobTitle.trim()) args.p_job_title = input.jobTitle.trim();
  return callJson(supabase, SIGNUP_RPC.setSignupProfile, args);
}

export function requestAccess(supabase: SupabaseClient, input: { company: string; roleNote: string }) {
  const args: Record<string, unknown> = { p_company: input.company.trim() };
  if (input.roleNote.trim()) args.p_role_note = input.roleNote.trim();
  return callJson(supabase, SIGNUP_RPC.requestAccess, args);
}

export function approveSignup(
  supabase: SupabaseClient,
  input: { userId: string; clientId: string; branchId: string | null; allBranches: boolean; role: string; note?: string | null },
) {
  return callJson(supabase, SIGNUP_RPC.approveSignup, approveSignupArgs(input));
}

export function rejectSignup(supabase: SupabaseClient, input: { userId: string; note: string }) {
  return callJson(supabase, SIGNUP_RPC.rejectSignup, { p_user_id: input.userId, p_note: input.note });
}

export function approveWebsiteBooking(
  supabase: SupabaseClient,
  input: {
    requestId: string;
    clientId: string;
    role: string;
    branchId: string | null;
    allBranches: boolean;
    displayName?: string | null;
    note?: string | null;
  },
) {
  return callJson(supabase, SIGNUP_RPC.approveWebsiteBooking, approveWebsiteBookingArgs(input));
}

export function rejectWebsiteBooking(supabase: SupabaseClient, input: { requestId: string; note: string }) {
  return callJson(supabase, SIGNUP_RPC.rejectWebsiteBooking, { p_request_id: input.requestId, p_note: input.note.trim() });
}

export function resendInvite(supabase: SupabaseClient, input: { userId?: string | null; email?: string | null }) {
  const args: Record<string, unknown> = {};
  if (input.userId) args.p_user_id = input.userId;
  if (input.email?.trim()) args.p_email = input.email.trim();
  return callJson(supabase, SIGNUP_RPC.resendInvite, args);
}
