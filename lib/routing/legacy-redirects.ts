/** Old addresses. The destination pages still run the normal sign-in and role checks. */
export const LEGACY_REDIRECTS = [
  { source: "/linkedin", destination: "/queue", permanent: true },
  { source: "/support-access", destination: "/act-as/history", permanent: true },
] as const;
