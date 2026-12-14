import { formatWhen } from "@/lib/format";
import { isMissingSequenceRpc } from "@/lib/sequences/model";

/** Where staff get a key. Steps are plain text, never HTML. */
export type KeySource = {
  url: string;
  steps: string;
  steps_list: string[];
};

/** A registered key name. The value is never part of this shape. */
export type ConnectorSecretRow = {
  secret_name: string;
  label: string;
  required: boolean;
  set: boolean;
  updated_at: string | null;
  settable: boolean;
  key_source_url: string | null;
  key_source_steps: string;
  key_source_steps_list: string[];
  shared_with: string[];
};

export type ConnectorWithSecrets = {
  connector_code: string;
  connector_name: string;
  connection_status: string;
  all_required_set: boolean;
  key_source: KeySource | null;
  key_source_missing: boolean;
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
  key_source: KeySource | null;
  key_source_missing: boolean;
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

function plainLines(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => (typeof item === "string" ? [item.trim()] : [])).filter(Boolean);
}

function parseSharedWith(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      const name = item.trim();
      if (name) names.push(name);
      continue;
    }
    const row = asRecord(item);
    const name = text(row?.connector_name) || text(row?.name);
    if (name) names.push(name);
  }
  return names;
}

function parseSteps(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Known fields only. A value, if one is ever returned, is dropped. Absent settable stays editable. */
export function parseSecretRow(value: unknown): ConnectorSecretRow | null {
  const secret = asRecord(value);
  const secretName = text(secret?.secret_name);
  if (!secret || !secretName) return null;
  const steps = parseSteps(secret.key_source_steps);
  const stepsList = plainLines(secret.key_source_steps_list);
  return {
    secret_name: secretName,
    label: text(secret.label) || secretName,
    required: flag(secret.required),
    set: flag(secret.set),
    updated_at: optionalText(secret.updated_at),
    settable: secret.settable !== false,
    key_source_url: optionalText(secret.key_source_url),
    key_source_steps: steps,
    key_source_steps_list: stepsList.length > 0 ? stepsList : steps.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
    shared_with: parseSharedWith(secret.shared_with),
  };
}

function parseKeySource(value: unknown): KeySource | null {
  const row = asRecord(value);
  if (!row) return null;
  const url = optionalText(row.url) ?? "";
  const steps = parseSteps(row.steps);
  const stepsList = plainLines(row.steps_list);
  const list = stepsList.length > 0 ? stepsList : steps.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!url && list.length === 0) return null;
  return { url, steps, steps_list: list };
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
    const secrets = (Array.isArray(entry.secrets) ? entry.secrets : []).flatMap((secretItem) => {
      const secret = parseSecretRow(secretItem);
      return secret ? [secret] : [];
    });
    connectors.push({
      connector_code: connectorCode,
      connector_name: text(entry.connector_name) || connectorCode,
      connection_status: text(entry.connection_status),
      all_required_set: flag(entry.all_required_set),
      key_source: parseKeySource(entry.key_source),
      key_source_missing: flag(entry.key_source_missing),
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
      key_source: null,
      key_source_missing: false,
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
      existing.key_source = row.key_source;
      existing.key_source_missing = row.key_source_missing;
      existing.secrets = row.secrets;
    } else {
      byCode.set(row.connector_code, {
        connector_code: row.connector_code,
        connector_name: row.connector_name,
        connection_status: row.connection_status,
        all_required_set: row.all_required_set,
        key_source: row.key_source,
        key_source_missing: row.key_source_missing,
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

export function keySourceLines(steps: string): string[] {
  return steps.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

export function keySourceHttps(url: string): string | null {
  const address = url.trim();
  if (!address || /\s/u.test(address) || address.length > 500) return null;
  try {
    const parsed = new URL(address);
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function keySourceHost(url: string): string | null {
  const href = keySourceHttps(url);
  if (!href) return null;
  return new URL(href).hostname;
}

/** Blank address and blank steps clear the source. Otherwise both must be valid. */
export function keySourceIssue(url: string, steps: string): string | null {
  const address = url.trim();
  const lines = keySourceLines(steps);
  const body = lines.join("\n");
  if (!address && lines.length === 0) return null;
  if (!address || !keySourceHttps(address)) return "Use an https address, with no spaces, of at most 500 characters.";
  if (lines.length < 1 || lines.length > 3) return "Write 1 to 3 steps, one on each line.";
  if (body.length > 400) return "Steps must be 400 characters or fewer.";
  if (/[<>]/.test(body)) return "Steps must be plain text.";
  return null;
}

/** Both fields are always sent. p_secret_name goes out when there is more than one key. */
export function keySourceArgs(input: {
  connectorCode: string;
  secretName: string;
  secretCount: number;
  url: string;
  steps: string;
  clear?: boolean;
}): Record<string, unknown> {
  const args: Record<string, unknown> = {
    p_connector_code: input.connectorCode,
    p_url: input.clear ? "" : input.url.trim(),
    p_steps: input.clear ? "" : keySourceLines(input.steps).join("\n"),
  };
  if (input.secretCount !== 1) args.p_secret_name = input.secretName;
  return args;
}

function keySourceInputMessage(message: string): string {
  const raw = message.toLowerCase();
  if (/plain text|html|markup/.test(raw)) return "Steps must be plain text.";
  if (/too long|400/.test(raw)) return "Steps must be 400 characters or fewer.";
  if (/secret_name/.test(raw) && /not registered/.test(raw)) return "That key name is not registered.";
  if (/several|more than one|secret_name/.test(raw)) return "Choose which key this source belongs to.";
  if (/1 to 3|three steps|number of steps/.test(raw)) return "Write 1 to 3 steps, one on each line.";
  if (/url|https/.test(raw)) return "Use an https address, with no spaces, of at most 500 characters.";
  return "That source was not accepted.";
}

/** Staff sentences for the source call. The typed key is never involved. */
export function keySourceError(code: string | null | undefined, message: string | null | undefined): string {
  if (isMissingSequenceRpc(code, message)) return "This is not on this database yet.";
  const raw = message ?? "";
  switch (code) {
    case "42501":
      if (/internal/i.test(raw)) return "This key is internal, so it has no website and cannot be edited.";
      return "You don't have permission to do this";
    case "P0002":
      return "Connector not found";
    case "55000":
      if (/retired/i.test(raw)) return "This connector is retired.";
      if (/key name|registered/i.test(raw)) return "This connector has no registered key name.";
      return "This connector is not in the right state.";
    case "22023":
      return keySourceInputMessage(raw);
    default:
      return "That source was not saved.";
  }
}

export type KeySourceSave = {
  ok: boolean;
  connector_code: string;
  secret_name: string;
  key_source_url: string | null;
  key_source_steps: string;
  key_source_steps_list: string[];
  cleared: boolean;
  shared_with: string[];
  secrets: ConnectorSecretRow[];
};

export function parseKeySourceSave(value: unknown): KeySourceSave {
  const row = asRecord(value);
  const secrets = (Array.isArray(row?.secrets) ? row.secrets : []).flatMap((item) => {
    const secret = parseSecretRow(item);
    return secret ? [secret] : [];
  });
  const secretName = text(row?.secret_name);
  const shared = parseSharedWith(row?.shared_with);
  return {
    ok: flag(row?.ok),
    connector_code: text(row?.connector_code),
    secret_name: secretName,
    key_source_url: optionalText(row?.key_source_url),
    key_source_steps: parseSteps(row?.key_source_steps),
    key_source_steps_list: plainLines(row?.key_source_steps_list),
    cleared: flag(row?.cleared),
    shared_with: shared,
    secrets: secrets.map((secret) => secret.secret_name === secretName ? { ...secret, shared_with: shared } : secret),
  };
}

export function deriveConnectorSource(secrets: ConnectorSecretRow[]): { key_source: KeySource | null; key_source_missing: boolean } {
  const first = secrets.find((secret) => secret.key_source_url);
  return {
    key_source: first?.key_source_url
      ? { url: first.key_source_url, steps: first.key_source_steps, steps_list: first.key_source_steps_list }
      : null,
    key_source_missing: secrets.some((secret) => secret.settable && !secret.key_source_url),
  };
}

/** Replace one connector's keys from the save reply. Secret values are not kept. */
export function applyKeySourceSave(payload: ConnectorSecretsPayload, save: KeySourceSave): ConnectorSecretsPayload {
  const derived = deriveConnectorSource(save.secrets);
  return {
    ...payload,
    connectors: payload.connectors.map((connector) => {
      if (connector.connector_code !== save.connector_code) return connector;
      return { ...connector, ...derived, secrets: save.secrets };
    }),
  };
}

export function alsoUsedBy(names: string[]): string | null {
  const unique = [...new Set(names.map((name) => name.trim()).filter(Boolean))];
  if (unique.length === 0) return null;
  if (unique.length === 1) return `Also used by ${unique[0]}.`;
  if (unique.length === 2) return `Also used by ${unique[0]} and ${unique[1]}.`;
  return `Also used by ${unique.slice(0, -1).join(", ")} and ${unique.at(-1)}.`;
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

export type KeyStatusFilter = "not_set" | "set" | "all";

/** Not set when any registered key is unset. Set when every registered key is set. */
export function keyStatusOf(card: { secrets: { set: boolean }[] }): "not_set" | "set" | "none" {
  if (card.secrets.length === 0) return "none";
  return card.secrets.some((secret) => secret.set !== true) ? "not_set" : "set";
}

export function cardMatchesKeyStatus(card: { secrets: { set: boolean }[] }, filter: KeyStatusFilter): boolean {
  if (filter === "all") return true;
  return keyStatusOf(card) === filter;
}

/** The narrowest filter that still shows this connector. No keys means All. */
export function filterForConnector(card: { secrets: { set: boolean }[] }): KeyStatusFilter {
  const status = keyStatusOf(card);
  return status === "none" ? "all" : status;
}

export function filterConnectorCards(
  cards: ConnectorCard[],
  input: { query: string; onlyWithKeys?: boolean; keyStatus?: KeyStatusFilter },
): ConnectorCard[] {
  const query = input.query.trim().toLowerCase();
  return cards.filter((card) => {
    if (input.keyStatus) {
      if (!cardMatchesKeyStatus(card, input.keyStatus)) return false;
    } else if (input.onlyWithKeys && keyNameCount(card) === 0) return false;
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
