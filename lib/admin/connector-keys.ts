import { formatWhen } from "@/lib/format";
import { isMissingSequenceRpc } from "@/lib/sequences/model";

/** A registered key name. The value is never part of this shape. */
export type ConnectorSecretRow = {
  secret_name: string;
  label: string;
  required: boolean;
  set: boolean;
  updated_at: string | null;
};

export type ConnectorWithSecrets = {
  connector_code: string;
  connector_name: string;
  connection_status: string;
  all_required_set: boolean;
  secrets: ConnectorSecretRow[];
};

export type ConnectorSecretsPayload = {
  can_set: boolean;
  connectors: ConnectorWithSecrets[];
};

export type ConnectorMigration = {
  ok: boolean;
  ref: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
};

export type ConnectorSecretCheck = {
  ok: boolean;
  required: string[];
  missing: string[];
};

export type ConnectorSwitch = {
  ok: boolean;
  setting: string | null;
};

export type ConnectorHealth = {
  ok: boolean;
  state: string;
  window_minutes: number | null;
  last_run_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
};

export type ConnectorAutoChange = {
  at: string | null;
  action: string | null;
  to: string | null;
  rule: string | null;
};

export type ConnectorAutoRow = {
  connector_code: string;
  connector_name: string;
  connection_status: string;
  effective_status: string;
  managed: boolean;
  hold: boolean;
  verdict: string;
  rule: string | null;
  migration: ConnectorMigration;
  secrets: ConnectorSecretCheck;
  switch: ConnectorSwitch;
  health: ConnectorHealth;
  blockers: string[];
  last_auto_change: ConnectorAutoChange | null;
};

export type ConnectorAutoPayload = {
  enabled: boolean;
  approval_ref_set: boolean;
  can_edit: boolean;
  connectors: ConnectorAutoRow[];
};

export type ConnectorCard = {
  connector_code: string;
  connector_name: string;
  connection_status: string;
  all_required_set: boolean | null;
  secrets: ConnectorSecretRow[];
  auto: ConnectorAutoRow | null;
};

const BLOCKER_SENTENCE: Record<string, string> = {
  migration_not_reviewed: "The migration has not been reviewed.",
  secret_missing: "A required key is missing.",
  switch_off: "The worker switch is off.",
  health_no_data: "There is no recent run to judge.",
  health_failed: "The last run failed.",
  health_degraded: "Recent runs look degraded.",
  health_no_interval: "No expected interval is set, so freshness cannot be judged.",
};

const VERDICT_SENTENCE: Record<string, string> = {
  unmanaged: "Not managed automatically.",
  skip: "Skipped.",
  wait: "Waiting.",
  held: "Held.",
  promote: "Ready to connect.",
  demote: "Ready to mark broken.",
  keep: "Staying as it is.",
};

const HEALTH_STATE: Record<string, string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  failed: "Failed",
  no_data: "No recent run",
  no_interval: "No interval set",
};

export class ConnectorKeysError extends Error {
  code: string | null;
  constructor(message: string, code?: string | null) {
    super(message);
    this.name = "ConnectorKeysError";
    this.code = code ?? null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function flag(value: unknown): boolean {
  return value === true;
}

function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => text(item)).filter(Boolean);
}

function optionalText(value: unknown): string | null {
  const trimmed = text(value);
  return trimmed || null;
}

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Known fields only. A value, if one is ever returned, is dropped. */
export function parseConnectorSecrets(value: unknown): ConnectorSecretsPayload {
  const row = asRecord(value);
  const list = Array.isArray(row?.connectors) ? row.connectors : [];
  const connectors: ConnectorWithSecrets[] = [];
  for (const item of list) {
    const entry = asRecord(item);
    const connectorCode = text(entry?.connector_code);
    if (!entry || !connectorCode) continue;
    const secrets: ConnectorSecretRow[] = [];
    const secretList = Array.isArray(entry.secrets) ? entry.secrets : [];
    for (const secretItem of secretList) {
      const secret = asRecord(secretItem);
      const secretName = text(secret?.secret_name);
      if (!secret || !secretName) continue;
      secrets.push({
        secret_name: secretName,
        label: text(secret.label) || secretName,
        required: flag(secret.required),
        set: flag(secret.set),
        updated_at: optionalText(secret.updated_at),
      });
    }
    connectors.push({
      connector_code: connectorCode,
      connector_name: text(entry.connector_name) || connectorCode,
      connection_status: text(entry.connection_status),
      all_required_set: flag(entry.all_required_set),
      secrets,
    });
  }
  return { can_set: flag(row?.can_set), connectors };
}

function parseMigration(value: unknown): ConnectorMigration {
  const row = asRecord(value);
  return {
    ok: flag(row?.ok),
    ref: optionalText(row?.ref),
    reviewed_at: optionalText(row?.reviewed_at),
    reviewed_by: optionalText(row?.reviewed_by),
  };
}

function parseSecretCheck(value: unknown): ConnectorSecretCheck {
  const row = asRecord(value);
  return {
    ok: flag(row?.ok),
    required: textList(row?.required),
    missing: textList(row?.missing),
  };
}

function parseSwitch(value: unknown): ConnectorSwitch {
  const row = asRecord(value);
  return { ok: flag(row?.ok), setting: optionalText(row?.setting) };
}

function parseHealth(value: unknown): ConnectorHealth {
  const row = asRecord(value);
  return {
    ok: flag(row?.ok),
    state: text(row?.state),
    window_minutes: optionalNumber(row?.window_minutes),
    last_run_at: optionalText(row?.last_run_at),
    last_success_at: optionalText(row?.last_success_at),
    last_error: optionalText(row?.last_error),
  };
}

function parseAutoChange(value: unknown): ConnectorAutoChange | null {
  const row = asRecord(value);
  if (!row) return null;
  const change = {
    at: optionalText(row.at),
    action: optionalText(row.action),
    to: optionalText(row.to),
    rule: optionalText(row.rule),
  };
  if (!change.at && !change.action && !change.to && !change.rule) return null;
  return change;
}

export function parseConnectorAutoStatus(value: unknown): ConnectorAutoPayload {
  const row = asRecord(value);
  const list = Array.isArray(row?.connectors) ? row.connectors : [];
  const connectors: ConnectorAutoRow[] = [];
  for (const item of list) {
    const entry = asRecord(item);
    const connectorCode = text(entry?.connector_code);
    if (!entry || !connectorCode) continue;
    connectors.push({
      connector_code: connectorCode,
      connector_name: text(entry.connector_name) || connectorCode,
      connection_status: text(entry.connection_status),
      effective_status: text(entry.effective_status),
      managed: flag(entry.managed),
      hold: flag(entry.hold),
      verdict: text(entry.verdict),
      rule: optionalText(entry.rule),
      migration: parseMigration(entry.migration),
      secrets: parseSecretCheck(entry.secrets),
      switch: parseSwitch(entry.switch),
      health: parseHealth(entry.health),
      blockers: textList(entry.blockers),
      last_auto_change: parseAutoChange(entry.last_auto_change),
    });
  }
  return {
    enabled: flag(row?.enabled),
    approval_ref_set: flag(row?.approval_ref_set),
    can_edit: flag(row?.can_edit),
    connectors,
  };
}

/** Status order first, then any key-only connector the status list did not include. */
export function mergeConnectorCards(
  secrets: ConnectorSecretsPayload | null,
  status: ConnectorAutoPayload | null,
): ConnectorCard[] {
  const byCode = new Map<string, ConnectorCard>();
  for (const row of status?.connectors ?? []) {
    byCode.set(row.connector_code, {
      connector_code: row.connector_code,
      connector_name: row.connector_name,
      connection_status: row.connection_status,
      all_required_set: null,
      secrets: [],
      auto: row,
    });
  }
  for (const row of secrets?.connectors ?? []) {
    const existing = byCode.get(row.connector_code);
    if (existing) {
      existing.connector_name = existing.connector_name || row.connector_name;
      existing.connection_status = existing.connection_status || row.connection_status;
      existing.all_required_set = row.all_required_set;
      existing.secrets = row.secrets;
    } else {
      byCode.set(row.connector_code, {
        connector_code: row.connector_code,
        connector_name: row.connector_name,
        connection_status: row.connection_status,
        all_required_set: row.all_required_set,
        secrets: row.secrets,
        auto: null,
      });
    }
  }
  return [...byCode.values()];
}

/** 4 to 2000 characters, no whitespace. Blank is refused and never deletes a key. */
export function connectorSecretIssue(value: string): string | null {
  if (value.trim().length === 0) return "Enter a key. A blank value does not remove the saved one.";
  if (/\s/u.test(value)) return "The key cannot contain spaces or line breaks.";
  if (value.length < 4) return "The key must be at least 4 characters.";
  if (value.length > 2000) return "The key must be 2,000 characters or fewer.";
  return null;
}

export function connectorSecretsArgs(connectorCode: string | null = null): { p_connector_code: string | null } {
  return { p_connector_code: connectorCode };
}

export function connectorAutoStatusArgs(input?: { connectorCode?: string | null; onlyManaged?: boolean }): {
  p_connector_code: string | null;
  p_only_managed: boolean;
} {
  return {
    p_connector_code: input?.connectorCode ?? null,
    p_only_managed: input?.onlyManaged ?? false,
  };
}

/**
 * p_secret_name is sent whenever the connector has more than one key.
 * A single key omits it, which is the only case the database allows that.
 */
export function connectorSecretArgs(input: {
  connectorCode: string;
  value: string;
  secretName: string;
  secretCount: number;
}): Record<string, unknown> {
  const args: Record<string, unknown> = {
    p_connector_code: input.connectorCode,
    p_value: input.value,
  };
  if (input.secretCount !== 1) args.p_secret_name = input.secretName;
  return args;
}

/** A review reference names the migration and where it was applied. Blank clears it. */
export function migrationMarkIssue(ref: string): string | null {
  if (ref.trim().length < 4) return "Name the reviewed migration and where it was applied, in at least 4 characters.";
  return null;
}

export function migrationArgs(connectorCode: string, ref: string): { p_connector_code: string; p_ref: string } {
  return { p_connector_code: connectorCode, p_ref: ref.trim() };
}

export function holdArgs(connectorCode: string, hold: boolean): { p_connector_code: string; p_hold: boolean } {
  return { p_connector_code: connectorCode, p_hold: hold };
}

function withoutSecret(message: string, secret?: string): string {
  let cleaned = message;
  if (secret) {
    cleaned = cleaned.split(secret).join("");
    const encoded = encodeURIComponent(secret);
    if (encoded && encoded !== secret) cleaned = cleaned.split(encoded).join("");
  }
  return cleaned.replace(/\s+/g, " ").trim();
}

function inputMessage(message: string | null | undefined, secret?: string): string {
  const raw = message ?? "";
  if (secret && raw.includes(secret)) return "That key was not accepted.";
  const cleaned = withoutSecret(raw, secret);
  return cleaned || "That key was not accepted.";
}

function safeDetail(message: string | null | undefined, secret?: string): string {
  const raw = message ?? "";
  if (secret && raw.includes(secret)) return "That was not saved.";
  const cleaned = withoutSecret(raw, secret);
  return cleaned || "That was not saved.";
}

/** SQLSTATE text for this page. The typed key is never copied into the sentence. */
export function connectorKeysError(code: string | null | undefined, message: string | null | undefined, secret?: string): string {
  if (isMissingSequenceRpc(code, message)) return "This is not on this database yet.";
  switch (code) {
    case "42501":
      return "You don't have permission to do this";
    case "P0002":
      return "Connector not found";
    case "22023":
      return inputMessage(message, secret);
    case "55000":
      return "This connector is not in the right state.";
    default:
      return safeDetail(message, secret);
  }
}

export function actionMessage(err: unknown): string {
  if (err instanceof ConnectorKeysError) return err.message;
  return "That was not saved.";
}

export function statusWords(status: string): string {
  return status.replaceAll("_", " ");
}

export function updatedLabel(iso: string | null): string {
  if (!iso) return "Not updated yet";
  const when = formatWhen(iso);
  return when === "—" ? "Not updated yet" : `Updated ${when}`;
}

export function blockerSentence(code: string): string {
  const known = BLOCKER_SENTENCE[code];
  if (known) return known;
  const words = code.replaceAll("_", " ").trim();
  if (!words) return "Something is blocking this connector.";
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
}

export function verdictSentence(verdict: string): string {
  return VERDICT_SENTENCE[verdict] ?? (verdict ? verdict.replaceAll("_", " ") : "No verdict yet.");
}

export function migrationTick(ok: boolean): string {
  return ok ? "Migration reviewed." : "Migration not reviewed.";
}

export type TickTone = "good" | "bad" | "neutral";

export type SecretsTick = { label: string; tone: TickTone };

/** No registered key name is neutral. A green tick is only for keys that are in place. */
export function secretsTick(input: { ok: boolean; keyNames: number }): SecretsTick {
  if (input.keyNames === 0) return { label: "No keys needed", tone: "neutral" };
  if (input.ok) return { label: "Keys in place.", tone: "good" };
  return { label: "A required key is missing.", tone: "bad" };
}

export function keyNameCount(card: { secrets: { secret_name: string }[]; auto: ConnectorAutoRow | null }): number {
  const names = new Set<string>();
  for (const secret of card.secrets) if (secret.secret_name) names.add(secret.secret_name);
  for (const name of card.auto?.secrets.required ?? []) if (name) names.add(name);
  for (const name of card.auto?.secrets.missing ?? []) if (name) names.add(name);
  return names.size;
}

export function healthTick(health: ConnectorHealth): string {
  const state = HEALTH_STATE[health.state] ?? (health.state ? health.state.replaceAll("_", " ") : "Unknown");
  return `Health: ${state}.`;
}

/** 86400 minutes is 60 days. Under a day is shown in hours. */
export function freshnessWindow(minutes: number): string {
  if (minutes >= 1440) {
    const days = minutes / 1440;
    const shown = Number.isInteger(days) ? days : Math.round(days * 10) / 10;
    return shown === 1 ? "1 day" : `${shown} days`;
  }
  const hours = minutes / 60;
  const shown = Number.isInteger(hours) ? hours : Math.round(hours * 10) / 10;
  return shown === 1 ? "1 hour" : `${shown} hours`;
}

export function healthDetails(health: ConnectorHealth): string[] {
  const lines: string[] = [];
  if (typeof health.window_minutes === "number") lines.push(`Freshness window: ${freshnessWindow(health.window_minutes)}.`);
  if (health.last_run_at) lines.push(`Last run ${formatWhen(health.last_run_at)}.`);
  if (health.last_success_at) lines.push(`Last success ${formatWhen(health.last_success_at)}.`);
  if (health.last_error) lines.push(`Last error (technical): ${health.last_error}`);
  return lines;
}

/** On or off only. The setting name is not part of this sentence. */
export function switchSentence(worker: ConnectorSwitch): string {
  const on = worker.setting ? worker.ok : true;
  return on ? "Worker switch: on" : "Worker switch: off";
}

export function autoChangeSentence(change: ConnectorAutoChange | null): string {
  if (!change) return "No automatic change yet.";
  const when = change.at ? formatWhen(change.at) : "an unknown time";
  const to = change.to ? ` to ${statusWords(change.to)}` : "";
  if (change.action === "connector_auto_connected") return `Last automatic change: connected${to} on ${when}.`;
  if (change.action === "connector_auto_demoted") return `Last automatic change: marked broken${to} on ${when}.`;
  return `Last automatic change${to} on ${when}.`;
}

export function managedSentence(managed: boolean, hold: boolean): string {
  if (hold) return "Held by staff. Automatic changes will leave this connector alone.";
  if (managed) return "Managed automatically.";
  return "Not managed automatically.";
}

/** The verdict line, plus the managed line only when it says something else. */
export function cardIntro(auto: { verdict: string; managed: boolean; hold: boolean }): string[] {
  const verdict = verdictSentence(auto.verdict);
  const managed = managedSentence(auto.managed, auto.hold);
  if (sameWords(verdict, managed)) return [`Verdict: ${verdict}`];
  return [`Verdict: ${verdict}`, managed];
}

function sameWords(left: string, right: string): boolean {
  return left.replace(/\.$/, "").trim().toLowerCase() === right.replace(/\.$/, "").trim().toLowerCase();
}

/**
 * Blockers whose words are already on a tick stay off the list.
 * An empty result does not mean nothing is blocking: the ticks still say it.
 */
export function blockersBeyondTicks(input: {
  blockers: string[];
  migrationOk: boolean;
  secretsLabel: string;
  health: ConnectorHealth;
}): string[] {
  const said = new Set(
    [migrationTick(input.migrationOk), input.secretsLabel, healthTick(input.health)].map((line) => line.replace(/\.$/, "").trim().toLowerCase()),
  );
  return input.blockers.flatMap((code) => {
    if (code === "migration_not_reviewed" && !input.migrationOk) return [];
    if (code === "secret_missing" && sameWords(input.secretsLabel, "A required key is missing.")) return [];
    if (code === "health_no_data" && input.health.state === "no_data") return [];
    if (code === "health_failed" && input.health.state === "failed") return [];
    if (code === "health_degraded" && input.health.state === "degraded") return [];
    if (code === "health_no_interval" && input.health.state === "no_interval") return [];
    const sentence = blockerSentence(code);
    if (said.has(sentence.replace(/\.$/, "").trim().toLowerCase())) return [];
    return [sentence];
  });
}

export function filterConnectorCards(
  cards: ConnectorCard[],
  input: { query: string; onlyWithKeys: boolean },
): ConnectorCard[] {
  const query = input.query.trim().toLowerCase();
  return cards.filter((card) => {
    if (input.onlyWithKeys && keyNameCount(card) === 0) return false;
    if (!query) return true;
    return card.connector_name.toLowerCase().includes(query) || card.connector_code.toLowerCase().includes(query);
  });
}

export function effectiveSentence(connection: string, effective: string): string | null {
  if (!effective || effective === connection) return null;
  return `Treated as ${statusWords(effective)}.`;
}

export function autoOverview(enabled: boolean, approvalRefSet: boolean): string[] {
  return [
    enabled
      ? "Automatic changes are on."
      : "Automatic changes are switched off. Nothing moves on its own yet.",
    approvalRefSet ? "A standing approval is on file." : "No standing approval is on file yet.",
  ];
}
