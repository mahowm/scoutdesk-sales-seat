export type SeatDestination = "/admin/act-as" | "/onboarding" | "/leads";

/** Opshand staff have no core.client_users row, so sales.caller_clients raises this. */
export function isNotAClientUser(message: string | null | undefined): boolean {
  return /not a client user/i.test(message ?? "");
}

/** list_act_as_sessions is for client admins. Staff, and other roles, are refused. */
export function isActAsHistoryRefused(message: string | null | undefined): boolean {
  const text = message ?? "";
  return isNotAClientUser(text) || /client admins only/i.test(text);
}

/**
 * Where to send someone who has just reached AAL2, or who opened a data page.
 * Staff with no act-as session stay on the act-as form. A live session uses
 * the target's normal pages.
 */
export function postAuthDestination(input: {
  profileError: string | null;
  onboardingRequired: boolean;
  onboardingSkipped: boolean;
  actAsActive: boolean;
}): SeatDestination {
  if (!input.actAsActive && isNotAClientUser(input.profileError)) return "/admin/act-as";
  if (input.onboardingRequired && !input.onboardingSkipped) return "/onboarding";
  return "/leads";
}

/** Staff with no client row and no act-as session may only open the act-as form. */
export function staffMayOpen(pathname: string, staffWithoutClient: boolean): boolean {
  if (!staffWithoutClient) return true;
  return pathname === "/admin/act-as";
}
