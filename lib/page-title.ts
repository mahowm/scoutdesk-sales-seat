import type { Metadata } from "next";
import { BRAND_NAME } from "@/lib/brand";

/** The page name for a path. Null keeps the brand name on its own. */
export function pageNameForPath(pathname: string): string | null {
  const path = (pathname.split("?")[0] || "/").replace(/\/$/, "") || "/";
  if (path === "/admin" || path.startsWith("/admin/")) return "Admin";
  if (path.startsWith("/leads/")) return "Lead";
  if (path === "/leads") return "Leads";
  if (path.startsWith("/lead-pipelines/") || path.startsWith("/sequences/")) return "Lead pipeline";
  if (path === "/lead-pipelines" || path === "/sequences") return "Lead pipelines";
  if (path === "/queue" || path.startsWith("/queue/")) return "LinkedIn messages";
  if (path === "/profile" || path.startsWith("/profile/")) return "Profile";
  if (path === "/preferences" || path.startsWith("/preferences/")) return "Preferences";
  if (path === "/act-as/history" || path.startsWith("/act-as/history/")) return "Support access";
  if (path === "/today" || path.startsWith("/today/")) return "Today";
  if (path === "/login") return "Sign in";
  if (path === "/onboarding" || path.startsWith("/onboarding/")) return "Setup";
  if (path === "/mfa" || path.startsWith("/mfa/")) return "Authenticator";
  if (path === "/ready") return "Ready";
  if (path === "/signup/profile") return "Your profile";
  if (path === "/signup/request") return "Request access";
  if (path === "/auth/callback" || path.startsWith("/auth/callback/")) return "Signing in";
  return null;
}

export function documentTitle(pathname: string): string {
  const name = pageNameForPath(pathname);
  return name ? `${name} · ${BRAND_NAME}` : BRAND_NAME;
}

/** An absolute title, so a loading boundary cannot borrow another route's name. */
export function pageTitle(title: string): Metadata {
  return { title: { absolute: `${title} · ${BRAND_NAME}` } };
}
