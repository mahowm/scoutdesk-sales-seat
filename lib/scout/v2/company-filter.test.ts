import assert from "node:assert/strict";
import test from "node:test";
import { exclusionLabel } from "@/lib/scout/v2/draft";
import { parseCompanyFilter } from "@/lib/admin/company-filter";
import { checkCompanyFilter, contextCompanyFilter, companyFilterClientLines, companyFilterSettingIssue, companyFilterStaffValue } from "@/lib/scout/v2/company-filter";
import { clientSurfaceLeak } from "@/lib/scout/v2/guard";
import { staffChoiceRows } from "@/lib/scout/v2/coverage";
import { validateEditOps } from "@/lib/scout/v2/edit-ops";
import { draftChoiceLines } from "@/lib/scout/v2/pipeline-settings";
import { buildV2SystemPrompt, effectivePipelineNote } from "@/lib/scout/v2/prompt";
import { alignHandoff } from "@/lib/scout/v2/submit";
import { pipelineSettingsSchema, settingsSchema } from "@/lib/scout/v2/tools";
import { companyFilterVocabulary, fallbackCompanyFilterVocabulary, vocabularyFromPayload } from "@/lib/scout/v2/vocabulary";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

function signal(key: string, role: string, label = key) {
  return { key, lane: "buying_moments", type: "signal", client_label: label, internal: { role } };
}

type Pipeline = Record<string, unknown>;
function pipelineOf(result: ReturnType<typeof alignHandoff>): Pipeline {
  return (result.sequence.settings as { pipeline_settings: Pipeline }).pipeline_settings;
}
function keysOf(result: ReturnType<typeof alignHandoff>): string[] {
  return (result.sequence.steps as Array<{ key?: string }>).map((step) => step.key || "");
}

// The shape sales.seq_vocabulary() sends for pipeline_settings.company_filter (migration 0189, read on staging).
const VOCABULARY_PAYLOAD = {
  step_types: ["signal", "watchlist", "qualify", "find_contacts", "email_draft"],
  pipeline_settings: {
    company_filter: {
      type: "object",
      default: {},
      values: {
        entity_types: ["ltd", "guarantee", "cic", "plc", "llp", "partnership", "scottish_partnership", "sole_trader", "charity", "registered_society", "public_body", "overseas", "unlimited", "unincorporated", "other_corporate", "unknown"],
        company_status: ["active", "dormant", "dissolved", "insolvent", "strike_off_proposed", "other", "unknown"],
        email_policy: ["show_all", "corporate_only"],
        notes: { email_policy: "show_all (default)" },
      },
    },
  },
};

test("r56 prompt is the one served, with the recorded md5", () => {
  const file = readFileSync(new URL("./system-prompt.md", import.meta.url));
  assert.equal(createHash("md5").update(file).digest("hex"), "2ef6033e139086f7d1d4023a05ddc5f6");
  const prompt = buildV2SystemPrompt({ context: { client: { name: "North" } } });
  assert.match(prompt, /WE FIND AND ENRICH; WE DO NOT FILTER BY DEFAULT/);
  assert.match(prompt, /\["Leave them out","Keep them in","You decide"\]/);
  assert.equal(prompt.includes("Outreach is to UK Ltd and LLP companies only"), false);
});

test("P1: no default refuse_insolvent and no automatic x_insolvency step", () => {
  const built = alignHandoff({ client_label: "Roofing", settings: { start_mode: "event_led" }, steps: [signal("s_award", "main", "New contract won")] });
  assert.equal(built.error, null);
  assert.equal("refuse_insolvent" in pipelineOf(built), false);
  assert.equal(keysOf(built).includes("x_insolvency"), false);
  const defaults = (built.sequence.internal_settings as { defaults_applied: string[] }).defaults_applied;
  assert.equal(defaults.includes("refuse_insolvent"), false);
  assert.equal(JSON.stringify(built.sequence).includes("entity_types"), false, "no company type is written on its own");
});

test("P1: an explicit true still writes the step; false is kept; a bad value is rejected", () => {
  const leaveOut = alignHandoff({ settings: { pipeline_settings: { refuse_insolvent: true } }, steps: [signal("s1", "main", "Hiring")] });
  assert.equal(leaveOut.error, null);
  assert.equal(pipelineOf(leaveOut).refuse_insolvent, true);
  assert.equal(keysOf(leaveOut).includes("x_insolvency"), true);
  const keepIn = alignHandoff({ settings: { pipeline_settings: { refuse_insolvent: false } }, steps: [signal("s1", "main", "Hiring")] });
  assert.equal(pipelineOf(keepIn).refuse_insolvent, false);
  assert.equal(keysOf(keepIn).includes("x_insolvency"), false);
  assert.match(alignHandoff({ settings: { pipeline_settings: { refuse_insolvent: "yes" } }, steps: [] }).error || "", /refuse_insolvent/);
  const clash = alignHandoff({ settings: { pipeline_settings: { refuse_insolvent: false } }, steps: [signal("s1", "main", "Hiring"), signal("x_insolvency", "suppressor", "Leave out companies in insolvency")] });
  assert.match(clash.error || "", /Remove x_insolvency or set refuse_insolvent to true/);
});

test("P1: a legacy x_insolvency step without the key reads as true", () => {
  const legacy = alignHandoff({
    settings: { start_mode: "event_led" },
    steps: [signal("s1", "main", "Hiring"), { key: "x_insolvency", lane: "buying_moments", type: "signal", client_label: "Leave out companies in insolvency", internal: { role: "suppressor" } }],
  });
  assert.equal(legacy.error, null);
  assert.equal(pipelineOf(legacy).refuse_insolvent, true);
  assert.equal(keysOf(legacy).filter((key) => key === "x_insolvency").length, 1);
  const defaults = (legacy.sequence.internal_settings as { defaults_applied: string[] }).defaults_applied;
  assert.equal(defaults.includes("refuse_insolvent"), false);
});

test("P2: company_filter is in the schema and passes through alignHandoff", () => {
  const props = pipelineSettingsSchema.properties as Record<string, { additionalProperties?: boolean }>;
  assert.ok(props.company_filter);
  assert.equal(props.company_filter.additionalProperties, false);
  assert.ok((settingsSchema().properties.pipeline_settings.properties as Record<string, unknown>).company_filter);
  const built = alignHandoff({
    settings: { pipeline_settings: { company_filter: { exclude_entity_types: [" Sole_Trader ", "sole_trader"], company_status: [], entity_types: [] } } },
    steps: [signal("s1", "main", "Hiring")],
  }, { vocabulary: vocabularyFromPayload(VOCABULARY_PAYLOAD)! });
  assert.equal(built.error, null);
  assert.deepEqual(pipelineOf(built).company_filter, { exclude_entity_types: ["sole_trader"] });
  const status = alignHandoff({ settings: { pipeline_settings: { company_filter: { company_status: ["active"] } } }, steps: [signal("s1", "main", "Hiring")] });
  assert.deepEqual(pipelineOf(status).company_filter, { company_status: ["active"] });
  const empty = alignHandoff({ settings: { pipeline_settings: { company_filter: { entity_types: [], exclude_company_status: [] } } }, steps: [signal("s1", "main", "Hiring")] });
  assert.equal("company_filter" in pipelineOf(empty), false, "an empty filter is dropped");
  const none = alignHandoff({ settings: { pipeline_settings: {} }, steps: [signal("s1", "main", "Hiring")] });
  assert.equal("company_filter" in pipelineOf(none), false);
  const kept = alignHandoff({ settings: { pipeline_settings: { company_filter: { company_status: ["active"] } } }, steps: [signal("s1", "main", "Hiring")] }, { explicitSettings: { company_filter: { exclude_entity_types: ["partnership"] } } });
  assert.deepEqual(pipelineOf(kept).company_filter, { exclude_entity_types: ["partnership"] }, "a stored filter is kept on a later draft");
});

test("P2: the vocabulary shape is read, with a portal copy as the fallback", () => {
  const parsed = vocabularyFromPayload(VOCABULARY_PAYLOAD);
  assert.deepEqual(parsed?.company_filter?.company_status, ["active", "dormant", "dissolved", "insolvent", "strike_off_proposed", "other", "unknown"]);
  assert.equal(parsed?.company_filter?.entity_types.length, 16);
  assert.deepEqual(parsed?.company_filter?.email_policy, ["show_all", "corporate_only"]);
  assert.deepEqual(companyFilterVocabulary(null), fallbackCompanyFilterVocabulary());
  assert.deepEqual(vocabularyFromPayload({ step_types: ["signal"] })?.company_filter, undefined);
  const wider = vocabularyFromPayload({ ...VOCABULARY_PAYLOAD, pipeline_settings: { company_filter: { values: { entity_types: ["ltd", "newkind"] } } } });
  assert.equal(checkCompanyFilter({ entity_types: ["newkind"] }, wider).error, null, "a value the engine adds is accepted");
});

test("P2: unknown keys and values, and an include and exclude overlap, are rejected", () => {
  const bad = (filter: unknown) => alignHandoff({ settings: { pipeline_settings: { company_filter: filter } }, steps: [signal("s1", "main", "Hiring")] }).error || "";
  assert.match(bad({ exclude_entity_types: ["sole trader"] }), /"sole trader".*not used/);
  assert.match(bad({ company_status: ["trading"] }), /"trading"/);
  assert.match(bad({ nonsense: ["ltd"] }), /does not use "nonsense"/);
  assert.match(bad({ entity_types: "ltd" }), /must be a list/);
  assert.match(bad("ltd"), /must be an object/);
  assert.match(bad({ entity_types: ["ltd", "llp"], exclude_entity_types: ["llp"] }), /"llp" in both entity_types and exclude_entity_types/);
  assert.match(bad({ company_status: ["active"], exclude_company_status: ["active", "dormant"] }), /"active" in both company_status and exclude_company_status/);
  assert.match(bad({ email_policy: "everyone" }), /email_policy must be one of/);
  assert.equal(bad({ email_policy: "corporate_only", exclude_entity_types: ["sole_trader"] }), "");
  assert.deepEqual(checkCompanyFilter({ email_policy: "show_all" }).filter, null);
});

function editOps(op: Record<string, unknown>) {
  return validateEditOps({ change_summary: "Filter change", ops: [op] });
}

test("P3: set_setting on company_filter is checked in an edit chat", () => {
  const path = ["settings", "pipeline_settings", "company_filter"];
  assert.deepEqual(editOps({ op: "set_setting", path, mode: "replace", value: { exclude_entity_types: ["sole_trader"] }, reason: "They do not email sole traders" }).issues, []);
  assert.deepEqual(editOps({ op: "set_setting", path, value: { company_status: ["active"] }, reason: "Active companies only" }).issues, []);
  assert.ok(editOps({ op: "set_setting", path, mode: "replace", value: { exclude_entity_types: ["sole trader"] }, reason: "Leave them out" }).issues.some((issue) => /not used/.test(issue)));
  assert.ok(editOps({ op: "set_setting", path, mode: "replace", value: { entity_types: ["ltd"], exclude_entity_types: ["ltd"] }, reason: "Leave them out" }).issues.some((issue) => /both entity_types and exclude_entity_types/.test(issue)));
  assert.ok(editOps({ op: "set_setting", path, mode: "replace", value: { unknown_key: [] }, reason: "Leave them out" }).issues.some((issue) => /does not use/.test(issue)));
  assert.ok(editOps({ op: "set_setting", path, mode: "append", value: { company_status: ["active"] }, reason: "Leave them out" }).issues.some((issue) => /whole/.test(issue)));
  assert.deepEqual(editOps({ op: "set_setting", path: [...path, "exclude_entity_types"], mode: "append", value: "partnership", reason: "Also partnerships" }).issues, []);
  assert.ok(editOps({ op: "set_setting", path: [...path, "exclude_entity_types"], mode: "append", value: "firm", reason: "Also firms" }).issues.some((issue) => /"firm"/.test(issue)));
  assert.deepEqual(editOps({ op: "unset_setting", path, reason: "They want every company again" }).issues, [], "taking the filter off is allowed");
  assert.deepEqual(editOps({ op: "unset_setting", path: ["settings", "qualification_rules", "entity_types"], reason: "Include partnerships too" }).issues, []);
  assert.equal(companyFilterSettingIssue(["settings", "pipeline_settings", "match_strictness"], "open", "replace"), null);
});

test("P4: the client draft panel gets plain company-filter lines and no codes", () => {
  const lines = (filter: unknown) => draftChoiceLines({ pipeline_settings: { company_filter: filter } });
  assert.deepEqual(lines({ exclude_entity_types: ["sole_trader"] }), ["We leave out sole traders"]);
  assert.deepEqual(lines({ exclude_entity_types: ["sole_trader", "partnership", "scottish_partnership"] }), ["We leave out sole traders and partnerships"]);
  assert.deepEqual(lines({ company_status: ["active"] }), ["We only look at active companies"]);
  assert.deepEqual(lines({ entity_types: ["ltd", "plc", "llp"] }), ["We only look at limited companies and LLPs"]);
  assert.deepEqual(lines({ exclude_company_status: ["dissolved", "strike_off_proposed"] }), ["We leave out dissolved and struck-off companies"]);
  assert.deepEqual(lines({}), []);
  assert.deepEqual(draftChoiceLines({ pipeline_settings: { match_strictness: "open" } }).filter((line) => /leave out|only look/i.test(line)), []);
  const all = lines({ entity_types: ["ltd"], exclude_entity_types: ["sole_trader"], company_status: ["active"], exclude_company_status: ["insolvent"] }).join(" | ");
  assert.equal(/_|entity|company_filter|consent|PECR|sequence/i.test(all), false, all);
  assert.equal(clientSurfaceLeak(all), false, "the client guard accepts the lines");
  assert.equal(clientSurfaceLeak("company_filter entity_types"), true);
  assert.deepEqual(companyFilterClientLines(undefined), []);
});

test("P5: the staff row reads the real filter, and the old dissolved row is gone", () => {
  const rows = (pipeline: Record<string, unknown>, steps?: unknown) => staffChoiceRows({ pipeline_settings: pipeline }, {}, steps);
  const none = rows({ match_strictness: "signals_only" });
  assert.equal(none.some((row) => row.label === "Dissolved and struck-off"), false);
  assert.equal(none.find((row) => row.label === "Company filter")?.value, "No company filter. Every company is found and tagged");
  assert.equal(none.find((row) => row.label === "Insolvency")?.value, "Not left out (warning shown)");
  const filtered = rows({ company_filter: { exclude_entity_types: ["sole_trader"], company_status: ["active"] } }).find((row) => row.label === "Company filter")?.value || "";
  assert.match(filtered, /Leaves out: Sole trader/);
  assert.match(filtered, /Only status: Active/);
  assert.equal(filtered.includes("Emails: every address"), false);
  assert.match(companyFilterStaffValue({ email_policy: "corporate_only" }), /Emails: limited companies and other corporate subscribers only/);
  assert.equal(rows({ refuse_insolvent: true }).find((row) => row.label === "Insolvency")?.value, "Leave them out");
  assert.equal(rows({ refuse_insolvent: false }).find((row) => row.label === "Insolvency")?.value, "Include companies in an insolvency process");
  assert.equal(rows({}, [{ key: "x_insolvency" }]).find((row) => row.label === "Insolvency")?.value, "Leave them out");
});

test("P5: the unused dissolved constant is gone", async () => {
  const settings = await import("@/lib/scout/v2/pipeline-settings");
  assert.equal("DISSOLVED_ALWAYS_LEFT_OUT" in settings, false);
  assert.equal("DEFAULT_REFUSE_INSOLVENT" in settings, false);
});

test("P6: the edit-chat note skips a defaulted insolvency limit and shows a stored company filter", () => {
  const defaulted = effectivePipelineNote({
    pipeline_settings: { explicit: {}, effective: { refuse_insolvent: true, refuse_insolvent_source: "default", match_strictness: "signals_only", daily_intake_limit: 50 } },
  });
  assert.equal(defaulted.includes("refuse_insolvent"), false);
  assert.match(defaulted, /match_strictness: signals_only/);
  const chosen = effectivePipelineNote({
    pipeline_settings: { explicit: { refuse_insolvent: true }, effective: { refuse_insolvent: true, refuse_insolvent_source: "pipeline", match_strictness: "open" } },
  });
  assert.match(chosen, /refuse_insolvent: true/);
  const withFilter = effectivePipelineNote({
    pipeline_settings: {
      explicit: { company_filter: { exclude_entity_types: ["sole_trader"], company_status: [] } },
      effective: { refuse_insolvent: true, refuse_insolvent_source: "default", match_strictness: "open" },
    },
  });
  assert.match(withFilter, /company_filter: \{"exclude_entity_types":\["sole_trader"\]\}/);
  const onlyFilter = effectivePipelineNote({ pipeline_settings: { explicit: { company_filter: { company_status: ["active"] } }, effective: { refuse_insolvent: true, refuse_insolvent_source: "default" } } });
  assert.match(onlyFilter, /company_filter: /);
  assert.equal(effectivePipelineNote({ pipeline_settings: { explicit: {}, effective: { refuse_insolvent: true, refuse_insolvent_source: "default" } } }), "");
});

test("a custom suppressor label is not doubled into 'Leaves out leave out'", () => {
  assert.equal(exclusionLabel("Leave out sole traders"), "Leaves out sole traders");
  assert.equal(exclusionLabel("Leaves out sole traders"), "Leaves out sole traders");
  assert.equal(exclusionLabel("leave out charities"), "Leaves out charities");
  assert.equal(exclusionLabel("Exclude partnerships"), "Leaves out partnerships");
  assert.equal(exclusionLabel("Sole traders"), "Leaves out sole traders");
  assert.equal(exclusionLabel("Leave out companies in insolvency"), "Leaves out companies in insolvency");
  assert.equal(/leaves out leave/i.test(exclusionLabel("Leave out firms with a hiring freeze")), false);
});

// 0190: sales.scout_get_context effective.company_filter, as core.lead_company_filter returns it on staging.
const EFFECTIVE_RULES = { source: "pipeline_rules", email_policy: "show_all", entity_types: ["ltd", "llp"], company_status: [], exclude_entity_types: [], exclude_company_status: [] };
const EFFECTIVE_NONE = { source: "default", email_policy: "show_all", entity_types: [], company_status: [], exclude_entity_types: [], exclude_company_status: [] };

test("0190: the company filter is read from effective with its source, and from explicit when effective has none", () => {
  assert.deepEqual(contextCompanyFilter({ explicit: {}, effective: { company_filter: EFFECTIVE_RULES } }), { filter: { entity_types: ["ltd", "llp"] }, source: "pipeline_rules", from: "effective" });
  assert.deepEqual(contextCompanyFilter({ explicit: { company_filter: { exclude_entity_types: ["sole_trader"] } }, effective: { company_filter: EFFECTIVE_NONE } }), { filter: null, source: "default", from: "effective" }, "effective wins when it is there");
  assert.deepEqual(contextCompanyFilter({ explicit: { company_filter: { exclude_entity_types: ["sole_trader"] } }, effective: { refuse_insolvent: false } }), { filter: { exclude_entity_types: ["sole_trader"] }, source: "pipeline", from: "explicit" }, "before 0190 explicit is the fallback");
  assert.deepEqual(contextCompanyFilter({ explicit: {} }), { filter: null, source: null, from: null });
  assert.deepEqual(contextCompanyFilter(null), { filter: null, source: null, from: null });
  const adjusted = contextCompanyFilter({ effective: { company_filter: { ...EFFECTIVE_NONE, source: "adjusted", company_status: ["active"], set_at: "2026-12-14T16:00:00Z", reason: "x" } } });
  assert.deepEqual(adjusted.filter, { company_status: ["active"] });
  assert.equal(adjusted.source, "adjusted");
});

test("0190: the edit-chat note uses the effective filter and says where it comes from, else the stored one", () => {
  const rules = effectivePipelineNote({ pipeline_settings: { explicit: {}, effective: { refuse_insolvent: false, refuse_insolvent_source: "default", match_strictness: "open", company_filter: EFFECTIVE_RULES } } });
  assert.match(rules, /company_filter: \{"entity_types":\["ltd","llp"\]\} \(from this lead pipeline's older rules/);
  assert.equal(rules.includes("refuse_insolvent"), false, "unset reads false with source default and is not printed");
  const stored = effectivePipelineNote({ pipeline_settings: { explicit: {}, effective: { match_strictness: "open", company_filter: { ...EFFECTIVE_NONE, source: "pipeline", exclude_entity_types: ["sole_trader"] } } } });
  assert.match(stored, /company_filter: \{"exclude_entity_types":\["sole_trader"\]\}\n/);
  const none = effectivePipelineNote({ pipeline_settings: { explicit: { company_filter: { exclude_entity_types: ["sole_trader"] } }, effective: { match_strictness: "open", company_filter: EFFECTIVE_NONE } } });
  assert.equal(none.includes("company_filter"), false);
  const legacy = effectivePipelineNote({ pipeline_settings: { explicit: { company_filter: { company_status: ["active"] } } } });
  assert.match(legacy, /company_filter: \{"company_status":\["active"\]\}/, "explicit only, no effective");
  assert.match(effectivePipelineNote({ pipeline_settings: { effective: { refuse_insolvent: false, refuse_insolvent_source: "pipeline" } } }), /refuse_insolvent: false/, "a stored false is still printed");
});

test("0190: the staff company-filter row uses the effective filter and source when given, else the version's own, with the engine's labels", () => {
  const labels = parseCompanyFilter({
    effective: { ...EFFECTIVE_NONE },
    vocabulary: { entity_types: ["ltd", "sole_trader"], company_status: ["active"] },
    vocabulary_labels: { entity_types: [{ value: "sole_trader", label: "Sole trader (not on the register)" }], email_policy: [{ value: "corporate_only", label: "Only show emails for corporate subscribers" }] },
  })!;
  const row = (pipeline: Record<string, unknown>, options?: Parameters<typeof staffChoiceRows>[3]) =>
    staffChoiceRows({ pipeline_settings: pipeline }, {}, [], options).find((item) => item.label === "Company filter")!;
  const effective = row({ company_filter: { exclude_entity_types: ["partnership"] } }, { effective: { ...EFFECTIVE_NONE, source: "adjusted", exclude_entity_types: ["sole_trader"] }, labels });
  assert.equal(effective.value, "Leaves out: Sole trader (not on the register)");
  assert.equal(effective.flag, "Set by our team on the live lead pipeline");
  const fallback = row({ company_filter: { exclude_entity_types: ["sole_trader"], email_policy: "corporate_only" } }, { labels });
  assert.equal(fallback.value, "Leaves out: Sole trader (not on the register). Emails: only show emails for corporate subscribers");
  assert.equal(fallback.flag, null);
  const plain = row({ company_filter: { exclude_entity_types: ["sole_trader"] } });
  assert.equal(plain.value, "Leaves out: Sole trader");
  assert.equal(row({}, { effective: EFFECTIVE_NONE }).value, "No company filter. Every company is found and tagged");
});

test("0190: refuse_insolvent unset still means nothing is left out, and a legacy x_insolvency step still reads as true", () => {
  const rows = (pipeline: Record<string, unknown>, steps?: unknown) => staffChoiceRows({ pipeline_settings: pipeline }, {}, steps).find((item) => item.label === "Insolvency")?.value;
  assert.equal(rows({}), "Not left out (warning shown)");
  assert.equal(rows({}, [{ key: "x_insolvency" }]), "Leave them out");
  const legacy = alignHandoff({ steps: [signal("s1", "main", "Hiring"), signal("x_insolvency", "suppressor", "Leave out companies in insolvency")] });
  assert.equal(pipelineOf(legacy).refuse_insolvent, true);
  assert.equal("refuse_insolvent" in pipelineOf(alignHandoff({ steps: [signal("s1", "main", "Hiring")] })), false);
});
