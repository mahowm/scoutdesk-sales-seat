import type { SupabaseClient } from "@supabase/supabase-js";
import { friendlyAdminMessage } from "@/lib/admin/access";

/** Loaded only when staff turn sign-up off from the desk notification menu. */
export async function disableClientSignup(supabase: SupabaseClient, input: { clientId: string; note: string }) {
  const { data, error } = await supabase.schema("sales").rpc("admin_disable_signup", {
    p_client_id: input.clientId,
    p_note: input.note.trim(),
  });
  if (error) throw new Error(friendlyAdminMessage(error.code, error.message));
  return data as Record<string, unknown>;
}
