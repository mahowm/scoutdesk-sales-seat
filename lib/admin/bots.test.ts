import assert from "node:assert/strict";
import test from "node:test";
import {
  blankToNull,
  botCallError,
  botCallMissing,
  botsAlertHrefFor,
  botsAlertOpensPage,
  botsAlertTitle,
  botsClientHref,
  botsGateDecision,
  parseBotsPayload,
  parseProvisioningAlerts,
  secretFormLocked,
  secretSavedNote,
  secretsPresent,
  showBotsNav,
  showSecretForm,
  staffBotsPageEnabled,
  stageLabel,
  statusChip,
} from "./bots";

const row = (stage: string, extra: Record<string, unknown> = {}) => ({
  client_id: "11111111-1111-4111-8111-111111111111",
  client_code: "qualintro",
  client_name: "Qualintro",
  provisioning_status: "awaiting_secrets",
  stage,
  stage_key: stage,
  agent: stage,
  bot_name: `${stage} bot`,
  bot_id: "bot",
  url_secret: `url_${stage}`,
  key_secret: `key_${stage}`,
  url_present: stage === "research",
  key_present: false,
  route_exists: false,
  enabled: false,
  status: "built",
  client_all_present: false,
  client_all_enabled: false,
  url: "https://must-not-be-kept.example",
  key: "secret-value",
  ...extra,
});

test("the bots page is off unless the flag is exactly true", () => {
  const previous = process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE;
  delete process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE;
  assert.equal(staffBotsPageEnabled(), false);
  assert.equal(showBotsNav("admin"), false);
  process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE = "false";
  assert.equal(staffBotsPageEnabled(), false);
  process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE = "true";
  assert.equal(staffBotsPageEnabled(), true);
  assert.equal(showBotsNav("admin"), true);
  assert.equal(showBotsNav("operator"), false);
  assert.equal(showBotsNav("qa"), false);
  if (previous === undefined) delete process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE;
  else process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE = previous;
});

test("only an aal2 staff admin with secrets access is allowed", () => {
  const allowed = {
    flag: true,
    aal: "aal2",
    actingAs: false,
    role: "admin",
    botsMissing: false,
    botsError: false,
    canSetSecrets: true,
  };
  assert.equal(botsGateDecision(allowed), "allow");
  assert.equal(botsGateDecision({ ...allowed, flag: false }), "deny");
  assert.equal(botsGateDecision({ ...allowed, aal: "aal1" }), "deny");
  assert.equal(botsGateDecision({ ...allowed, aal: null }), "deny");
  assert.equal(botsGateDecision({ ...allowed, actingAs: true }), "deny");
  assert.equal(botsGateDecision({ ...allowed, role: "operator" }), "deny");
  assert.equal(botsGateDecision({ ...allowed, role: null }), "deny");
  assert.equal(botsGateDecision({ ...allowed, canSetSecrets: false }), "deny");
  assert.equal(botsGateDecision({ ...allowed, botsError: true }), "deny");
  assert.equal(botsGateDecision({ ...allowed, botsMissing: true, canSetSecrets: null }), "missing");
});

test("bots are grouped in stage order and secret values are dropped", () => {
  const parsed = parseBotsPayload({
    can_set_secrets: true,
    bots: [row("qa"), row("research"), row("draft"), row("contact_find")],
  });
  assert.equal(parsed.can_set_secrets, true);
  assert.deepEqual(parsed.clients[0].bots.map((bot) => bot.stage), ["research", "contact_find", "draft", "qa"]);
  assert.equal(JSON.stringify(parsed).includes("must-not-be-kept"), false);
  assert.equal(JSON.stringify(parsed).includes("secret-value"), false);
  assert.equal(secretsPresent(parsed.clients[0].bots), 1);
  assert.equal(stageLabel("contact_find"), "Contacts");
  assert.equal(stageLabel("draft"), "Messaging");
  assert.equal(statusChip("built"), "Built, add secrets");
  assert.equal(statusChip("on"), "On");
});

test("the paste form is only for awaiting secrets or ready, and empty fields are null", () => {
  assert.equal(showSecretForm(true, "awaiting_secrets"), true);
  assert.equal(showSecretForm(true, "ready"), true);
  assert.equal(showSecretForm(false, "ready"), false);
  assert.equal(showSecretForm(true, "requested"), false);
  assert.equal(secretFormLocked("requested"), true);
  assert.equal(secretFormLocked("bots_created"), true);
  assert.equal(secretFormLocked("ready"), false);
  assert.equal(blankToNull("  https://hooks.example/a  "), "https://hooks.example/a");
  assert.equal(blankToNull("   "), null);
  assert.equal(secretSavedNote({ url: true, key: false }), "URL saved");
  assert.equal(secretSavedNote({ url: true, key: true }), "URL saved · Key saved");
  assert.equal(secretSavedNote({ url: false, key: false }), "");
});

test("bot errors stay plain and a missing function is not available yet", () => {
  assert.equal(botCallMissing("PGRST202", "Could not find the function"), true);
  assert.equal(botCallMissing("404", null), true);
  assert.equal(botCallError("PGRST202", "missing", "load"), "Not available yet");
  assert.equal(botCallError("22023", "The URL must start with https://", "secret"), "The URL must start with https://");
  assert.equal(botCallError("42501", "permission denied", "secret"), "Staff admin with 2-step sign-in required");
  assert.equal(botCallError("55000", "missing url_research", "secret"), "Bots are not built yet");
  assert.equal(botCallError("55000", "Missing url_research, key_qa", "switch"), "Missing url_research, key_qa");
});

test("provisioning alerts open the bots page with only the client id", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  assert.equal(botsAlertOpensPage("client_bots_connect"), true);
  assert.equal(botsAlertOpensPage("client_bots_ready"), true);
  assert.equal(botsAlertOpensPage("client_bots_failed"), true);
  const previous = process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE;
  process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE = "true";
  assert.equal(botsAlertHrefFor("admin", "client_bots_connect", id), `/admin/bots?client=${id}`);
  assert.equal(botsAlertHrefFor("admin", "client_bots_ready", id), `/admin/bots?client=${id}`);
  assert.equal(botsAlertHrefFor("admin", "client_bots_failed", id), `/admin/bots?client=${id}`);
  assert.equal(botsAlertHrefFor("operator", "client_bots_connect", id), null);
  process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE = "false";
  assert.equal(botsAlertHrefFor("admin", "client_bots_connect", id), null);
  if (previous === undefined) delete process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE;
  else process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE = previous;
  assert.equal(botsClientHref(id), `/admin/bots?client=${id}`);
  assert.equal(botsClientHref("not-an-id"), null);
  assert.equal(botsClientHref(`${id}?url=https://secret.example`), null);
  const alerts = parseProvisioningAlerts({
    alerts: [{ notification_id: "n1", kind: "client_bots_connect", title: "", client_id: id, client_name: "Qualintro", open: true }],
  });
  assert.equal(botsAlertTitle(alerts[0]), "Qualintro bots ready to connect");
});
