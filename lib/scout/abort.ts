import type { SupabaseClient } from "@supabase/supabase-js";
import { callWithTimeoutRetry } from "@/lib/scout/statement-retry";

/**
 * A timeout that also ends when the turn ends.
 * Aborting this signal does not abort the turn. A 12s page fetch must not
 * cancel the model call that is still to come.
 */
export function signalWithTimeout(parent: AbortSignal | undefined, ms: number): AbortSignal {
  const child = new AbortController();
  const timer = setTimeout(() => child.abort(), ms);
  const onParent = () => child.abort();
  parent?.addEventListener("abort", onParent);
  const stop = () => {
    clearTimeout(timer);
    parent?.removeEventListener("abort", onParent);
  };
  child.signal.addEventListener("abort", stop, { once: true });
  if (parent?.aborted) child.abort();
  return child.signal;
}

/**
 * Attach the turn signal when the client is the real Supabase builder.
 * Every call is tried once more on SQLSTATE 57014. A second timeout throws.
 */
export function supabaseWithSignal(supabase: SupabaseClient, signal?: AbortSignal): SupabaseClient {
  const schema = supabase.schema.bind(supabase);
  return new Proxy(supabase, {
    get(target, prop, receiver) {
      if (prop === "schema") {
        return (name: string) => {
          const scoped = schema(name);
          return new Proxy(scoped, {
            get(schemaTarget, schemaProp, schemaReceiver) {
              if (schemaProp === "rpc") {
                return (fn: string, args?: Record<string, unknown>, options?: Record<string, unknown>) => callWithTimeoutRetry(() => {
                  const built = schemaTarget.rpc(fn, args, options) as unknown;
                  const query = built as { abortSignal?: (value: AbortSignal) => unknown };
                  const pending = signal && typeof query.abortSignal === "function" ? query.abortSignal(signal) : built;
                  return Promise.resolve(pending) as Promise<{ data: unknown; error: { code?: string | null; message?: string | null } | null }>;
                });
              }
              const value = Reflect.get(schemaTarget, schemaProp, schemaReceiver);
              return typeof value === "function" ? value.bind(schemaTarget) : value;
            },
          });
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
