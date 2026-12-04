/** Staff bots page. Off unless NEXT_PUBLIC_STAFF_BOTS_PAGE is exactly "true". */

export function staffBotsPageEnabled(): boolean {
  return process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE === "true";
}

/** Nav and alert links. Staff admin role only, and only when the flag is on. */
export function showBotsNav(role: string | null | undefined): boolean {
  return staffBotsPageEnabled() && role === "admin";
}

export type BotsGate = "allow" | "missing" | "deny";

/**
 * Signed-in aal2 staff admin, not acting as. `admin_whoami().role === "admin"`
 * is the portal's read of the staff role core.admin_assert(array['admin']) enforces.
 * can_set_secrets false, or any other failure, is a denial. A missing RPC is "missing".
 */
export function botsGateDecision(input: {
  flag: boolean;
  aal: string | null;
  actingAs: boolean;
  role: string | null;
  botsMissing: boolean;
  botsError: boolean;
  canSetSecrets: boolean | null;
}): BotsGate {
  if (!input.flag || input.actingAs || input.aal !== "aal2" || input.role !== "admin") return "deny";
  if (input.botsMissing) return "missing";
  if (input.botsError || input.canSetSecrets !== true) return "deny";
  return "allow";
}

export const BOT_STAGES = ["research", "contact_find", "draft", "qa"] as const;
export type BotStage = (typeof BOT_STAGES)[number];

const STAGE_LABEL: Record<BotStage, string> = {
  research: "Research",
  contact_find: "Contacts",
  draft: "Messaging",
  qa: "QA",
};

export function stageLabel(stage: string): string {
  return STAGE_LABEL[stage as BotStage] ?? stage.replaceAll("_", " ");
}

export function statusChip(status: string): string {
  switch (status) {
    case "not_built":
      return "Not built";
    case "built":
      return "Built, add secrets";
    case "connected":
      return "Connected";
    case "on":
      return "On";
    default:
      return status.replaceAll("_", " ");
  }
}

export function provisioningWords(status: string): string {
  switch (status) {
    case "requested":
      return "Requested";
    case "bots_created":
      return "Bots created";
    case "awaiting_secrets":
      return "Awaiting secrets";
    case "ready":
      return "Ready";
    case "failed":
      return "Failed";
    default:
      return status.replaceAll("_", " ");
  }
}

export type BotRow = {
  client_id: string;
  client_code: string;
  client_name: string;
  provisioning_status: string;
  stage: string;
  stage_key: string;
  agent: string;
  bot_name: string;
  bot_id: string;
  url_secret: string;
  key_secret: string;
  url_present: boolean;
  key_present: boolean;
  route_exists: boolean;
  enabled: boolean;
  status: string;
  client_all_present: boolean;
  client_all_enabled: boolean;
};

export type ClientBots = {
  client_id: string;
  client_code: string;
  client_name: string;
  provisioning_status: string;
  client_all_present: boolean;
  client_all_enabled: boolean;
  bots: BotRow[];
};

export type BotsPayload = {
  can_set_secrets: boolean;
  clients: ClientBots[];
};

export type SecretSave = {
  url_present: boolean;
  key_present: boolean;
  changed: { url: boolean; key: boolean };
};

export type ProvisioningAlert = {
  id: string;
  kind: string;
  title: string;
  body: string;
  client_id: string;
  client_name: string;
  open: boolean;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function flag(value: unknown): boolean {
  return value === true;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Known fields only. Secret values are never copied, even if a row carries them. */
export function parseBotRow(value: unknown): BotRow | null {
  const row = asRecord(value);
  const clientId = text(row?.client_id);
  if (!row || !clientId) return null;
  return {
    client_id: clientId,
    client_code: text(row.client_code),
    client_name: text(row.client_name) || "Client",
    provisioning_status: text(row.provisioning_status),
    stage: text(row.stage),
    stage_key: text(row.stage_key),
    agent: text(row.agent),
    bot_name: text(row.bot_name) || "Bot",
    bot_id: text(row.bot_id),
    url_secret: text(row.url_secret),
    key_secret: text(row.key_secret),
    url_present: flag(row.url_present),
    key_present: flag(row.key_present),
    route_exists: flag(row.route_exists),
    enabled: flag(row.enabled),
    status: text(row.status),
    client_all_present: flag(row.client_all_present),
    client_all_enabled: flag(row.client_all_enabled),
  };
}

export function parseBotsPayload(value: unknown): BotsPayload {
  const row = asRecord(value);
  const list = Array.isArray(row?.bots) ? row.bots : [];
  const groups = new Map<string, ClientBots>();
  for (const item of list) {
    const bot = parseBotRow(item);
    if (!bot) continue;
    const existing = groups.get(bot.client_id);
    if (existing) {
      existing.bots.push(bot);
      existing.client_all_present = existing.client_all_present || bot.client_all_present;
      existing.client_all_enabled = existing.client_all_enabled || bot.client_all_enabled;
    } else {
      groups.set(bot.client_id, {
        client_id: bot.client_id,
        client_code: bot.client_code,
        client_name: bot.client_name,
        provisioning_status: bot.provisioning_status,
        client_all_present: bot.client_all_present,
        client_all_enabled: bot.client_all_enabled,
        bots: [bot],
      });
    }
  }
  const clients = [...groups.values()];
  for (const client of clients) {
    client.bots.sort((left, right) => stageRank(left.stage) - stageRank(right.stage));
  }
  return { can_set_secrets: flag(row?.can_set_secrets), clients };
}

function stageRank(stage: string): number {
  const at = BOT_STAGES.indexOf(stage as BotStage);
  return at < 0 ? BOT_STAGES.length : at;
}

/** Eight flags: URL and key on each of the four stages. */
export function secretsPresent(bots: BotRow[]): number {
  return bots.reduce((count, bot) => count + (bot.url_present ? 1 : 0) + (bot.key_present ? 1 : 0), 0);
}

export function showSecretForm(canSetSecrets: boolean, provisioningStatus: string): boolean {
  return canSetSecrets && (provisioningStatus === "awaiting_secrets" || provisioningStatus === "ready");
}

export function secretFormLocked(provisioningStatus: string): boolean {
  return provisioningStatus === "requested" || provisioningStatus === "bots_created";
}

export function blankToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function secretSavedNote(changed: { url?: boolean; key?: boolean } | null | undefined): string {
  const parts: string[] = [];
  if (changed?.url) parts.push("URL saved");
  if (changed?.key) parts.push("Key saved");
  return parts.join(" · ");
}

export function parseSecretSave(value: unknown): SecretSave {
  const row = asRecord(value);
  const changed = asRecord(row?.changed);
  return {
    url_present: flag(row?.url_present),
    key_present: flag(row?.key_present),
    changed: { url: flag(changed?.url), key: flag(changed?.key) },
  };
}

export function botCallMissing(code: string | null | undefined, message: string | null | undefined): boolean {
  if (code === "PGRST202" || code === "404" || code === "42883") return true;
  return /could not find the function|schema cache|404/i.test(message || "");
}

export function botCallError(code: string | null | undefined, message: string | null | undefined, kind: "load" | "secret" | "switch"): string {
  if (botCallMissing(code, message)) return "Not available yet";
  const detail = message?.trim() || "";
  if (code === "22023") return detail || "That was not accepted.";
  if (code === "42501") return "Staff admin with 2-step sign-in required";
  if (code === "55000" && kind === "switch") return detail || "Bots are not built yet";
  if (code === "55000") return "Bots are not built yet";
  return detail || "That was not saved.";
}

const CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only a client id. Never a secret. */
export function botsClientHref(clientId: string | null | undefined): string | null {
  const id = clientId?.trim() || "";
  if (!CLIENT_ID.test(id)) return null;
  return `/admin/bots?client=${id}`;
}

export function botsAlertOpensPage(kind: string | null | undefined): boolean {
  return kind === "client_bots_connect" || kind === "client_bots_ready" || kind === "client_bots_failed";
}

/** The link is only for a staff admin while the page is switched on. */
export function botsAlertHrefFor(role: string | null | undefined, kind: string | null | undefined, clientId: string | null | undefined): string | null {
  if (!showBotsNav(role) || !botsAlertOpensPage(kind)) return null;
  return botsClientHref(clientId);
}

export function botsAlertTitle(alert: { kind: string; title: string; client_name: string }): string {
  if (alert.title) return alert.title;
  if (alert.kind === "client_bots_connect") return `${alert.client_name || "Client"} bots ready to connect`;
  return alert.client_name || "Bots";
}

export function parseProvisioningAlerts(value: unknown): ProvisioningAlert[] {
  const row = asRecord(value);
  const list = Array.isArray(row?.alerts) ? row.alerts : Array.isArray(value) ? value : [];
  const alerts: ProvisioningAlert[] = [];
  for (const item of list) {
    const alert = asRecord(item);
    const id = text(alert?.notification_id);
    if (!alert || !id) continue;
    alerts.push({
      id,
      kind: text(alert.kind),
      title: text(alert.title),
      body: text(alert.body),
      client_id: text(alert.client_id),
      client_name: text(alert.client_name) || "Client",
      open: alert.open !== false && !text(alert.read_at),
    });
  }
  return alerts;
}
