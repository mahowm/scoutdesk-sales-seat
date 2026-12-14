import { createClient as createSupabase } from "@supabase/supabase-js";
import { reportPortalError, serverErrorReport, type ReportClientLike } from "@/lib/errors/report";
import { publicEnv } from "@/lib/supabase/env";

type Client = ReportClientLike & { auth?: { getUser: (token?: string) => PromiseLike<{ data?: { user?: { id?: string } | null }; error?: unknown }> } };
export type ClientFor = (request: Request) => Promise<Client | null>;

/** The caller's own client: their bearer token, else their cookie. Never a service role. */
export const callerClient: ClientFor = async (request) => {
  const env = publicEnv();
  if (!env) return null;
  const header = request.headers.get("authorization") || "";
  const bearer = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, "").trim() : "";
  if (bearer) {
    return createSupabase(env.url, env.anonKey, {
      global: { headers: { Authorization: `Bearer ${bearer}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    }) as unknown as Client;
  }
  const { createClient } = await import("@/lib/supabase/server");
  return (await createClient()) as unknown as Client | null;
};

function bearerOf(request: Request): string {
  const header = request.headers.get("authorization") || "";
  return /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, "").trim() : "";
}

async function signedIn(client: Client, request: Request): Promise<boolean> {
  try {
    const bearer = bearerOf(request);
    const result = await client.auth?.getUser(bearer || undefined);
    return Boolean(result && !result.error && result.data?.user?.id);
  } catch {
    return false;
  }
}

/** Reports one route failure when the caller is signed in. Anything under 500 is a normal answer and is never reported. */
export async function reportRouteFailure(
  request: Request,
  where: string,
  code: string,
  clientFor: ClientFor = callerClient,
): Promise<void> {
  try {
    const client = await clientFor(request);
    if (!client || !(await signedIn(client, request))) return;
    await reportPortalError(client, serverErrorReport({ where, code }));
  } catch {
    // A report that cannot be sent is dropped.
  }
}

/**
 * Wraps an API route. A thrown error, or a 5xx the route returned, is reported once when the caller
 * is signed in. The route's own answer is unchanged, and a thrown error is thrown on as before.
 * ignoreStatus lists 5xx answers that something closer to the failure already reports.
 */
export function withErrorReport<A extends unknown[]>(
  where: string,
  handler: (request: Request, ...rest: A) => Promise<Response> | Response,
  options: { ignoreStatus?: number[]; clientFor?: ClientFor } = {},
): (request: Request, ...rest: A) => Promise<Response> {
  return async (request, ...rest) => {
    let response: Response;
    try {
      response = await handler(request, ...rest);
    } catch (err) {
      const name = err instanceof Error ? err.name.replace(/[^A-Za-z0-9]/g, "").slice(0, 30) : "";
      await reportRouteFailure(request, where, `thrown_${name || "Error"}`, options.clientFor);
      throw err;
    }
    if (response.status >= 500 && !options.ignoreStatus?.includes(response.status)) {
      await reportRouteFailure(request, where, `http_${response.status}`, options.clientFor);
    }
    return response;
  };
}
