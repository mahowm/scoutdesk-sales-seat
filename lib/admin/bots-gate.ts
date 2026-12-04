import { cookies } from "next/headers";
import { ACT_AS_COOKIE } from "@/lib/act-as";
import { botCallMissing, botsGateDecision, parseBotsPayload, staffBotsPageEnabled, type BotsGate } from "@/lib/admin/bots";
import { createClient } from "@/lib/supabase/server";

/**
 * Runs before the Bots page renders.
 * admin_whoami is the existing authenticated read. role "admin" is the staff
 * admin role. Act-as is the sd_act_as cookie. Anyone else is denied.
 */
export async function readBotsGate(): Promise<BotsGate> {
  try {
    if (!staffBotsPageEnabled()) return "deny";
    const supabase = await createClient();
    if (!supabase) return "deny";
    const jar = await cookies();
    const actingAs = Boolean(jar.get(ACT_AS_COOKIE)?.value);
    const { data, error } = await supabase.auth.getClaims();
    const aal = !error && data?.claims?.aal === "aal2" ? "aal2" : null;
    let role: string | null = null;
    if (aal && !actingAs) {
      const who = await supabase.schema("sales").rpc("admin_whoami");
      const record = who.data && typeof who.data === "object" ? (who.data as { role?: unknown }) : null;
      role = !who.error && typeof record?.role === "string" ? record.role : null;
    }
    let botsMissing = false;
    let botsError = false;
    let canSetSecrets: boolean | null = null;
    if (role === "admin") {
      const bots = await supabase.schema("sales").rpc("admin_client_bots", {});
      if (bots.error) {
        botsMissing = botCallMissing(bots.error.code, bots.error.message);
        botsError = !botsMissing;
      } else {
        canSetSecrets = parseBotsPayload(bots.data).can_set_secrets;
      }
    }
    return botsGateDecision({
      flag: true,
      aal,
      actingAs,
      role,
      botsMissing,
      botsError,
      canSetSecrets,
    });
  } catch {
    return "deny";
  }
}
