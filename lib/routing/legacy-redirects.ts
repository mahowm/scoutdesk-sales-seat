/** Old addresses. The destination pages still run the normal sign-in and role checks. */
export const LEGACY_REDIRECTS = [
  { source: "/linkedin", destination: "/queue", permanent: true },
  { source: "/support-access", destination: "/act-as/history", permanent: true },
  { source: "/sequences", destination: "/lead-pipelines", permanent: true },
  { source: "/sequences/:path*", destination: "/lead-pipelines/:path*", permanent: true },
  { source: "/admin/sequences", destination: "/admin/lead-pipelines", permanent: true },
  { source: "/admin/sequences/:path*", destination: "/admin/lead-pipelines/:path*", permanent: true },
] as const;
