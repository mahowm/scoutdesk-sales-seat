/** Old addresses. Loaded by next.config, so this file has no imports. */
export const LEGACY_REDIRECTS = [
  { source: "/linkedin", destination: "/queue", permanent: true },
  { source: "/support-access", destination: "/act-as/history", permanent: true },
  { source: "/sequences", destination: "/lead-pipelines", permanent: true },
  { source: "/sequences/:path*", destination: "/lead-pipelines/:path*", permanent: true },
  { source: "/admin/sequences", destination: "/admin/lead-pipelines", permanent: true },
  { source: "/admin/sequences/:path*", destination: "/admin/lead-pipelines/:path*", permanent: true },
  { source: "/admin/act-as", destination: "/admin/users", permanent: true },
  { source: "/admin/actions", destination: "/admin/tasks", permanent: true },
] as const;

/** The lead-pipeline address for an old /sequences path, or null when it is already current. */
export function legacyLeadPipelinePath(pathname: string): string | null {
  if (pathname === "/sequences") return "/lead-pipelines";
  if (pathname.startsWith("/sequences/")) return `/lead-pipelines${pathname.slice("/sequences".length)}`;
  if (pathname === "/admin/sequences") return "/admin/lead-pipelines";
  if (pathname.startsWith("/admin/sequences/")) return `/admin/lead-pipelines${pathname.slice("/admin/sequences".length)}`;
  return null;
}
