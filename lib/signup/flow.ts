import { postAuthDestination, type SeatDestination } from "@/lib/sales/routing";

export type AccessStatus = "pending" | "approved" | "rejected";

export type AccountDestination = SeatDestination | "/ready";

/** The login page must not surface Supabase's signup switch. */
export function loginErrorText(message: string | null | undefined): string | null {
  const text = message?.trim() ?? "";
  if (!text) return null;
  if (/signups not allowed/i.test(text)) return null;
  return text;
}

/**
 * Pending and rejected accounts finish profile setup, then wait.
 * A missing access function (null) keeps the existing staff and client routes.
 */
export function afterAuthDestination(input: {
  access: AccessStatus | null;
  profileError: string | null;
  onboardingRequired: boolean;
  onboardingSkipped: boolean;
  actAsActive: boolean;
}): AccountDestination {
  if (!input.actAsActive && (input.access === "pending" || input.access === "rejected")) {
    if (input.onboardingRequired && !input.onboardingSkipped) return "/onboarding";
    return "/ready";
  }
  return postAuthDestination(input);
}

export function inviteNotice(
  result: { invite_sent?: boolean; email?: string | null } | null | undefined,
  email: string,
): { sent: boolean; message: string } {
  if (result?.invite_sent === false) return { sent: false, message: "Invite couldn't be sent" };
  const to = result?.email?.trim() || email.trim();
  return { sent: true, message: `Invite sent to ${to}` };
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
  branchIds: string[];
  allBranches: boolean;
  role: string;
}): Record<string, unknown> {
  return {
    p_user_id: input.userId,
    p_client_id: input.clientId,
    p_branch_ids: input.allBranches ? [] : input.branchIds,
    p_all_branches: input.allBranches,
    p_role: input.role,
  };
}

export function signupChoiceError(input: { clientId: string; branchIds: string[]; allBranches: boolean; role: string }): string | null {
  if (!input.clientId) return "Choose a client.";
  if (!input.role) return "Choose a role.";
  if (!input.allBranches && input.branchIds.length === 0) return "Choose a branch, or all branches.";
  return null;
}
