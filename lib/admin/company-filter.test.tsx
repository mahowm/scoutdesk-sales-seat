import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CompanyFilterEditor } from "@/components/admin/company-filter";
import {
  companyFilterError,
  companyFilterReadArgs,
  companyFilterReasonIssue,
  companyFilterSetArgs,
  describeFilter,
  loadCompanyFilter,
  parseCompanyFilter,
  saveCompanyFilter,
  statusModeOf,
  withEntityToggle,
  withStatusMode,
  EMPTY_FILTER,
} from "@/lib/admin/company-filter";

const VOCAB = {
  entity_types: ["ltd", "guarantee", "cic", "plc", "llp", "partnership", "scottish_partnership", "sole_trader", "charity", "registered_society", "public_body", "overseas", "unlimited", "unincorporated", "other_corporate", "unknown"],
  company_status: ["active", "dormant", "dissolved", "insolvent", "strike_off_proposed", "other", "unknown"],
  email_policy: ["show_all", "corporate_only"],
  notes: { entity_types: "include list" },
};

const READ = {
  sequence_id: "s1",
  ref: "SEQ-GETQ-0003",
  client_id: "c1",
  effective: {
    entity_types: ["ltd", "llp"],
    exclude_entity_types: [],
    company_status: [],
    exclude_company_status: ["insolvent"],
    email_policy: "show_all",
    source: "pipeline_rules",
  },
  pipeline_value: null,
  adjustment: null,
  vocabulary: VOCAB,
};

const ADJUSTED = {
  ...READ,
  effective: {
    entity_types: [],
    exclude_entity_types: ["sole_trader"],
    company_status: ["active"],
    exclude_company_status: [],
    email_policy: "corporate_only",
    source: "adjusted",
    set_at: "2026-12-14T13:30:00Z",
    set_by: "Opshand Admin",
    reason: "Active companies only for now",
  },
  pipeline_value: { entity_types: ["ltd"] },
  adjustment: {
    id: "f1",
    client_id: "c1",
    sequence_id: "s1",
    filter: { entity_types: [], exclude_entity_types: ["sole_trader"], company_status: ["active"], exclude_company_status: [], email_policy: "corporate_only" },
    set_at: "2026-12-14T13:30:00Z",
    set_by_kind: "staff",
    set_by_label: "Opshand Admin",
    reason: "Active companies only for now",
  },
};

function fake(data: unknown, error: { code?: string; message?: string } | null = null) {
  const calls: Array<{ schema: string; name: string; args: Record<string, unknown> }> = [];
  const client = {
    schema(schema: string) {
      return {
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push({ schema, name, args });
          return { data, error };
        },
      };
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

test("the read parses the effective filter, its source, the pipeline value and the vocabulary", () => {
  const state = parseCompanyFilter(READ);
  assert.ok(state);
  assert.equal(state.source, "pipeline_rules");
  assert.deepEqual(state.effective.entityTypes, ["ltd", "llp"]);
  assert.deepEqual(state.effective.excludeCompanyStatus, ["insolvent"]);
  assert.equal(state.effective.emailPolicy, "show_all");
  assert.equal(state.adjustment, null);
  assert.equal(state.entityOptions.length, 16);
  assert.equal(state.entityOptions[0].label, "Private limited company");
  assert.equal(state.statusOptions.find((option) => option.value === "strike_off_proposed")?.label, "Proposed for strike-off");
  const adjusted = parseCompanyFilter(ADJUSTED);
  assert.equal(adjusted?.source, "adjusted");
  assert.equal(adjusted?.setBy, "Opshand Admin");
  assert.equal(adjusted?.reason, "Active companies only for now");
  assert.deepEqual(adjusted?.pipelineValue?.entityTypes, ["ltd"]);
  assert.deepEqual(adjusted?.adjustment?.filter.excludeEntityTypes, ["sole_trader"]);
  assert.equal(parseCompanyFilter({ nothing: true }), null);
  assert.equal(parseCompanyFilter(null), null);
});

test("the vocabulary can send its own labels", () => {
  const state = parseCompanyFilter({ ...READ, vocabulary: { entity_types: [{ value: "ltd", label: "Limited company" }, "llp"], company_status: ["active"] } });
  assert.deepEqual(state?.entityOptions, [{ value: "ltd", label: "Limited company" }, { value: "llp", label: "Limited liability partnership" }]);
});

// The 0190 shape of vocabulary_labels, as core.company_filter_vocab_labels() returns it on staging.
const LABELS_0190 = {
  entity_types: [{ value: "ltd", label: "Private limited company" }, { value: "sole_trader", label: "Sole trader" }, { value: "unknown", label: "Not known" }],
  company_status: [{ value: "active", label: "Active" }, { value: "insolvent", label: "Insolvent (liquidation, administration or receivership)" }],
  email_policy: [
    { value: "show_all", label: "Show all emails (with a PECR warning where it applies)" },
    { value: "corporate_only", label: "Only show emails for corporate subscribers" },
  ],
  notes: { entity_types: "include list" },
};

test("0190: vocabulary_labels give the names, the codes-only vocabulary and plain names are the fallback", () => {
  const labelled = parseCompanyFilter({ ...READ, vocabulary_labels: LABELS_0190 })!;
  assert.equal(labelled.entityOptions.find((option) => option.value === "unknown")?.label, "Not known");
  assert.equal(labelled.statusOptions.find((option) => option.value === "insolvent")?.label, "Insolvent (liquidation, administration or receivership)");
  assert.equal(labelled.emailOptions.find((option) => option.value === "corporate_only")?.label, "Only show emails for corporate subscribers");
  assert.equal(labelled.entityOptions.length, 16, "codes the labels leave out are still offered");
  assert.equal(labelled.entityOptions.find((option) => option.value === "llp")?.label, "Limited liability partnership");
  assert.deepEqual(labelled.entityOptions.slice(0, 3).map((option) => option.value), ["ltd", "sole_trader", "unknown"]);
  assert.deepEqual(
    describeFilter({ ...EMPTY_FILTER, excludeCompanyStatus: ["insolvent"], emailPolicy: "corporate_only" }, labelled),
    ["Leaves out status: Insolvent (liquidation, administration or receivership)", "Emails: only show emails for corporate subscribers"],
  );

  const fallback = parseCompanyFilter(READ)!;
  assert.equal(fallback.entityOptions.find((option) => option.value === "unknown")?.label, "Company type not known");
  assert.equal(fallback.emailOptions.find((option) => option.value === "corporate_only")?.label, "Limited companies and other corporate subscribers only");
  const noLists = parseCompanyFilter({ ...READ, vocabulary: {}, vocabulary_labels: null })!;
  assert.deepEqual(noLists.emailOptions.map((option) => option.value), ["show_all", "corporate_only"]);
  const broken = parseCompanyFilter({ ...READ, vocabulary_labels: { entity_types: "nope" } })!;
  assert.equal(broken.entityOptions[0].label, "Private limited company");
});

test("0190: the panel uses the engine's names for company types and the email switch, with the plain words as fallback", () => {
  const html = renderToStaticMarkup(createElement(CompanyFilterEditor, { state: parseCompanyFilter({ ...READ, vocabulary_labels: LABELS_0190 })!, onSave: async () => undefined }));
  assert.match(html, /Only show emails for corporate subscribers/);
  assert.match(html, /Not known/);
  const plain = renderToStaticMarkup(createElement(CompanyFilterEditor, { state: parseCompanyFilter(READ)!, onSave: async () => undefined }));
  assert.match(plain, /Limited companies and other corporate subscribers only/);
  for (const code of ["corporate_only", "show_all", "sole_trader"]) assert.equal(html.includes(code), false, code);
});

test("a pipeline read sends its id, and a client-level read sends null and the client id", async () => {
  assert.deepEqual(companyFilterReadArgs({ sequenceId: "s1" }), { p_sequence_id: "s1" });
  assert.deepEqual(companyFilterReadArgs({ clientId: "c1" }), { p_sequence_id: null, p_client_id: "c1" });
  const { client, calls } = fake(READ);
  const state = await loadCompanyFilter(client, { sequenceId: "s1" });
  assert.equal(state.ref, "SEQ-GETQ-0003");
  assert.deepEqual(calls[0], { schema: "sales", name: "admin_company_filter", args: { p_sequence_id: "s1" } });
  await loadCompanyFilter(client, { clientId: "c1" });
  assert.deepEqual(calls[1].args, { p_sequence_id: null, p_client_id: "c1" });
  const broken = fake({ unexpected: 1 });
  await assert.rejects(() => loadCompanyFilter(broken.client, { sequenceId: "s1" }), /shape we do not recognise/);
});

test("a save sends the pipeline id, the five filter keys and a trimmed reason", async () => {
  const { client, calls } = fake({ ref: "SEQ-1" });
  const filter = { ...EMPTY_FILTER, excludeEntityTypes: ["sole_trader", "partnership"], companyStatus: ["active"], emailPolicy: "corporate_only" as const };
  await saveCompanyFilter(client, { scope: { sequenceId: "s1" }, filter, reason: "  Keep to active limited firms " });
  assert.equal(calls[0].schema, "sales");
  assert.equal(calls[0].name, "admin_set_company_filter");
  assert.deepEqual(calls[0].args, {
    p_sequence_id: "s1",
    p_filter: {
      entity_types: [],
      exclude_entity_types: ["sole_trader", "partnership"],
      company_status: ["active"],
      exclude_company_status: [],
      email_policy: "corporate_only",
    },
    p_reason: "Keep to active limited firms",
  });
});

test("a client-level save sends a null pipeline and the client id", async () => {
  const { client, calls } = fake({});
  await saveCompanyFilter(client, { scope: { clientId: "c9" }, filter: { ...EMPTY_FILTER, excludeCompanyStatus: ["dissolved"] }, reason: "Dawsongroup rule" });
  assert.equal(calls[0].args.p_sequence_id, null);
  assert.equal(calls[0].args.p_client_id, "c9");
  assert.deepEqual((calls[0].args.p_filter as Record<string, unknown>).exclude_company_status, ["dissolved"]);
});

test("a null filter clears the adjustment", async () => {
  assert.deepEqual(companyFilterSetArgs({ scope: { sequenceId: "s1" }, filter: null, reason: "Back to the pipeline" }), {
    p_sequence_id: "s1",
    p_filter: null,
    p_reason: "Back to the pipeline",
  });
  const { client, calls } = fake({});
  await saveCompanyFilter(client, { scope: { sequenceId: "s1" }, filter: null, reason: "Back to the pipeline" });
  assert.equal(calls[0].args.p_filter, null);
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0].args, "p_filter"), true);
});

test("a short reason is stopped before the engine", async () => {
  assert.equal(companyFilterReasonIssue("abcd"), "Give a reason of at least 5 characters.");
  assert.equal(companyFilterReasonIssue("  abcde "), null);
  const { client, calls } = fake({});
  await assert.rejects(() => saveCompanyFilter(client, { scope: { sequenceId: "s1" }, filter: null, reason: "no" }), /at least 5 characters/);
  assert.equal(calls.length, 0);
});

test("engine refusals read in plain words", async () => {
  assert.match(companyFilterError({ code: "55000", message: "pipeline SEQ-1 has no live version; set settings..." }), /no live version yet/);
  assert.match(companyFilterError({ code: "55000", message: "pipeline SEQ-1 is archived" }), /archived/);
  assert.match(companyFilterError({ code: "22023", message: "p_reason is required (at least 5 characters)" }), /at least 5 characters/);
  assert.match(companyFilterError({ code: "22023", message: "company_filter: unknown key" }), /could not be saved/);
  assert.match(companyFilterError({ code: "P0002", message: "pipeline not found" }), /could not be found/);
  const refused = fake(null, { code: "55000", message: "pipeline SEQ-1 has no live version" });
  await assert.rejects(() => saveCompanyFilter(refused.client, { scope: { sequenceId: "s1" }, filter: EMPTY_FILTER, reason: "Try it please" }), (error: Error) => {
    assert.equal(/SEQ-1|55000|settings\./.test(error.message), false);
    return /no live version/.test(error.message);
  });
});

test("the status choice maps to the engine lists and back", () => {
  assert.equal(statusModeOf(EMPTY_FILTER), "any");
  const active = withStatusMode(EMPTY_FILTER, "active_only");
  assert.deepEqual(active.companyStatus, ["active"]);
  assert.equal(statusModeOf(active), "active_only");
  const open = withStatusMode(active, "open_only");
  assert.deepEqual(open.companyStatus, []);
  assert.deepEqual(open.excludeCompanyStatus, ["dissolved", "insolvent", "strike_off_proposed"]);
  assert.equal(statusModeOf(open), "open_only");
  assert.equal(statusModeOf({ companyStatus: ["dormant"], excludeCompanyStatus: [] }), "custom");
  assert.equal(statusModeOf({ companyStatus: [], excludeCompanyStatus: ["insolvent"] }), "custom");
});

test("a company kind is never in both the include and the leave-out list", () => {
  const included = withEntityToggle(EMPTY_FILTER, "include", "ltd");
  assert.deepEqual(included.entityTypes, ["ltd"]);
  const moved = withEntityToggle(included, "exclude", "ltd");
  assert.deepEqual(moved.entityTypes, []);
  assert.deepEqual(moved.excludeEntityTypes, ["ltd"]);
  assert.deepEqual(withEntityToggle(moved, "exclude", "ltd").excludeEntityTypes, []);
});

test("the filter reads back in plain sentences", () => {
  const state = parseCompanyFilter(ADJUSTED)!;
  const lines = describeFilter(state.effective, state);
  assert.deepEqual(lines, [
    "Leaves out: Sole trader",
    "Only status: Active",
    "Emails: limited companies and other corporate subscribers only",
  ]);
  assert.deepEqual(describeFilter(EMPTY_FILTER), ["Every kind of company and every status", "Emails: every address is shown, with a note where needed"]);
});

test("the panel shows where the value comes from, asks for a reason and uses plain words", () => {
  const html = renderToStaticMarkup(createElement(CompanyFilterEditor, { state: parseCompanyFilter(ADJUSTED)!, onSave: async () => undefined }));
  assert.match(html, /Source: Set by our team on the live lead pipeline/);
  assert.match(html, /Set by Opshand Admin/);
  assert.match(html, /Reason: Active companies only for now/);
  assert.match(html, /Clear adjustment/);
  assert.match(html, /Only work with these company types/);
  assert.match(html, /Leave out these company types/);
  assert.match(html, /Active only/);
  assert.match(html, /role="switch"/);
  assert.match(html, /aria-label="Reason for Company filter"/);
  assert.equal(/sequence/i.test(html), false);
  for (const code of ["entity_types", "company_status", "email_policy", "corporate_only", "show_all"]) assert.equal(html.includes(code), false, code);
  const inherited = renderToStaticMarkup(createElement(CompanyFilterEditor, { state: parseCompanyFilter(READ)!, onSave: async () => undefined }));
  assert.match(inherited, /Source: From the lead pipeline(&#x27;|')s own rules/);
  assert.equal(inherited.includes("Clear adjustment"), false);
});

test("the Company filter panel is on the admin side only", async () => {
  const { readFileSync, readdirSync, statSync } = await import("node:fs");
  const path = await import("node:path");
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(tsx?|mjs)$/.test(name) && !/\.test\./.test(name) && /company-filter|CompanyFilter|admin_company_filter|admin_set_company_filter/.test(readFileSync(full, "utf8"))) hits.push(path.relative(root, full));
    }
  };
  for (const dir of ["app", "components", "lib"]) walk(path.join(root, dir));
  for (const file of hits) {
    // The panel and its reads are admin only. lib/scout/v2 holds Scout's own plain-data checks of the same vocabulary, no screen.
    assert.equal(/^(app\/admin|components\/admin|lib\/admin|lib\/scout\/v2)\//.test(file), true, file);
    if (file.startsWith("lib/scout/v2/")) assert.equal(/\.tsx$/.test(file), false, file);
  }
  assert.ok(hits.length >= 3);
});
