import type { SupabaseClient } from "@supabase/supabase-js";
import { destinationFromAccess, type AccessHint } from "@/lib/auth/guard";

/** Reads totp_required when 0070 is present. Missing function or field returns null. */
export async function readAccessHint(supabase: SupabaseClient): Promise<AccessHint> {
  const { data, error } = await supabase.schema("sales").rpc("my_access_status");
  if (error || !data || typeof data !== "object" || Array.isArray(data)) return null;
  const row = data as { totp_required?: unknown; next_step?: unknown };
  if (typeof row.totp_required !== "boolean") return null;
  return {
    totp_required: row.totp_required,
    next_step: typeof row.next_step === "string" ? row.next_step : undefined,
  };
}

export async function pathUsingAccessStatus(supabase: SupabaseClient, fallback: "/" | "/mfa"): Promise<string> {
  const hinted = destinationFromAccess(await readAccessHint(supabase));
  return hinted ?? fallback;
}
