import assert from "node:assert/strict";
import test from "node:test";
import {
  actionConfirm,
  adminPhoneDisplay,
  canEditSettings,
  canLeadActions,
  canManageUsers,
  canPublish,
  canSignoff,
  friendlyAdminMessage,
  menuFor,
  normalizeCan,
  settingError,
  vaultPresence,
  type AdminCan,
} from "./access";

const reader: AdminCan = {
  read: true,
  signoff: false,
  lead_actions: false,
  manage_users: false,
  settings: false,
  publish: false,
};

const qa: AdminCan = { ...reader, signoff: true };
const operator: AdminCan = { ...qa, lead_actions: true };
const admin: AdminCan = {
  read: true,
  signoff: true,
  lead_actions: true,
  manage_users: true,
  settings: true,
  publish: true,
};

test("can{} gates sign-off, publish, lead actions, users and settings", () => {
  assert.equal(canSignoff(qa), true);
  assert.equal(canSignoff(reader), false);
  assert.equal(canPublish(operator), false);
  assert.equal(canPublish(admin), true);
  assert.equal(canLeadActions(qa), false);
  assert.equal(canLeadActions(operator), true);
  assert.equal(canManageUsers(operator), false);
  assert.equal(canManageUsers(admin), true);
  assert.equal(canEditSettings(qa), false);
  assert.equal(canEditSettings(admin), true);
});

test("the menu follows the contract and has no Act as item", () => {
  const labels = (can: AdminCan, role: string) => menuFor(can, role).map((item) => item.label);
  assert.deepEqual(labels(admin, "admin"), [
    "Overview",
    "Tasks",
    "Review queue",
    "Leads",
    "Company checks",
    "Pipeline",
    "Clients",
    "Users",
    "Spend",
    "Connections",
    "Lead pipelines",
    "Connector queue",
    "Settings",
    "Activity",
    "BDM tasks",
  ]);
  assert.equal(labels(admin, "admin").includes("Act as"), false);
  assert.equal(labels(operator, "operator").includes("Act as"), false);
  assert.equal(labels(admin, "admin").includes("Bots"), false);
  assert.equal(menuFor(admin, "admin", { bots: true }).some((item) => item.href === "/admin/bots"), true);
  assert.equal(menuFor(operator, "operator", { bots: true }).some((item) => item.href === "/admin/bots"), false);
  assert.equal(menuFor(reader, "qa", { bots: true }).some((item) => item.href === "/admin/bots"), false);
  assert.equal(labels(qa, "qa").includes("Company checks"), true);
  assert.deepEqual(labels({ ...reader, read: false }, "qa"), []);
  assert.equal(normalizeCan({ read: true, publish: true }).publish, true);
  assert.equal(normalizeCan(null).read, false);
});

test("publish and phone re-check require the contract confirm text", () => {
  assert.equal(actionConfirm("publish", "Qualintro"), "Publishing makes this lead visible to Qualintro users immediately.");
  assert.equal(actionConfirm("publish"), "Publishing makes this lead visible to the client's users immediately.");
  assert.equal(actionConfirm("publish", "  "), "Publishing makes this lead visible to the client's users immediately.");
  assert.match(actionConfirm("requeue_phones"), /spends FullEnrich credits/);
  assert.match(actionConfirm("revoke"), /Revoke this user's access/);
});

test("a withheld phone is never shown as a number", () => {
  const hidden = adminPhoneDisplay({
    value: "07700 900123",
    value_withheld: true,
    is_switchboard: true,
  });
  assert.equal(hidden.number, null);
  assert.match(hidden.label, /Office switchboard/);
  assert.match(hidden.label, /Withheld/);
  assert.doesNotMatch(hidden.label, /07700|900123/);
  const direct = adminPhoneDisplay({ value: "07700 900123", value_withheld: false, is_switchboard: false });
  assert.equal(direct.number, "07700 900123");
  assert.equal(direct.label, "Direct line");
});

test("settings are checked against min, max and allowed values", () => {
  assert.equal(settingError({ kind: "int", min_value: 0, max_value: 2000, allowed: null }, 2500), "The maximum is 2000.");
  assert.equal(settingError({ kind: "int", min_value: 0, max_value: 10, allowed: null }, 4), null);
  assert.equal(settingError({ kind: "enum", min_value: null, max_value: null, allowed: ["warn", "enforce"] }, "later"), "Choose one of: warn, enforce.");
  assert.equal(settingError({ kind: "bool", min_value: null, max_value: null, allowed: null }, true), null);
  assert.equal(settingError({ kind: "bool", min_value: null, max_value: null, allowed: null, editable: false }, true), "This setting is read-only.");
});

test("admin error codes become short messages and still keep the server text", () => {
  assert.equal(friendlyAdminMessage("42501", "Opshand staff only"), "This console is for ScoutDesk staff.");
  assert.match(friendlyAdminMessage("42501", "needs staff role admin"), /needs staff role admin/);
  assert.equal(friendlyAdminMessage("22023", "p_reason needs at least 3 characters"), "p_reason needs at least 3 characters");
  assert.match(friendlyAdminMessage("55000", "client is suspended (spam sign-up); use admin_reenable_signup"), /Re-enable sign-up/);
  assert.match(friendlyAdminMessage("23505", "duplicate"), /already linked/);
  assert.equal(vaultPresence({ name: "opshand_tpscheck_key", present: true, value: "secret-value" }).present, "Yes");
  assert.equal("value" in vaultPresence({ name: "k", present: false, value: "secret-value" }), false);
});
