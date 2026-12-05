import { BRAND_NAME } from "@/lib/brand";

export type SeatDestination = "/admin" | "/onboarding" | "/today";

export type AdminAccess = "allow" | "forbidden";

/** Opshand staff have no core.client_users row, so sales.caller_clients raises this. */
export function isNotAClientUser(message: string | null | undefined): boolean {
  return /not a client user/i.test(message ?? "");
}

/**
 * list_act_as_sessions is for the account owner. Members are refused, and a
 * staff session acting as someone else is refused too, so the desk does not ask.
 */
export function shouldListActAsHistory(input: { role: string | null | undefined; actingAs: boolean }): boolean {
  if (input.actingAs) return false;
  return (input.role || "").trim().toLowerCase() === "admin";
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
  if (input.actAsActive) {
    if (input.onboardingRequired && !input.onboardingSkipped) return "/onboarding";
    return "/today";
  }
  if (isNotAClientUser(input.profileError)) return "/admin";
  if (input.onboardingRequired && !input.onboardingSkipped) return "/onboarding";
  return "/today";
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

/** The client seat links. No admin page and no internal spend. */
export const CLIENT_NAV = [
  { href: "/today", label: "Today" },
  { href: "/leads", label: "Leads" },
  { href: "/lead-pipelines", label: "Lead pipelines" },
  { href: "/queue", label: "LinkedIn messages" },
  { href: "/profile", label: "Profile" },
  { href: "/preferences", label: "Preferences" },
] as const;

export type AppShell = "admin" | "client";

/** An act-as session always uses the client seat, even on an /admin URL. */
export function shellFor(input: { actAsActive: boolean; pathname: string; isStaff: boolean }): AppShell {
  if (input.actAsActive) return "client";
  if (input.isStaff && isAdminConsolePath(input.pathname)) return "admin";
  return "client";
}

/** While acting as a client user, any admin URL goes to their Today home. */
export function clientHomeDuringActAs(pathname: string, actAsActive: boolean): "/today" | null {
  if (actAsActive && isAdminConsolePath(pathname)) return "/today";
  return null;
}

/** Client-facing name for a membership role. Admin is the account owner, not OpsHand staff. */
export function clientRoleLabel(role: string | null | undefined): string {
  const raw = (role || "").trim().toLowerCase();
  if (raw === "admin") return "Account owner";
  if (raw === "qa") return "QA";
  if (!raw) return "";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/** Person, role and company from stored fields. Blank values stay blank. */
export function sidebarIdentity(input: {
  displayName: string | null | undefined;
  role: string | null | undefined;
  companyName: string | null | undefined;
}): { person: string | null; role: string | null; company: string | null } {
  const person = input.displayName?.trim() || null;
  const role = clientRoleLabel(input.role) || null;
  const company = input.companyName?.trim() || null;
  return { person, role, company };
}

export function seatHeaderLine(role: string | null | undefined, client: string | null | undefined): string {
  const clientName = client?.trim() || "";
  const label = clientRoleLabel(role);
  if (!label && !clientName) return BRAND_NAME;
  return [label, clientName].filter(Boolean).join(" · ");
}

const INTERNAL_SPEND = /spend|credit|fullenrich|provider cost|cost to date|cost_to_date/i;

export function isInternalSpendLabel(label: string): boolean {
  return INTERNAL_SPEND.test(label);
}

export function clientCopyOmitsSpend(labels: readonly string[]): boolean {
  return labels.every((label) => !isInternalSpendLabel(label));
}
