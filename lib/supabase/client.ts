import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/supabase/env";

export function createClient(auth?: { detectSessionInUrl?: boolean }): SupabaseClient | null {
  const env = publicEnv();
  if (!env) return null;
  return createBrowserClient(env.url, env.anonKey, auth ? { auth } : undefined);
}
