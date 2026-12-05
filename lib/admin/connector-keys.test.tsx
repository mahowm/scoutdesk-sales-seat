import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ConnectorKeysPanel } from "@/components/admin/connector-keys";
import {
  actionMessage,
  autoChangeSentence,
  blockerSentence,
  blockersBeyondTicks,
  cardIntro,
  connectorAutoStatusArgs,
  connectorKeysError,
  connectorSecretArgs,
  connectorSecretIssue,
  ConnectorKeysError,
  filterConnectorCards,
  freshnessWindow,
  healthDetails,
  healthTick,
  holdArgs,
  keyNameCount,
  mergeConnectorCards,
  migrationArgs,
  migrationMarkIssue,
  parseConnectorAutoStatus,
  parseConnectorSecrets,
  secretsTick,
  switchSentence,
  updatedLabel,
  verdictSentence,
} from "@/lib/admin/connector-keys";
import { markConnectorMigration, setConnectorAutoHold, submitConnectorSecret, type SecretField } from "@/lib/admin/connector-keys-api";

const SECRET = "adzuna-live-app-key-91";
const root = fileURLToPath(new URL("../..", import.meta.url));

type RpcError = { code?: string | null; message?: string | null; details?: string | null; hint?: string | null } | null;

function client(
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: RpcError }>,
): SupabaseClient {
  return {
    schema(name: string) {
      assert.equal(name, "sales");
      return { rpc };
    },
  } as unknown as SupabaseClient;
}

function silence() {
  const methods = ["log", "info", "debug", "warn", "error", "trace"] as const;
  const original = new Map<(typeof methods)[number], (...args: unknown[]) => void>();
  const calls: unknown[][] = [];
  for (const method of methods) {
    original.set(method, console[method]);
    console[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
    };
  }
  return {
    calls,
    restore() {
      for (const method of methods) {
        const prior = original.get(method);
        if (prior) console[method] = prior as (typeof console)[typeof method];
      }
    },
  };
}

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(root, dir))) {
    if (name === "node_modules" || name === ".next") continue;
    const relative = join(dir, name);
    const path = join(root, relative);
    if (statSync(path).isDirectory()) out.push(...filesUnder(relative));
    else if (/\.(ts|tsx|js|jsx)$/.test(name)) out.push(relative);
  }
  return out;
}

const adzunaSecrets = {
  can_set: true,
  connectors: [
    {
      connector_code: "adzuna_api",
      connector_name: "Adzuna",
      connection_status: "not_connected",
      all_required_set: false,
      secrets: [
        { secret_name: "opshand_adzuna_app_id", label: "App ID", required: true, set: false, updated_at: null, value: SECRET },
        {
          secret_name: "opshand_adzuna_app_key",
          label: "App key",
          required: true,
          set: true,
          updated_at: "2026-12-05T11:20:00+00:00",
          p_value: SECRET,
        },
      ],
    },
  ],
};

const adzunaStatus = {
  enabled: false,
  approval_ref_set: true,
  can_edit: true,
  connectors: [
    {
      connector_code: "adzuna_api",
      connector_name: "Adzuna",
      connection_status: "not_connected",
      effective_status: "not_connected",
      managed: false,
      hold: false,
      verdict: "promote",
      rule: "auto_connect_v1: keys and a healthy run",
      migration: { ok: false, ref: null, reviewed_at: null, reviewed_by: null },
      secrets: { ok: false, required: ["opshand_adzuna_app_id", "opshand_adzuna_app_key"], missing: ["opshand_adzuna_app_id"] },
      switch: { ok: false, setting: "jobs_adzuna_enabled" },
      health: {
        ok: false,
        state: "no_data",
        window_minutes: 120,
        last_run_at: "2026-07-01T11:20:00+00:00",
        last_success_at: null,
        last_error: null,
      },
      blockers: ["migration_not_reviewed", "secret_missing", "switch_off", "health_no_data"],
      last_auto_change: null,
    },
  ],
};

test("connector key payloads keep names and badges, and drop any value", () => {
  const parsed = parseConnectorSecrets(adzunaSecrets);
  assert.equal(parsed.can_set, true);
  assert.equal(parsed.connectors[0].connector_code, "adzuna_api");
  assert.equal(parsed.connectors[0].secrets[0].label, "App ID");
  assert.equal(parsed.connectors[0].secrets[0].set, false);
  assert.equal(parsed.connectors[0].secrets[1].set, true);
  assert.equal(parsed.connectors[0].secrets[1].updated_at, "2026-12-05T11:20:00+00:00");
  assert.equal(JSON.stringify(parsed).includes(SECRET), false);
  assert.equal("value" in parsed.connectors[0].secrets[0], false);
  assert.equal(updatedLabel(null), "Not updated yet");
  assert.equal(updatedLabel("2026-12-05T11:20:00+00:00"), "Updated 5 Dec 2026, 11:20");
  assert.equal(updatedLabel("2026-07-01T11:20:00+00:00"), "Updated 1 Jul 2026, 12:20");
});

test("automatic status uses plain sentences, three ticks and the switch state", () => {
  const parsed = parseConnectorAutoStatus(adzunaStatus);
  assert.equal(parsed.enabled, false);
  assert.equal(parsed.can_edit, true);
  const row = parsed.connectors[0];
  assert.equal(verdictSentence(row.verdict), "Ready to connect.");
  assert.equal(blockerSentence("migration_not_reviewed"), "The migration has not been reviewed.");
  assert.equal(blockerSentence("secret_missing"), "A required key is missing.");
  assert.equal(blockerSentence("switch_off"), "The worker switch is off.");
  assert.equal(blockerSentence("health_no_data"), "There is no recent run to judge.");
  assert.equal(blockerSentence("health_failed"), "The last run failed.");
  assert.equal(blockerSentence("health_degraded"), "Recent runs look degraded.");
  assert.equal(blockerSentence("health_no_interval"), "No expected interval is set, so freshness cannot be judged.");
  assert.equal(healthTick(row.health), "Health: No recent run.");
  assert.equal(switchSentence(row.switch), "Worker switch: off");
  assert.equal(switchSentence({ ok: true, setting: "jobs_adzuna_enabled" }), "Worker switch: on");
  assert.equal(switchSentence({ ok: true, setting: null }), "Worker switch: on");
  assert.equal(freshnessWindow(86400), "60 days");
  assert.equal(freshnessWindow(20160), "14 days");
  assert.equal(freshnessWindow(2880), "2 days");
  assert.equal(freshnessWindow(1440), "1 day");
  assert.equal(freshnessWindow(120), "2 hours");
  assert.equal(freshnessWindow(60), "1 hour");
  assert.equal(healthDetails({ ...row.health, last_error: "upstream 503 from the source" }).at(-1), "Last error (technical): upstream 503 from the source");
  assert.deepEqual(cardIntro({ verdict: "unmanaged", managed: false, hold: false }), ["Verdict: Not managed automatically."]);
  assert.deepEqual(cardIntro({ verdict: "promote", managed: false, hold: false }), ["Verdict: Ready to connect.", "Not managed automatically."]);
  const merged = mergeConnectorCards(parseConnectorSecrets(adzunaSecrets), parsed)[0];
  assert.deepEqual(
    blockersBeyondTicks({ blockers: row.blockers, migrationOk: false, secretsLabel: "A required key is missing.", health: row.health }),
    ["The worker switch is off."],
  );
  assert.equal(secretsTick({ ok: true, keyNames: 0 }).label, "No keys needed");
  assert.equal(secretsTick({ ok: true, keyNames: 0 }).tone, "neutral");
  assert.equal(secretsTick({ ok: true, keyNames: keyNameCount(merged) }).label, "Keys in place.");
  assert.equal(filterConnectorCards([merged, { ...merged, connector_code: "plain_feed", connector_name: "Plain feed", secrets: [], auto: merged.auto ? { ...merged.auto, connector_code: "plain_feed", secrets: { ok: true, required: [], missing: [] } } : null }], { query: "", onlyWithKeys: true }).map((card) => card.connector_code).join(), "adzuna_api");
  assert.equal(filterConnectorCards([merged], { query: "ADZ", onlyWithKeys: true })[0]?.connector_code, "adzuna_api");
  assert.equal(filterConnectorCards([merged], { query: "missing", onlyWithKeys: true }).length, 0);
  assert.equal(autoChangeSentence(null), "No automatic change yet.");
  assert.match(autoChangeSentence({ at: "2026-07-01T11:20:00+00:00", action: "connector_auto_connected", to: "connected", rule: null }), /12:20/);
  assert.equal(mergeConnectorCards(parseConnectorSecrets(adzunaSecrets), parsed)[0].secrets.length, 2);
  assert.deepEqual(connectorAutoStatusArgs(), { p_connector_code: null, p_only_managed: false });
});

test("a key is 4 to 2000 characters with no whitespace, and Adzuna sends each secret name", () => {
  assert.match(connectorSecretIssue("") || "", /blank/);
  assert.match(connectorSecretIssue("   ") || "", /blank/);
  assert.match(connectorSecretIssue("bad key") || "", /spaces or line breaks/);
  assert.match(connectorSecretIssue("bad\nkey") || "", /spaces or line breaks/);
  assert.match(connectorSecretIssue("abc") || "", /at least 4/);
  assert.equal(connectorSecretIssue("abcd"), null);
  assert.equal(connectorSecretIssue("k".repeat(2000)), null);
  assert.match(connectorSecretIssue("k".repeat(2001)) || "", /2,000/);
  assert.equal("p_secret_name" in connectorSecretArgs({ connectorCode: "one", value: "abcd", secretName: "only_key", secretCount: 1 }), false);
  assert.equal(
    connectorSecretArgs({ connectorCode: "adzuna_api", value: "abcd", secretName: "opshand_adzuna_app_id", secretCount: 2 }).p_secret_name,
    "opshand_adzuna_app_id",
  );
  assert.match(migrationMarkIssue("abc") || "", /at least 4/);
  assert.equal(migrationMarkIssue("0127 applied on staging"), null);
  assert.deepEqual(migrationArgs("adzuna_api", "  0127 applied on staging  "), { p_connector_code: "adzuna_api", p_ref: "0127 applied on staging" });
  assert.deepEqual(migrationArgs("adzuna_api", "   "), { p_connector_code: "adzuna_api", p_ref: "" });
  assert.deepEqual(holdArgs("adzuna_api", true), { p_connector_code: "adzuna_api", p_hold: true });
});

test("database errors use the staff sentences and never repeat the key", () => {
  assert.equal(connectorKeysError("42501", `denied ${SECRET}`, SECRET), "You don't have permission to do this");
  assert.equal(connectorKeysError("P0002", SECRET, SECRET), "Connector not found");
  assert.equal(connectorKeysError("22023", "Use 4 to 2000 characters with no spaces.", SECRET), "Use 4 to 2000 characters with no spaces.");
  assert.equal(connectorKeysError("22023", SECRET, SECRET), "That key was not accepted.");
  assert.equal(connectorKeysError("22023", encodeURIComponent(SECRET), SECRET), "That key was not accepted.");
  assert.equal(connectorKeysError("55000", SECRET, SECRET), "This connector is not in the right state.");
  assert.equal(connectorKeysError("PGRST202", "Could not find the function", SECRET), "This is not on this database yet.");
  assert.equal(actionMessage(new Error(SECRET)), "That was not saved.");
  assert.equal(actionMessage(new ConnectorKeysError("Connector not found", "P0002")), "Connector not found");
  for (const message of [
    connectorKeysError("42501", SECRET, SECRET),
    connectorKeysError("P0002", SECRET, SECRET),
    connectorKeysError("22023", `rejected ${SECRET}`, SECRET),
    connectorKeysError("55000", SECRET, SECRET),
    actionMessage(new Error(SECRET)),
  ]) {
    assert.equal(message.includes(SECRET), false);
  }
});

test("the key is cleared before the call, never logged, and never sent to a server route", async () => {
  const logs = silence();
  const fetches: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? init.body : "";
    fetches.push(`${String(input)}\n${body}`);
    throw new Error("fetch must not run");
  }) as typeof fetch;
  const calls: { name: string; args: Record<string, unknown>; field: string }[] = [];
  const field: SecretField = { value: SECRET };
  const supabase = client(async (name, args) => {
    calls.push({ name, args, field: field.value });
    return {
      data: { connector_code: "adzuna_api", secret_name: "opshand_adzuna_app_key", set: true, created: false },
      error: { code: "22023", message: `rejected ${SECRET}`, details: SECRET, hint: SECRET },
    };
  });
  try {
    const failed = await submitConnectorSecret(supabase, {
      field,
      connectorCode: "adzuna_api",
      secretName: "opshand_adzuna_app_key",
      secretCount: 2,
    });
    assert.equal(failed.ok, false);
    if (!failed.ok) assert.equal(failed.message, "That key was not accepted.");
    assert.equal(field.value, "");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, "admin_set_connector_secret");
    assert.equal(calls[0].field, "");
    assert.equal(calls[0].args.p_connector_code, "adzuna_api");
    assert.equal(calls[0].args.p_secret_name, "opshand_adzuna_app_key");
    assert.equal(calls[0].args.p_value, SECRET);
    assert.equal(JSON.stringify(failed).includes(SECRET), false);
    assert.equal(fetches.length, 0);
    assert.equal(JSON.stringify(logs.calls).includes(SECRET), false);

    const restored: SecretField = { value: SECRET };
    const putBack = client(async () => {
      restored.value = SECRET;
      throw new Error(SECRET);
    });
    const thrown = await submitConnectorSecret(putBack, {
      field: restored,
      connectorCode: "adzuna_api",
      secretName: "opshand_adzuna_app_key",
      secretCount: 2,
    });
    assert.equal(thrown.ok, false);
    if (!thrown.ok) assert.equal(thrown.message, "That was not saved.");
    assert.equal(restored.value, "");
    assert.equal(JSON.stringify(thrown).includes(SECRET), false);

    let refused = 0;
    const blank = client(async () => {
      refused += 1;
      return { data: null, error: null };
    });
    for (const value of ["", "   ", "bad key", "abc", "k".repeat(2001), "line\nbreak"]) {
      const box: SecretField = { value };
      const result = await submitConnectorSecret(blank, {
        field: box,
        connectorCode: "adzuna_api",
        secretName: "opshand_adzuna_app_id",
        secretCount: 2,
      });
      assert.equal(result.ok, false);
      assert.equal(box.value, "");
      if (!result.ok && value.trim()) assert.equal(result.message.includes(value), false);
    }
    assert.equal(refused, 0);

    const single: SecretField = { value: "only-key" };
    const singleArgs: { args: Record<string, unknown> | null } = { args: null };
    const one = client(async (_name, args) => {
      singleArgs.args = args;
      assert.equal(single.value, "");
      return { data: { set: true }, error: null };
    });
    const saved = await submitConnectorSecret(one, {
      field: single,
      connectorCode: "companies_house",
      secretName: "opshand_companies_house_key",
      secretCount: 1,
    });
    assert.deepEqual(saved, { ok: true });
    assert.equal(single.value, "");
    assert.equal(singleArgs.args?.p_value, "only-key");
    assert.equal(singleArgs.args ? "p_secret_name" in singleArgs.args : false, false);

    const api = readFileSync(join(root, "lib/admin/connector-keys-api.ts"), "utf8");
    const view = readFileSync(join(root, "components/admin/connector-keys.tsx"), "utf8");
    const secretBox = view.slice(view.indexOf("function SecretBox"), view.indexOf("function MigrationReview"));
    assert.match(api, /schema\("sales"\)/);
    assert.match(api, /admin_set_connector_secret/);
    assert.doesNotMatch(api, /console\./);
    assert.doesNotMatch(api, /\bfetch\s*\(/);
    assert.doesNotMatch(api, /["']use server["']/);
    assert.doesNotMatch(api, /localStorage|sessionStorage/);
    assert.doesNotMatch(api, /service_role|SERVICE_ROLE|createServerClient|next\/headers/);
    assert.doesNotMatch(api, /schema\("core"\)/);
    assert.equal(secretBox.includes(".value"), false);
    assert.match(secretBox, /submitConnectorSecret\(/);
    assert.match(secretBox, /type="password"/);
    assert.match(secretBox, /autoComplete="new-password"/);
    assert.match(secretBox, /autoComplete="off"/);
    assert.match(secretBox, /method="dialog"/);
    assert.doesNotMatch(secretBox, /\sname=/);
    assert.doesNotMatch(secretBox, /console\.|localStorage|sessionStorage|\bfetch\s*\(|["']use server["']/);
    const mentioned = filesUnder("app")
      .concat(filesUnder("components"))
      .concat(filesUnder("lib"))
      .filter((file) => readFileSync(join(root, file), "utf8").includes("admin_set_connector_secret"));
    assert.deepEqual(mentioned.sort(), ["lib/admin/connector-keys-api.ts", "lib/admin/connector-keys.test.tsx"].sort());
    const home = readFileSync(join(root, "components/admin/connector-home.tsx"), "utf8");
    assert.match(home, /admin_set_connector_status/);
    assert.match(home, /<ConnectorKeys/);
    assert.equal(logs.calls.length, 0);
  } finally {
    logs.restore();
    globalThis.fetch = originalFetch;
  }
});

test("migration and hold use the browser sales calls and do not carry a key", async () => {
  const seen: { name: string; args: Record<string, unknown> }[] = [];
  const supabase = client(async (name, args) => {
    seen.push({ name, args });
    return { data: { ok: true }, error: null };
  });
  await markConnectorMigration(supabase, { connectorCode: "adzuna_api", ref: "0127 applied on staging" });
  await markConnectorMigration(supabase, { connectorCode: "adzuna_api", ref: "ignored", clear: true });
  await setConnectorAutoHold(supabase, { connectorCode: "adzuna_api", hold: true });
  assert.deepEqual(seen, [
    { name: "admin_mark_connector_migration", args: { p_connector_code: "adzuna_api", p_ref: "0127 applied on staging" } },
    { name: "admin_mark_connector_migration", args: { p_connector_code: "adzuna_api", p_ref: "" } },
    { name: "admin_set_connector_auto_hold", args: { p_connector_code: "adzuna_api", p_hold: true } },
  ]);
  await assert.rejects(
    () => markConnectorMigration(supabase, { connectorCode: "adzuna_api", ref: "no" }),
    (err: unknown) => err instanceof ConnectorKeysError && /at least 4/.test(err.message),
  );
});

test("the keys panel fits a narrow screen, shows badges in UK time, and has no worker switch control", () => {
  const secrets = parseConnectorSecrets(adzunaSecrets);
  const status = parseConnectorAutoStatus(adzunaStatus);
  const html = renderToStaticMarkup(
    <ConnectorKeysPanel
      supabase={{} as SupabaseClient}
      loading={false}
      secrets={secrets}
      status={status}
      secretsNote={null}
      statusNote={null}
      onChanged={async () => undefined}
    />,
  );
  assert.match(html, /overflow-x-clip/);
  assert.match(html, /min-w-0/);
  assert.match(html, /max-w-full/);
  assert.match(html, /App ID/);
  assert.match(html, /App key/);
  assert.match(html, />Set</);
  assert.match(html, />Not set</);
  assert.match(html, /Updated 5 Dec 2026, 11:20/);
  assert.match(html, /Last run 1 Jul 2026, 12:20/);
  assert.match(html, /Migration not reviewed/);
  assert.equal(html.includes("The migration has not been reviewed"), false);
  assert.equal(html.split("A required key is missing.").length - 1, 1);
  assert.match(html, /Worker switch: off/);
  assert.match(html, /title="jobs_adzuna_enabled"/);
  assert.match(html, /Freshness window: 2 hours/);
  assert.match(html, /Only connectors with keys/);
  assert.match(html, /type="checkbox"[^>]*checked|checked[^>]*type="checkbox"/);
  assert.match(html, /type="search"/);
  assert.equal(html.includes("Plain feed"), false);
  const plain = parseConnectorAutoStatus({
    ...adzunaStatus,
    connectors: [
      ...adzunaStatus.connectors,
      {
        ...adzunaStatus.connectors[0],
        connector_code: "plain_feed",
        connector_name: "Plain feed",
        secrets: { ok: true, required: [], missing: [] },
        blockers: [],
        switch: { ok: true, setting: null },
      },
    ],
  });
  const shown = renderToStaticMarkup(
    <ConnectorKeysPanel
      supabase={{} as SupabaseClient}
      loading={false}
      secrets={secrets}
      status={plain}
      secretsNote={null}
      statusNote={null}
      onChanged={async () => undefined}
      initialOnlyWithKeys={false}
    />,
  );
  assert.match(shown, /Plain feed/);
  assert.match(shown, /No keys needed/);
  assert.equal(shown.includes("Keys in place."), false);
  assert.match(shown, /text-muted[^>]*>No keys needed/);
  assert.match(html, /Ready to connect/);
  assert.match(html, /Nothing moves on its own yet/);
  assert.match(html, /Mark migration done/);
  assert.match(html, /Hold automatic changes/);
  assert.match(html, /manual override/);
  assert.equal(html.includes(SECRET), false);
  assert.equal(html.includes("migration_not_reviewed"), false);
  const passwords = html.match(/<input[^>]*type="password"[^>]*>/g) ?? [];
  assert.equal(passwords.length, 2);
  for (const input of passwords) {
    assert.match(input, /autoComplete="new-password"/);
    assert.match(input, /min-h-11/);
    assert.doesNotMatch(input, /\sname=/);
    assert.doesNotMatch(input, /\sdisabled/);
  }
  const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]);
  assert.equal(buttons.some((label) => /switch/i.test(label)), false);
  assert.equal(buttons.some((label) => label.includes("jobs_adzuna_enabled")), false);
  assert.ok(buttons.every((label) => label.trim().length > 0));

  const locked = renderToStaticMarkup(
    <ConnectorKeysPanel
      supabase={{} as SupabaseClient}
      loading={false}
      secrets={{ ...secrets, can_set: false }}
      status={{ ...status, can_edit: false }}
      secretsNote={null}
      statusNote={null}
      onChanged={async () => undefined}
    />,
  );
  const lockedPasswords = locked.match(/<input[^>]*type="password"[^>]*>/g) ?? [];
  assert.equal(lockedPasswords.length, 2);
  for (const input of lockedPasswords) assert.match(input, /disabled/);
  assert.match(locked, /Only an admin can save a key/);
  assert.match(locked, /Only an admin can mark a migration or hold a connector/);
  const mark = locked.match(/<button[^>]*>Mark migration done<\/button>/);
  const hold = locked.match(/<button[^>]*>Hold automatic changes<\/button>/);
  assert.ok(mark);
  assert.ok(hold);
  assert.match(mark[0], /disabled/);
  assert.match(hold[0], /disabled/);
  assert.equal(locked.includes(SECRET), false);
});
