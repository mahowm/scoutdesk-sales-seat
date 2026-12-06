import type { SupabaseClient } from "@supabase/supabase-js";
import {
  connectorAutoStatusArgs,
  connectorKeysError,
  connectorSecretArgs,
  connectorSecretIssue,
  connectorSecretsArgs,
  ConnectorKeysError,
  holdArgs,
  keySourceArgs,
  keySourceError,
  keySourceIssue,
  migrationArgs,
  migrationMarkIssue,
  parseConnectorAutoStatus,
  parseConnectorSecrets,
  parseKeySourceSave,
  type ConnectorAutoPayload,
  type ConnectorSecretsPayload,
  type KeySourceSave,
} from "@/lib/admin/connector-keys";

type RpcError = { code?: string | null; message?: string | null; details?: string | null; hint?: string | null };

export type SecretField = { value: string };

export type SecretSubmitResult = { ok: true } | { ok: false; message: string };

async function rpc(
  supabase: SupabaseClient,
  name: string,
  args: Record<string, unknown>,
  secret?: string,
  mapError: (code: string | null | undefined, message: string | null | undefined, secret?: string) => string = connectorKeysError,
): Promise<unknown> {
  try {
    const { data, error } = await supabase.schema("sales").rpc(name, args);
    if (error) {
      const rpcError = error as RpcError;
      throw new ConnectorKeysError(mapError(rpcError.code, rpcError.message, secret), rpcError.code);
    }
    return data;
  } catch (err) {
    if (err instanceof ConnectorKeysError) throw err;
    const raw = err instanceof Error ? err.message : "";
    throw new ConnectorKeysError(mapError(null, raw, secret), null);
  }
}

export function loadConnectorSecrets(supabase: SupabaseClient, connectorCode: string | null = null): Promise<ConnectorSecretsPayload> {
  return rpc(supabase, "admin_connector_secrets", connectorSecretsArgs(connectorCode)).then(parseConnectorSecrets);
}

export function loadConnectorAutoStatus(
  supabase: SupabaseClient,
  input?: { connectorCode?: string | null; onlyManaged?: boolean },
): Promise<ConnectorAutoPayload> {
  return rpc(supabase, "admin_connector_auto_status", connectorAutoStatusArgs(input)).then(parseConnectorAutoStatus);
}

/**
 * Saves one key through the signed-in browser client.
 * The field is blanked before the call. The value is an argument to the
 * database function and is not written anywhere else.
 */
export async function submitConnectorSecret(
  supabase: SupabaseClient,
  input: { field: SecretField; connectorCode: string; secretName: string; secretCount: number },
): Promise<SecretSubmitResult> {
  const value = input.field.value;
  input.field.value = "";
  try {
    const issue = connectorSecretIssue(value);
    if (issue) return { ok: false, message: issue };
    if (input.secretCount !== 1 && !input.secretName.trim()) return { ok: false, message: "That key was not accepted." };
    await rpc(
      supabase,
      "admin_set_connector_secret",
      connectorSecretArgs({
        connectorCode: input.connectorCode,
        value,
        secretName: input.secretName,
        secretCount: input.secretCount,
      }),
      value,
    );
    return { ok: true };
  } catch (err) {
    if (err instanceof ConnectorKeysError) return { ok: false, message: err.message };
    return { ok: false, message: "That was not saved." };
  } finally {
    input.field.value = "";
  }
}

export async function markConnectorMigration(
  supabase: SupabaseClient,
  input: { connectorCode: string; ref: string; clear?: boolean },
): Promise<unknown> {
  const ref = input.clear ? "" : input.ref;
  if (!input.clear) {
    const issue = migrationMarkIssue(ref);
    if (issue) throw new ConnectorKeysError(issue, "22023");
  }
  return rpc(supabase, "admin_mark_connector_migration", migrationArgs(input.connectorCode, ref));
}

/**
 * Replaces where a key is found. Blank url and steps clear it.
 * Refused unless the secrets read said this person can set keys.
 */
export async function saveConnectorKeySource(
  supabase: SupabaseClient,
  input: {
    canSet: boolean;
    connectorCode: string;
    secretName: string;
    secretCount: number;
    url: string;
    steps: string;
    clear?: boolean;
  },
): Promise<KeySourceSave> {
  if (!input.canSet) throw new ConnectorKeysError("You don't have permission to do this", "42501");
  if (input.secretCount !== 1 && !input.secretName.trim()) {
    throw new ConnectorKeysError("Choose which key this source belongs to.", "22023");
  }
  if (!input.clear) {
    const issue = keySourceIssue(input.url, input.steps);
    if (issue) throw new ConnectorKeysError(issue, "22023");
  }
  const data = await rpc(
    supabase,
    "admin_set_connector_key_source",
    keySourceArgs(input),
    undefined,
    (code, message) => keySourceError(code, message),
  );
  return parseKeySourceSave(data);
}

export async function setConnectorAutoHold(
  supabase: SupabaseClient,
  input: { connectorCode: string; hold: boolean },
): Promise<unknown> {
  return rpc(supabase, "admin_set_connector_auto_hold", holdArgs(input.connectorCode, input.hold));
}
