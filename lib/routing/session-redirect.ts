import { authRedirect, type Assurance } from "@/lib/auth/guard";
import { legacyLeadPipelinePath } from "@/lib/routing/legacy-redirects";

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
