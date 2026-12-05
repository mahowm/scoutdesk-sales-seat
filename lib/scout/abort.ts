import type { SupabaseClient } from "@supabase/supabase-js";

/** Attach the turn signal when the client is the real Supabase builder. Test doubles stay as they are. */
export function supabaseWithSignal(supabase: SupabaseClient, signal?: AbortSignal): SupabaseClient {
  if (!signal) return supabase;
  const schema = supabase.schema.bind(supabase);
  return new Proxy(supabase, {
    get(target, prop, receiver) {
      if (prop === "schema") {
        return (name: string) => {
          const scoped = schema(name);
          return new Proxy(scoped, {
            get(schemaTarget, schemaProp, schemaReceiver) {
              if (schemaProp === "rpc") {
                return (fn: string, args?: Record<string, unknown>, options?: Record<string, unknown>) => {
                  const built = schemaTarget.rpc(fn, args, options);
                  const query = built as { abortSignal?: (value: AbortSignal) => typeof built };
                  return typeof query.abortSignal === "function" ? query.abortSignal(signal) : built;
                };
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
