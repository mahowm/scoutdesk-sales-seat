import type { SupabaseClient } from "@supabase/supabase-js";
import {
  blankToNull,
  botCallError,
  parseBotsPayload,
  parseProvisioningAlerts,
  parseSecretSave,
  type BotsPayload,
  type ProvisioningAlert,
  type SecretSave,
} from "@/lib/admin/bots";

export class BotCallError extends Error {
  code: string | null;
  constructor(message: string, code?: string | null) {
    super(message);
    this.name = "BotCallError";
    this.code = code ?? null;
  }
}

async function rpc(supabase: SupabaseClient, name: string, args: Record<string, unknown>, kind: "load" | "secret" | "switch"): Promise<unknown> {
  const { data, error } = await supabase.schema("sales").rpc(name, args);
  if (error) throw new BotCallError(botCallError(error.code, error.message, kind), error.code);
  return data;
}

export function loadClientBots(supabase: SupabaseClient): Promise<BotsPayload> {
  return rpc(supabase, "admin_client_bots", {}, "load").then(parseBotsPayload);
}

/** Empty fields are null. The values are not returned and must not be logged. */
export function saveBotSecret(
  supabase: SupabaseClient,
  input: { clientId: string; stage: string; url: string; key: string },
): Promise<SecretSave> {
  return rpc(supabase, "admin_set_client_bot_secret", {
    p_client_id: input.clientId,
    p_stage: input.stage,
    p_url: blankToNull(input.url),
    p_key: blankToNull(input.key),
  }, "secret").then(parseSecretSave);
}

/** The live function takes p_reason, not p_note, and no act-as argument. */
export function setClientRoutesEnabled(supabase: SupabaseClient, input: { clientId: string; enabled: boolean }): Promise<unknown> {
  return rpc(supabase, "admin_set_client_routes_enabled", {
    p_client_id: input.clientId,
    p_enabled: input.enabled,
    p_reason: input.enabled ? "Switch on from the Bots page." : "Switch off from the Bots page.",
  }, "switch");
}

export function loadProvisioningAlerts(supabase: SupabaseClient): Promise<ProvisioningAlert[]> {
  return rpc(supabase, "admin_list_provisioning_alerts", { p_include_cleared: false, p_limit: 50 }, "load").then(parseProvisioningAlerts);
}

/** Null marks every open provisioning alert for the signed-in staff member. */
export function ackProvisioningAlert(supabase: SupabaseClient, notificationId: string | null): Promise<unknown> {
  return rpc(supabase, "admin_ack_provisioning_alert", { p_notification_id: notificationId }, "load");
}
