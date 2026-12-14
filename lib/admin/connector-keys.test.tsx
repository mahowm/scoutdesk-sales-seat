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
  alsoUsedBy,
  applyKeySourceSave,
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
  filterForConnector,
  keyStatusOf,
  freshnessWindow,
  healthDetails,
  healthTick,
  holdArgs,
  keyNameCount,
  keySourceArgs,
  keySourceError,
  keySourceHost,
  keySourceIssue,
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
import { markConnectorMigration, saveConnectorKeySource, setConnectorAutoHold, submitConnectorSecret, type SecretField } from "@/lib/admin/connector-keys-api";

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
    const secretBox = view.slice(view.indexOf("function SecretBox"), view.indexOf("function KeySource"));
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
      onKeySourceSaved={() => undefined}
      focusConnector="adzuna_api"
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
  assert.match(html, /Not set/);
  assert.match(html, /aria-pressed="true"[^>]*>Not set|Not set<\/button>/);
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
      onKeySourceSaved={() => undefined}
      focusConnector="plain_feed"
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
      onKeySourceSaved={() => undefined}
      focusConnector="adzuna_api"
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
  assert.equal(locked.includes("Add where to get this key"), false);
});

const HMLR_STEPS = [
  "Sign in to the Use land and property data service.",
  "Open API access for the companies that own property file.",
  "Copy the API key.",
];
const HMLR_SHOWN = [...HMLR_STEPS.slice(0, 2), "Copy the API key. <script>alert(1)</script>"];

test("a key source is plain text, per key, and saved only when the reader can set keys", async () => {
  const parsed = parseConnectorSecrets({
    can_set: true,
    connectors: [
      {
        connector_code: "hm_land_registry_uk_companies_that_own_property",
        connector_name: "HM Land Registry",
        connection_status: "connected",
        all_required_set: true,
        key_source_missing: false,
        key_source: {
          url: "https://use-land-property-data.service.gov.uk/",
          steps: HMLR_SHOWN.join("\n"),
          steps_list: HMLR_SHOWN,
          value: "must-not-appear",
        },
        secrets: [
          {
            secret_name: "opshand_hmlr_ccod_key",
            label: "CCOD key",
            required: true,
            set: true,
            settable: true,
            updated_at: null,
            key_source_url: "https://use-land-property-data.service.gov.uk/",
            key_source_steps: HMLR_SHOWN.join("\n"),
            key_source_steps_list: HMLR_SHOWN,
            value: "must-not-appear",
            shared_with: [{ connector_name: "Adzuna" }, { connector_name: "Companies House" }],
          },
          {
            secret_name: "opshand_internal_key",
            label: "Internal key",
            required: false,
            set: true,
            settable: false,
            key_source_url: "https://secret.example/do-not-show",
            key_source_steps_list: ["Do not show this."],
            value: "must-not-appear",
          },
        ],
      },
      {
        connector_code: "adzuna_api",
        connector_name: "Adzuna",
        connection_status: "not_connected",
        all_required_set: false,
        key_source_missing: true,
        secrets: [
          {
            secret_name: "opshand_adzuna_app_id",
            label: "App ID",
            required: true,
            set: false,
            settable: true,
            key_source_url: "https://developer.adzuna.com/signup",
            key_source_steps_list: ["Create an App ID."],
          },
          {
            secret_name: "opshand_adzuna_app_key",
            label: "App key",
            required: true,
            set: false,
            settable: true,
            key_source_url: null,
            key_source_steps_list: [],
          },
        ],
      },
    ],
  });
  assert.equal(JSON.stringify(parsed).includes("must-not-appear"), false);
  assert.equal(parsed.connectors[0].key_source?.url, "https://use-land-property-data.service.gov.uk/");
  assert.equal(parsed.connectors[0].secrets[0].key_source_steps_list.length, 3);
  assert.equal(parsed.connectors[0].secrets[1].settable, false);
  assert.equal(alsoUsedBy(parsed.connectors[0].secrets[0].shared_with), "Also used by Adzuna and Companies House.");
  assert.equal(keySourceHost("https://use-land-property-data.service.gov.uk/"), "use-land-property-data.service.gov.uk");
  assert.equal(keySourceIssue("", ""), null);
  assert.match(keySourceIssue("http://example.com", "One step.") || "", /https/);
  assert.match(keySourceIssue("https://example.com/a b", "One step.") || "", /spaces/);
  assert.match(keySourceIssue(`https://example.com/${"a".repeat(500)}`, "One step.") || "", /500/);
  assert.match(keySourceIssue("https://example.com/key", "One\nTwo\nThree\nFour") || "", /1 to 3/);
  assert.match(keySourceIssue("https://example.com/key", "x".repeat(401)) || "", /400/);
  assert.match(keySourceIssue("https://example.com/key", "Hello <b>there</b>") || "", /plain text/);
  assert.equal(keySourceIssue("https://use-land-property-data.service.gov.uk/", HMLR_STEPS.join("\n")), null);
  assert.equal("p_secret_name" in keySourceArgs({
    connectorCode: "hm_land_registry_uk_companies_that_own_property",
    secretName: "opshand_hmlr_ccod_key",
    secretCount: 1,
    url: "https://use-land-property-data.service.gov.uk/",
    steps: HMLR_STEPS.join("\n"),
  }), false);
  assert.equal(keySourceArgs({
    connectorCode: "adzuna_api",
    secretName: "opshand_adzuna_app_id",
    secretCount: 2,
    url: " https://developer.adzuna.com/signup ",
    steps: " Create an App ID. \n",
  }).p_secret_name, "opshand_adzuna_app_id");
  assert.deepEqual(keySourceArgs({
    connectorCode: "adzuna_api",
    secretName: "opshand_adzuna_app_key",
    secretCount: 2,
    url: "https://developer.adzuna.com/signup",
    steps: "Create an App ID.",
    clear: true,
  }), {
    p_connector_code: "adzuna_api",
    p_secret_name: "opshand_adzuna_app_key",
    p_url: "",
    p_steps: "",
  });
  const leaked = "super-secret-key-value";
  assert.equal(keySourceError("42501", "not staff admin at aal2"), "You don't have permission to do this");
  assert.match(keySourceError("42501", "this key is internal and cannot be edited"), /internal/);
  assert.equal(keySourceError("P0002", "missing"), "Connector not found");
  assert.match(keySourceError("55000", "connector is retired"), /retired/);
  assert.match(keySourceError("55000", "no registered key name"), /no registered key name/);
  assert.match(keySourceError("22023", "several keys, so give secret_name"), /which key/);
  assert.match(keySourceError("22023", "secret_name is not registered"), /not registered/);
  assert.match(keySourceError("22023", "bad url"), /https/);
  assert.match(keySourceError("22023", "steps too long"), /400/);
  assert.match(keySourceError("22023", "steps must be plain text"), /plain text/);
  assert.match(keySourceError("22023", "steps must be 1 to 3"), /1 to 3/);
  for (const message of [
    keySourceError("42501", `internal ${leaked}`),
    keySourceError("22023", leaked),
    keySourceError("55000", leaked),
  ]) {
    assert.equal(message.includes(leaked), false);
  }

  let calls = 0;
  const refused = client(async () => {
    calls += 1;
    return { data: null, error: null };
  });
  await assert.rejects(
    () => saveConnectorKeySource(refused, {
      canSet: false,
      connectorCode: "hm_land_registry_uk_companies_that_own_property",
      secretName: "opshand_hmlr_ccod_key",
      secretCount: 1,
      url: "https://use-land-property-data.service.gov.uk/",
      steps: HMLR_STEPS.join("\n"),
    }),
    /permission/,
  );
  assert.equal(calls, 0);

  const savedSecrets = [
    {
      secret_name: "opshand_hmlr_ccod_key",
      label: "CCOD key",
      required: true,
      set: true,
      settable: true,
      key_source_url: "https://use-land-property-data.service.gov.uk/",
      key_source_steps_list: HMLR_STEPS.slice(0, 3),
      value: leaked,
    },
  ];
  const writer = client(async (name, args) => {
    assert.equal(name, "admin_set_connector_key_source");
    assert.equal(args.p_url, "https://use-land-property-data.service.gov.uk/");
    assert.equal("p_secret_name" in args, false);
    return {
      data: {
        ok: true,
        connector_code: "hm_land_registry_uk_companies_that_own_property",
        secret_name: "opshand_hmlr_ccod_key",
        key_source_url: "https://use-land-property-data.service.gov.uk/",
        key_source_steps: HMLR_STEPS.join("\n"),
        key_source_steps_list: HMLR_STEPS,
        cleared: false,
        shared_with: ["Adzuna", "Companies House"],
        secrets: savedSecrets,
      },
      error: null,
    };
  });
  const saved = await saveConnectorKeySource(writer, {
    canSet: true,
    connectorCode: "hm_land_registry_uk_companies_that_own_property",
    secretName: "opshand_hmlr_ccod_key",
    secretCount: 1,
    url: "https://use-land-property-data.service.gov.uk/",
    steps: HMLR_STEPS.join("\n"),
  });
  assert.equal(JSON.stringify(saved).includes(leaked), false);
  assert.equal(saved.shared_with.join(", "), "Adzuna, Companies House");
  const refreshed = applyKeySourceSave(parsed, saved);
  assert.equal(refreshed.connectors[0].secrets[0].key_source_url, "https://use-land-property-data.service.gov.uk/");
  assert.equal(refreshed.connectors[0].secrets.length, 1);
  assert.equal(alsoUsedBy(refreshed.connectors[0].secrets[0].shared_with), "Also used by Adzuna and Companies House.");

  const html = renderToStaticMarkup(
    <ConnectorKeysPanel
      supabase={{} as SupabaseClient}
      loading={false}
      secrets={parsed}
      status={null}
      secretsNote={null}
      statusNote={null}
      onChanged={async () => undefined}
      onKeySourceSaved={() => undefined}
      initialKeyStatus="all"
      initialOpen={["hm_land_registry_uk_companies_that_own_property", "adzuna_api"]}
    />,
  );
  assert.match(html, /Where to get this key:/);
  assert.match(html, /href="https:\/\/use-land-property-data\.service\.gov\.uk\/"/);
  assert.match(html, /use-land-property-data\.service\.gov\.uk/);
  assert.match(html, /target="_blank"/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.match(html, /Sign in to the Use land and property data service\./);
  assert.match(html, /Open API access for the companies that own property file\./);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.equal(html.includes("<script>"), false);
  assert.match(html, /Also used by Adzuna and Companies House/);
  assert.match(html, /developer\.adzuna\.com/);
  assert.match(html, /No source added yet/);
  assert.match(html, /Add where to get this key/);
  assert.equal(html.includes("secret.example"), false);
  assert.equal(html.includes("Do not show this."), false);
  assert.equal(html.includes("must-not-appear"), false);
  assert.equal((html.match(/type="password"/g) ?? []).length, 3);
  const view = readFileSync(join(root, "components/admin/connector-keys.tsx"), "utf8");
  assert.equal(view.includes("dangerouslySetInnerHTML"), false);
  assert.equal(lockedSourceHasNoServerRoute(), true);
});

test("key rows start collapsed, and a deep link opens the filter that contains that key", () => {
  const unset = { secrets: [{ set: false }, { set: true }] };
  const ready = { secrets: [{ set: true }] };
  const none = { secrets: [] };
  assert.equal(keyStatusOf(unset), "not_set");
  assert.equal(keyStatusOf(ready), "set");
  assert.equal(keyStatusOf(none), "none");
  assert.equal(filterForConnector(unset), "not_set");
  assert.equal(filterForConnector(ready), "set");
  assert.equal(filterForConnector(none), "all");
  const secrets = parseConnectorSecrets(adzunaSecrets);
  const collapsed = renderToStaticMarkup(
    <ConnectorKeysPanel
      supabase={{} as SupabaseClient}
      loading={false}
      secrets={secrets}
      status={null}
      secretsNote={null}
      statusNote={null}
      onChanged={async () => undefined}
      onKeySourceSaved={() => undefined}
    />,
  );
  assert.match(collapsed, /aria-pressed="true">Not set/);
  assert.match(collapsed, />Set</);
  assert.match(collapsed, />All</);
  assert.match(collapsed, /aria-expanded="false"/);
  assert.equal(collapsed.includes('type="password"'), false);
  assert.match(collapsed, /Adzuna/);
  const home = readFileSync(join(root, "components/admin/connector-home.tsx"), "utf8");
  assert.match(home, /Build requests/);
  assert.equal(home.includes(">Requests<"), false);
});

function lockedSourceHasNoServerRoute(): boolean {
  const api = readFileSync(join(root, "lib/admin/connector-keys-api.ts"), "utf8");
  return api.includes("admin_set_connector_key_source")
    && api.includes('schema("sales")')
    && !api.includes("fetch(")
    && !/["']use server["']/.test(api);
}
