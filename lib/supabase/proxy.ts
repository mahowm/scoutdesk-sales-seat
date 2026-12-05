import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { type Assurance } from "@/lib/auth/guard";
import { sessionRedirect } from "@/lib/routing/session-redirect";
import { publicEnv } from "@/lib/supabase/env";

const CACHE_HEADERS = ["cache-control", "expires", "pragma"];

function carry(target: NextResponse, session: NextResponse) {
  session.cookies.getAll().forEach((cookie) => {
    target.cookies.set(cookie);
  });
  for (const header of CACHE_HEADERS) {
    const value = session.headers.get(header);
    if (value) target.headers.set(header, value);
  }
  return target;
}

export async function updateSession(request: NextRequest) {
  const env = publicEnv();
  if (!env) return NextResponse.next({ request });

  let supabaseResponse = NextResponse.next({ request });
  const supabase = createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => supabaseResponse.cookies.set(name, value, options));
        Object.entries(headers).forEach(([key, value]) => supabaseResponse.headers.set(key, value));
      },
    },
  });

  // Nothing between creating the client and getClaims(). That refresh is what
  // keeps the browser and the server on the same session.
  const { data, error } = await supabase.auth.getClaims();
  if (error) return supabaseResponse;

  const claims = data?.claims;
  const aal: Assurance = !claims ? null : claims.aal === "aal2" ? "aal2" : "aal1";
  const decision = sessionRedirect({ pathname: request.nextUrl.pathname, search: request.nextUrl.search, aal });
  if (!decision) return supabaseResponse;
  return carry(NextResponse.redirect(new URL(decision.location, request.url), decision.permanent ? 308 : 307), supabaseResponse);
}
