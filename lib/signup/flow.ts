import type { SeatDestination } from "@/lib/sales/routing";

export type AccessStep =
  | "set_up_profile"
  | "request_access"
  | "set_up_totp"
  | "verify_totp"
  | "wait_for_approval"
  | "contact_opshand"
  | "open_desk";

export type AccountDestination = SeatDestination | "/ready" | "/signup/profile" | "/signup/request" | "/mfa";

/** The login page must not surface Supabase's signup switch. */
export function loginErrorText(message: string | null | undefined): string | null {
  const text = message?.trim() ?? "";
  if (!text) return null;
  if (/signups not allowed/i.test(text)) return null;
  return text;
}

/** Where my_access_status().next_step sends the signed-in person. Null means use the existing desk routes. */
export function routeForNextStep(step: string | null | undefined): AccountDestination | null {
  switch (step) {
    case "set_up_profile":
      return "/signup/profile";
    case "request_access":
      return "/signup/request";
    case "set_up_totp":
    case "verify_totp":
      return "/mfa";
    case "wait_for_approval":
    case "contact_opshand":
      return "/ready";
    case "open_desk":
      return null;
    default:
      return null;
  }
}

export function captchaSiteKey(value: string | null | undefined): string | null {
  const key = value?.trim() ?? "";
  return key || null;
}

export type InviteNotice = { state: "queued" | "failed" | "live"; message: string };

export function inviteNotice(
  result: { invite_sent?: boolean; invite_status?: string | null; email?: string | null; linked?: boolean } | null | undefined,
  email: string,
): InviteNotice {
  const to = result?.email?.trim() || email.trim();
  const status = result?.invite_status ?? "";
  if (status === "failed" || (result?.invite_sent === false && status && status !== "not_needed")) {
    return { state: "failed", message: "Invite failed" };
  }
  if (status === "not_needed" || result?.linked) return { state: "live", message: `Access is live for ${to}` };
  return { state: "queued", message: `Invite queued for ${to}` };
}

/** currentTarget is null after an await, so only reset a form captured beforehand. */
export function safeFormReset(form: { reset: () => void } | null): void {
  form?.reset();
}

export function invitedLabel(sentAt: string | null | undefined, now = new Date()): string | null {
  if (!sentAt) return null;
  const then = new Date(sentAt);
  if (Number.isNaN(then.getTime())) return null;
  return `Invited ${relativeTime(then, now)}`;
}

function relativeTime(then: Date, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - then.getTime()) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

export function approveSignupArgs(input: {
  userId: string;
  clientId: string;
  branchId: string | null;
  allBranches: boolean;
  role: string;
  note?: string | null;
}): Record<string, unknown> {
  const args: Record<string, unknown> = {
    p_user_id: input.userId,
    p_client_id: input.clientId,
    p_all_branches: input.allBranches,
    p_role: input.role || "member",
  };
  if (!input.allBranches && input.branchId) args.p_branch_ids = [input.branchId];
  if (input.note?.trim()) args.p_note = input.note.trim();
  return args;
}

export function signupChoiceError(input: { clientId: string; branchId: string; allBranches: boolean; role: string }): string | null {
  if (!input.clientId) return "Choose a client.";
  if (!input.role) return "Choose a role.";
  if (input.role === "member" && !input.allBranches && !input.branchId) return "Choose a branch, or all branches.";
  return null;
}

export function isWebsiteBooking(row: { source?: string | null }): boolean {
  return row.source === "website_pilot";
}

export function isSelfSignup(row: { signup?: boolean | null; type?: string | null; status?: string | null; source?: string | null }): boolean {
  if (isWebsiteBooking(row)) return false;
  return row.signup === true || (row.type === "pending" && row.status === "awaiting_approval");
}

export const SIGNUP_ALERT_KINDS = ["new_signup", "signup_existing_account", "signup_failed", "signup_code_failed"] as const;

export function isSignupAlert(kind: string | null | undefined): boolean {
  return (SIGNUP_ALERT_KINDS as readonly string[]).includes(kind ?? "");
}

/** The bell does not return client_id, so the company is read from the alert text. */
export function signupCompanyName(title: string, body: string): string | null {
  const workspace = body.match(/New workspace\s+(.+?)\s+\(code\b/);
  if (workspace?.[1]?.trim()) return workspace[1].trim();
  const named = body.match(/for client\s+([^.]*)/);
  if (named?.[1]?.trim()) return named[1].trim();
  const titled = title.match(/:\s*(.+?)(?:\s+\(|$)/);
  return titled?.[1]?.trim() || null;
}

export function matchSignupClient(name: string | null, clients: { id: string; name: string }[]): string | null {
  if (!name) return null;
  const wanted = name.trim().toLowerCase();
  return clients.find((client) => client.name.trim().toLowerCase() === wanted)?.id ?? null;
}

export function suspensionNoteError(note: string): string | null {
  if (note.trim().length < 3) return "A note of at least 3 characters is required.";
  return null;
}

export type BanRow = { user_id: string; email: string; ban_status: string };

export function banChecklist(value: unknown): BanRow[] {
  if (!Array.isArray(value)) return [];
  const rows: BanRow[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const userId = typeof row.user_id === "string" ? row.user_id : "";
    const email = typeof row.email === "string" ? row.email : "";
    if (!userId && !email) continue;
    rows.push({
      user_id: userId,
      email,
      ban_status: typeof row.ban_status === "string" ? row.ban_status : "manual_required",
    });
  }
  return rows;
}

export function canResendInvite(row: { signup?: boolean | null; type?: string | null }): boolean {
  return row.type === "pending" && row.signup !== true;
}

export function signupDashboard(data: Record<string, unknown> | null): {
  pending: number | null;
  withRequest: number | null;
  today: number | null;
  oldest: string | null;
} {
  const users = data?.users;
  const row = users && typeof users === "object" ? (users as Record<string, unknown>) : null;
  return {
    pending: typeof row?.pending_signups === "number" ? row.pending_signups : null,
    withRequest: typeof row?.pending_signups_with_request === "number" ? row.pending_signups_with_request : null,
    today: typeof row?.signups_today === "number" ? row.signups_today : null,
    oldest: typeof row?.oldest_pending_signup_at === "string" ? row.oldest_pending_signup_at : null,
  };
}
