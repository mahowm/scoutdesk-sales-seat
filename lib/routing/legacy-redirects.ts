import { authRedirect, type Assurance } from "@/lib/auth/guard";

/** Old addresses. The destination pages still run the normal sign-in and role checks. */
export const LEGACY_REDIRECTS = [
  { source: "/linkedin", destination: "/queue", permanent: true },
  { source: "/support-access", destination: "/act-as/history", permanent: true },
  { source: "/sequences", destination: "/lead-pipelines", permanent: true },
  { source: "/sequences/:path*", destination: "/lead-pipelines/:path*", permanent: true },
  { source: "/admin/sequences", destination: "/admin/lead-pipelines", permanent: true },
  { source: "/admin/sequences/:path*", destination: "/admin/lead-pipelines/:path*", permanent: true },
] as const;

/** The lead-pipeline address for an old /sequences path, or null when it is already current. */
export function legacyLeadPipelinePath(pathname: string): string | null {
  if (pathname === "/sequences") return "/lead-pipelines";
  if (pathname.startsWith("/sequences/")) return `/lead-pipelines${pathname.slice("/sequences".length)}`;
  if (pathname === "/admin/sequences") return "/admin/lead-pipelines";
  if (pathname.startsWith("/admin/sequences/")) return `/admin/lead-pipelines${pathname.slice("/admin/sequences".length)}`;
  return null;
}

/**
 * Where this request goes. Old lead-pipeline addresses are rewritten before
 * the sign-in and MFA checks, so `next` names the new path.
 * Null means the request can continue.
 */
export function sessionRedirect(input: { pathname: string; search: string; aal: Assurance }): { location: string; permanent: boolean } | null {
  const mapped = legacyLeadPipelinePath(input.pathname);
  const auth = authRedirect({ path: mapped ?? input.pathname, aal: input.aal });
  if (auth === "/login" && mapped) {
    return { location: `/login?next=${encodeURIComponent(mapped + input.search)}`, permanent: false };
  }
  if (auth) return { location: auth, permanent: false };
  if (mapped) return { location: `${mapped}${input.search}`, permanent: true };
  return null;
}
