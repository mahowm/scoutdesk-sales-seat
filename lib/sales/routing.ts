export type SeatDestination = "/admin" | "/onboarding" | "/leads";

export type AdminAccess = "allow" | "forbidden";

/** Opshand staff have no core.client_users row, so sales.caller_clients raises this. */
export function isNotAClientUser(message: string | null | undefined): boolean {
  return /not a client user/i.test(message ?? "");
}

/** list_act_as_sessions is for client admins. Staff, and other roles, are refused. */
export function isActAsHistoryRefused(message: string | null | undefined): boolean {
  const text = message ?? "";
  return isNotAClientUser(text) || /client admins only/i.test(text);
}

export function isAdminConsolePath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

/**
 * Where to send someone who has just reached AAL2.
 * The profile check is the signed-in user, not an act-as target.
 * Staff land on the admin console. Clients keep onboarding or leads.
 */
export function postAuthDestination(input: {
  profileError: string | null;
  onboardingRequired: boolean;
  onboardingSkipped: boolean;
  actAsActive: boolean;
}): SeatDestination {
  if (isNotAClientUser(input.profileError)) return "/admin";
  // actAsActive is recorded by callers. A successful profile is the target's
  // when a session is on, and that profile follows the client onboarding rules.
  void input.actAsActive;
  if (input.onboardingRequired && !input.onboardingSkipped) return "/onboarding";
  return "/leads";
}

/**
 * Staff with no act-as session use the admin console, not the client seat.
 * Once a session is active, staffWithoutClient is false and the client pages open.
 */
export function staffMayOpen(pathname: string, staffWithoutClient: boolean): boolean {
  if (!staffWithoutClient) return true;
  return isAdminConsolePath(pathname);
}

/** Non-staff are forbidden from the whole admin console, including act-as. */
export function adminAccess(input: { isStaff: boolean; pathname: string }): AdminAccess {
  if (!isAdminConsolePath(input.pathname)) return "allow";
  return input.isStaff ? "allow" : "forbidden";
}
