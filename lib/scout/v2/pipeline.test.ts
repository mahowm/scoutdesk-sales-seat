import assert from "node:assert/strict";
import test from "node:test";
import { normaliseLinkedInPage } from "@/lib/compliance";
import { profileMirrorArgs } from "@/lib/scout/v2/profile-mirror";
import { clientProfileBlock, effectivePipelineNote, withClientProfile, buildV2SystemPrompt } from "@/lib/scout/v2/prompt";
import { V2_LOCKED_INTRO } from "@/lib/scout/v2/playbook";
import { visibleDraft } from "@/lib/scout/v2/draft";
import { clientSurfaceLeak } from "@/lib/scout/v2/guard";
import { normaliseListSpec, validateListSpec } from "@/lib/scout/v2/list-spec";
import {
  computeThinCoverage,
  loadVersionSourceCoverage,
  queueCoverageBadge,
  staffChoiceRows,
  staffCoverageBanner,
  withCoverageSnapshot,
  type CoverageStep,
} from "@/lib/scout/v2/coverage";
import { draftChoiceLines, profileQuestions } from "@/lib/scout/v2/pipeline-settings";
import { searchSignals } from "@/lib/scout/v2/signals";
import { finishAlignment } from "@/lib/scout/v2/align";
import { alignHandoff, V2_STEP_TYPES } from "@/lib/scout/v2/submit";
import { V2_TOOLS } from "@/lib/scout/v2/tools";
import {
  fallbackVocabulary,
  getSeqVocabulary,
  resetSeqVocabularyCacheForTests,
  setSeqVocabularyLoaderForTests,
  vocabularyFromPayload,
  V2_STEP_TYPES as VOCABULARY_TYPES,
} from "@/lib/scout/v2/vocabulary";
import { parseNotifications } from "@/lib/sequences/model";

const NOW = "2026-12-05T10:45:00.000Z";

function step(partial: Partial<CoverageStep> & Pick<CoverageStep, "key" | "clientLabel">): CoverageStep {
  return {
    lane: "buying_moments",
    type: "signal",
    role: "main",
    sources: [],
    ...partial,
  };
}

function signal(key: string, role: string, label = key) {
  return { key, lane: "buying_moments", type: "signal", client_label: label, internal: { role } };
}

test("alignHandoff fills defaults, rejects bad enums, and keeps staff strict", () => {
  const filled = alignHandoff({
    client_label: "Roofing",
    settings: { start_mode: "event_led" },
    steps: [signal("s_award", "main", "New contract won")],
  });
  assert.equal(filled.error, null);
  const pipeline = (filled.sequence.settings as { pipeline_settings: { refuse_insolvent?: boolean; match_strictness: string; daily_intake_limit: number } }).pipeline_settings;
  assert.equal("refuse_insolvent" in pipeline, false, "no default insolvency limit");
  assert.equal((filled.sequence.steps as Array<{ key?: string }>).some((item) => item.key === "x_insolvency"), false, "no automatic x_insolvency step");
  assert.equal(pipeline.match_strictness, "signals_only");
  assert.deepEqual((filled.sequence.internal_settings as { defaults_applied: string[] }).defaults_applied, ["match_strictness", "daily_intake_limit"]);
  assert.equal(pipeline.daily_intake_limit, 50);
  assert.equal(alignHandoff({ settings: { pipeline_settings: { match_strictness: "events_only", refuse_insolvent: true } }, steps: [signal("s1", "main", "Hiring")] }).error, null);
  assert.match(alignHandoff({ settings: { pipeline_settings: { match_strictness: "strict", refuse_insolvent: true } }, steps: [signal("s1", "main", "Hiring")] }).error || "", /strict is not available/);
  assert.match(alignHandoff({ settings: { pipeline_settings: { match_strictness: "loose", refuse_insolvent: true } }, steps: [] }).error || "", /match_strictness/);
  assert.match(alignHandoff({ settings: { pipeline_settings: { refuse_insolvent: "yes" } }, steps: [] }).error || "", /refuse_insolvent/);
  assert.match(alignHandoff({ settings: { start_mode: "soon" }, steps: [] }).error || "", /start_mode/);
  const kept = alignHandoff({
    settings: { pipeline_settings: { refuse_insolvent: true, match_strictness: "events_only" } },
    steps: [signal("s1", "main", "Hiring")],
  }, { explicitSettings: { match_strictness: "strict", tier_rules: [{ tier: "A" }] } });
  assert.equal(kept.error, null);
  const keptSettings = (kept.sequence.settings as { pipeline_settings: { match_strictness: string; tier_rules?: unknown } }).pipeline_settings;
  assert.equal(keptSettings.match_strictness, "strict");
  assert.equal("tier_rules" in keptSettings, false);
  assert.equal((kept.sequence.internal_settings as { staff_strict_preserved: boolean }).staff_strict_preserved, true);
  assert.equal(((kept.sequence.internal_settings as { defaults_applied?: string[] }).defaults_applied || []).includes("match_strictness"), false);
});

test("a later Scout draft keeps every explicit key, including a staff-set strict", () => {
  const later = alignHandoff({
    client_label: "Roofing",
    settings: {
      pipeline_settings: { refuse_insolvent: true, match_strictness: "open", daily_intake_limit: 12 },
    },
    steps: [signal("s1", "main", "Hiring")],
  }, {
    explicitSettings: { match_strictness: "strict", daily_intake_limit: 40, staff_note: "kept" },
  });
  assert.equal(later.error, null);
  const pipeline = (later.sequence.settings as { pipeline_settings: Record<string, unknown> }).pipeline_settings;
  assert.equal(pipeline.match_strictness, "strict");
  assert.equal(pipeline.daily_intake_limit, 40);
  assert.equal(pipeline.staff_note, "kept");
  assert.equal(pipeline.refuse_insolvent, true);
  assert.equal((later.sequence.internal_settings as { staff_strict_preserved?: boolean }).staff_strict_preserved, true);
  assert.equal(((later.sequence.internal_settings as { defaults_applied?: string[] }).defaults_applied || []).includes("match_strictness"), false);

  const omitted = alignHandoff({
    settings: { pipeline_settings: { refuse_insolvent: true } },
    steps: [signal("s1", "main", "Hiring")],
  }, { explicitSettings: { match_strictness: "strict" } });
  assert.equal(omitted.error, null);
  assert.equal((omitted.sequence.settings as { pipeline_settings: { match_strictness: string } }).pipeline_settings.match_strictness, "strict");
  assert.equal((omitted.sequence.internal_settings as { staff_strict_preserved?: boolean }).staff_strict_preserved, true);
});

test("unknown step type, lane and role are rejected with the allowed values", () => {
  const type = alignHandoff({ steps: [{ type: " enrich ", client_label: "Enrich" }] });
  assert.match(type.error || "", /Step type enrich is not used/);
  assert.match(type.error || "", new RegExp(V2_STEP_TYPES.join(", ").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(alignHandoff({ steps: [{ type: "signal", lane: "Sideways", client_label: "Hiring" }] }).error || "", /Step lane sideways is not used/);
  assert.match(alignHandoff({ steps: [{ type: "signal", lane: "buying_moments", client_label: "Hiring", internal: { role: "Boss" } }] }).error || "", /Step role boss is not used/);
  const draft = alignHandoff({
    client_label: "Roofs",
    audience_summary: "Contractors",
    steps: [{ type: "enrich", client_label: "Enrich them" }],
  }, { mode: "draft" });
  assert.equal(draft.error, null);
  assert.match(draft.issues.join(" "), /Step type enrich is not used/);
  assert.equal(visibleDraft(draft.sequence).draft?.name, "Roofs");
});

test("x_insolvency is added, with sources only when they are active, and the signal cap still holds", () => {
  const added = alignHandoff({
    settings: { pipeline_settings: { refuse_insolvent: true, match_strictness: "signals_only" } },
    steps: [1, 2, 3, 4].map((index) => signal(`s${index}`, "confirming", `Signal ${index}`)),
  });
  assert.equal(added.error, null);
  const steps = added.sequence.steps as Array<{ key: string; type: string; internal: { role: string; directory_codes?: string[] } }>;
  const suppressor = steps.find((item) => item.key === "x_insolvency");
  assert.ok(suppressor);
  assert.equal(suppressor?.internal.directory_codes, undefined);
  assert.equal(suppressor?.internal.role, "suppressor");
  const active = alignHandoff({
    settings: { pipeline_settings: { refuse_insolvent: true, match_strictness: "signals_only" } },
    steps: [signal("s1", "main", "Hiring")],
  }, { attachInsolvencySources: true });
  const live = (active.sequence.steps as Array<{ key: string; internal: { directory_codes?: string[] } }>).find((item) => item.key === "x_insolvency");
  assert.deepEqual(live?.internal.directory_codes, ["the_gazette", "companies_house_streaming_api"]);
  assert.equal(steps.filter((item) => item.type === "signal" && item.internal.role !== "suppressor").length, 4);
  const over = alignHandoff({
    settings: { pipeline_settings: { refuse_insolvent: true, match_strictness: "open" } },
    steps: [1, 2, 3, 4, 5].map((index) => signal(`s${index}`, "confirming", `Signal ${index}`)),
  });
  assert.match(over.error || "", /four signals plus one suppressor/);
  const two = alignHandoff({
    settings: { pipeline_settings: { refuse_insolvent: true, match_strictness: "signals_only" } },
    steps: [signal("s_bought", "suppressor", "Just bought"), signal("s_award", "main", "New contract won")],
  });
  assert.equal(two.error, null);
  assert.equal((two.sequence.steps as Array<{ key?: string; role?: string }>).filter((item) => item.role === "suppressor" || item.key === "x_insolvency").length >= 2, true);
  const removed = alignHandoff({
    settings: { pipeline_settings: { refuse_insolvent: false, match_strictness: "open" } },
    steps: [{ key: "x_insolvency", type: "signal", lane: "buying_moments", client_label: "Leave out companies in insolvency", internal: { role: "suppressor" } }],
  });
  assert.match(removed.error || "", /Remove x_insolvency or set refuse_insolvent to true/);
  const included = alignHandoff({
    settings: { pipeline_settings: { refuse_insolvent: false, match_strictness: "signals_only" } },
    steps: [signal("s_insolvency", "main", "Company in insolvency")],
  });
  assert.equal(included.error, null);
  assert.equal((included.sequence.steps as Array<{ key?: string }>).some((item) => item.key === "x_insolvency"), false);
});

test("list spec normalisation is soft, and tier keys are stripped", () => {
  const codes = Array.from({ length: 26 }, (_item, index) => String(1000 + index));
  const normalised = normaliseListSpec({
    sic_prefixes: ["43a", "43210", "1", "4321", "4321", ...codes],
    postcode_areas: ["ls", "Bd", "London"],
    entity_types: ["Limited", "LLP", "charity"],
    mystery: true,
    tier_rules: [{ tier: "A" }],
    default_tier: "nope",
    land_tiers: ["A"],
    exclude_tiers: ["Z"],
    exclusions: [{ name: " Acme " }, { name: "" }],
  });
  assert.deepEqual(normalised.spec.postcode_areas, ["LS", "BD"]);
  assert.deepEqual(normalised.spec.entity_types, ["ltd", "llp"]);
  assert.equal((normalised.spec.sic_prefixes as string[]).includes("43a"), false);
  assert.equal((normalised.spec.sic_prefixes as string[]).includes("4321"), true);
  assert.equal((normalised.spec.sic_prefixes as string[]).length, 25);
  assert.equal("mystery" in normalised.spec, false);
  assert.equal("tier_rules" in normalised.spec, false);
  assert.equal("default_tier" in normalised.spec, false);
  assert.deepEqual(normalised.spec.exclusions, [{ name: "Acme" }]);
  assert.match(normalised.issues.join(" "), /capped at 25/);
  assert.match(normalised.issues.join(" "), /Tier and discovery keys are set by staff/);
  const empty = normaliseListSpec({ sic_prefixes: ["nope"] });
  assert.equal(empty.usable, false);
  assert.match(empty.issues.join(" "), /no sector codes/);
  const saved = alignHandoff({
    settings: { pipeline_settings: { refuse_insolvent: false, match_strictness: "open" }, qualification_rules: { list_spec: { sic_prefixes: [] } } },
    steps: [signal("s1", "main", "Hiring")],
  });
  assert.equal(saved.error, null);
  assert.equal(saved.listSpecUsable, false);
  assert.match(saved.issues.join(" "), /no sector codes/);
});

test("a missing list-spec validator falls back, and a present one passes problems through", async () => {
  const spec = normaliseListSpec({ sic_prefixes: ["4120"], regions: ["Yorkshire"] });
  const missing = await validateListSpec({
    schema: () => ({
      rpc: async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function sales.list_spec_validate" } }),
    }),
  }, spec.spec, { usable: spec.usable, problems: spec.issues });
  assert.equal(missing.source, "typescript");
  assert.equal(missing.usable, true);
  const present = await validateListSpec({
    schema: () => ({
      rpc: async (_name: string, args?: Record<string, unknown>) => {
        assert.equal(_name, "list_spec_validate");
        assert.deepEqual((args?.p_spec as { sic_prefixes: string[] }).sic_prefixes, ["4120"]);
        return { data: { usable: false, problems: ["Tier pattern is not usable"], unknown_regions: ["North Brumshire"] }, error: null };
      },
    }),
  }, spec.spec, { usable: true, problems: [] });
  assert.equal(present.source, "sales.list_spec_validate");
  assert.deepEqual(present.problems, ["Tier pattern is not usable"]);
  assert.deepEqual(present.unknownRegions, ["North Brumshire"]);
  const aligned = alignHandoff({
    client_label: "Care",
    settings: {
      start_mode: "audience_led",
      watchlist_action: "wait_for_signal",
      pipeline_settings: { refuse_insolvent: false, match_strictness: "open" },
      qualification_rules: { list_spec: { sic_prefixes: ["8710"], postcode_areas: ["LS"] } },
    },
    steps: [{
      key: "w1",
      type: "watchlist",
      client_label: "Care providers to watch",
      internal: { audience: { sic_prefixes: ["9999"], postcode_areas: ["BD"] } },
    }],
  });
  assert.equal(aligned.error, null);
  assert.equal(aligned.issues.join(" ").includes("disagree"), false);
  const audience = ((aligned.sequence.steps as Array<{ internal?: { audience?: { sic_prefixes?: string[]; postcode_areas?: string[] } } }>)[0]?.internal?.audience);
  assert.deepEqual(audience?.sic_prefixes, ["8710"]);
  assert.deepEqual(audience?.postcode_areas, ["LS"]);
});

test("an unknown area is dropped and the last usable area stays", async () => {
  const result = await finishAlignment({
    client_label: "Roofs",
    settings: {
      pipeline_settings: { refuse_insolvent: true, match_strictness: "signals_only" },
      qualification_rules: { list_spec: { sic_prefixes: ["4120"], regions: ["Narnia"] } },
    },
    steps: [signal("s1", "main", "New contract")],
  }, {
    vocabulary: fallbackVocabulary(),
    previousListSpec: { sic_prefixes: ["4120"], regions: ["Yorkshire"] },
    supabase: {
      schema: () => ({
        rpc: async (name: string) => {
          if (name === "list_spec_validate") return { data: { usable: true, problems: [], unknown_regions: ["Narnia"] }, error: null };
          return { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
        },
      }),
    },
  });
  const regions = (result.sequence.settings as { qualification_rules: { list_spec: { regions: string[] } } }).qualification_rules.list_spec.regions;
  assert.deepEqual(regions, ["Yorkshire"]);
  assert.match(result.issues.join(" "), /Unknown region: Narnia/);
  assert.equal(/disagree|flagged|two places/i.test(result.issues.join(" ")), false);
});

test("getSeqVocabulary caches a hit, expires, and falls back to the portal step list", async () => {
  resetSeqVocabularyCacheForTests();
  let calls = 0;
  setSeqVocabularyLoaderForTests(async () => {
    calls += 1;
    if (calls === 1) return { ...fallbackVocabulary(), step_types: ["signal", "wait"] };
    throw new Error("down");
  });
  try {
    const first = await getSeqVocabulary(null, 1_000);
    const second = await getSeqVocabulary(null, 1_000 + 60_000);
    assert.equal(calls, 1);
    assert.deepEqual(second.step_types, ["signal", "wait"]);
    assert.equal(first, second);
    const expired = await getSeqVocabulary(null, 1_000 + 10 * 60 * 1000);
    assert.equal(calls, 2);
    assert.deepEqual(expired.step_types, [...VOCABULARY_TYPES]);
    const cachedFallback = await getSeqVocabulary(null, 1_000 + 10 * 60 * 1000 + 1_000);
    assert.equal(calls, 2);
    assert.deepEqual(cachedFallback.step_types, [...V2_STEP_TYPES]);
  } finally {
    setSeqVocabularyLoaderForTests(null);
  }
});

test("thin coverage follows the start-step rules and ignores suppressors and providers", () => {
  const at = { now: NOW };
  const connected = (key: string, role: string, label: string): CoverageStep => step({
    key,
    role,
    clientLabel: label,
    sources: [{ kind: "directory", code: "src", connectionStatus: "connected" }],
  });
  const good = computeThinCoverage({
    startMode: "event_led",
    watchlistAction: null,
    listSpecUsable: true,
    steps: [connected("s_main", "main", "New contract won"), connected("s_conf", "confirming", "Hiring")],
    ...at,
  });
  assert.equal(good.level, "good");
  assert.equal(good.thin, false);
  assert.equal(good.known, true);

  const building = computeThinCoverage({
    startMode: "event_led",
    watchlistAction: null,
    listSpecUsable: true,
    steps: [step({ key: "s_main", clientLabel: "Hiring", sources: [{ kind: "directory", connectionStatus: "building" }] })],
    ...at,
  });
  assert.equal(building.level, "thin");
  assert.equal(building.uncovered_steps[0]?.reason, "building");

  const custom = computeThinCoverage({
    startMode: "event_led",
    watchlistAction: null,
    listSpecUsable: true,
    steps: [step({ key: "s_main", clientLabel: "Inspections", sources: [{ kind: "custom" }] })],
    ...at,
  });
  assert.equal(custom.level, "thin");
  assert.equal(custom.uncovered_steps[0]?.reason, "custom_source");

  const list = computeThinCoverage({
    startMode: "event_led",
    watchlistAction: null,
    listSpecUsable: true,
    steps: [step({ key: "s_main", clientLabel: "Hiring", sources: [{ kind: "directory", connectionStatus: "not_connected" }] })],
    ...at,
  });
  assert.equal(list.level, "thin");
  assert.equal(list.fallback, "target_list");

  const none = computeThinCoverage({
    startMode: "event_led",
    watchlistAction: null,
    listSpecUsable: false,
    steps: [step({ key: "s_main", clientLabel: "Hiring", sources: [{ kind: "directory", connectionStatus: "not_connected" }] })],
    ...at,
  });
  assert.equal(none.level, "none");
  assert.equal(none.thin, true);
  assert.equal(none.fallback, "none");

  const audience = computeThinCoverage({
    startMode: "audience_led",
    watchlistAction: "enrich_now",
    listSpecUsable: true,
    steps: [step({ key: "w1", clientLabel: "Care providers", type: "watchlist", role: null, sources: [] })],
    ...at,
  });
  assert.equal(audience.level, "good");

  const ignored = computeThinCoverage({
    startMode: "event_led",
    watchlistAction: null,
    listSpecUsable: false,
    steps: [
      step({ key: "s_main", clientLabel: "New contract won", sources: [{ kind: "directory", connectionStatus: "connected" }, { kind: "provider", code: "lusha" }] }),
      step({ key: "x_insolvency", clientLabel: "Leave out companies in insolvency", role: "suppressor", sources: [{ kind: "directory", connectionStatus: "not_connected" }] }),
    ],
    ...at,
  });
  assert.equal(ignored.level, "good");
  assert.equal(ignored.uncovered_steps.some((item) => item.key === "x_insolvency"), false);

  const retired = computeThinCoverage({
    startMode: "event_led",
    watchlistAction: null,
    listSpecUsable: true,
    steps: [step({ key: "s_old", clientLabel: "Old feed", sources: [{ kind: "directory", connectionStatus: "retired" }] })],
    ...at,
  });
  assert.equal(retired.level, "thin");
  assert.equal(retired.uncovered_steps[0]?.reason, "not_connected");
  const broken = computeThinCoverage({
    startMode: "event_led",
    watchlistAction: null,
    listSpecUsable: true,
    steps: [step({ key: "s_broken", clientLabel: "Broken feed", sources: [{ kind: "directory", connectionStatus: "broken" }] })],
    ...at,
  });
  assert.equal(broken.uncovered_steps[0]?.reason, "broken");
  assert.equal(broken.level === "good", false);

  const unknown = computeThinCoverage({
    startMode: "event_led",
    watchlistAction: null,
    listSpecUsable: true,
    steps: [step({ key: "s_main", clientLabel: "Hiring", sources: [{ kind: "directory", code: "src" }] })],
    ...at,
  });
  assert.equal(unknown.known, false);
  assert.equal(staffCoverageBanner({ live: "unknown", snapshot: null }), null);
  assert.equal(queueCoverageBadge({ thin_coverage: { level: "good", uncovered_steps: [] } }), null);
  assert.equal(queueCoverageBadge({ version: { internal_settings: { thin_coverage: { level: "thin", uncovered_steps: [] } } } }), "Thin coverage");
  assert.equal(queueCoverageBadge({ thin_coverage: { level: "none", uncovered_steps: [] } }), "No coverage");
});

test("tool schemas expose the Scout settings and not staff-only strict", () => {
  const tools = JSON.parse(JSON.stringify(V2_TOOLS)) as Array<{ name: string; description: string; input_schema: { properties: Record<string, unknown> } }>;
  const update = tools.find((tool) => tool.name === "update_draft");
  const submit = tools.find((tool) => tool.name === "submit_sequences");
  const updateSettings = (update?.input_schema.properties.settings as { properties: { pipeline_settings: { properties: { match_strictness: { enum: string[] } } } } }).properties;
  assert.deepEqual(updateSettings.pipeline_settings.properties.match_strictness.enum, ["events_only", "signals_only", "open"]);
  const submitSettings = (submit?.input_schema.properties.sequences as { items: { properties: { settings: { properties: { pipeline_settings: { properties: { match_strictness: { enum: string[] } } }; qualification_rules: { properties: { list_spec: { properties: Record<string, unknown> } } } } } } } }).items.properties.settings.properties;
  assert.deepEqual(submitSettings.pipeline_settings.properties.match_strictness.enum, ["events_only", "signals_only", "open"]);
  assert.equal("sic_prefixes" in submitSettings.qualification_rules.properties.list_spec.properties, true);
  assert.equal("tier_rules" in submitSettings.qualification_rules.properties.list_spec.properties, false);
  assert.match(submit?.description || "", /pipeline_settings/);
  assert.match(submit?.description || "", /list_spec/);
  assert.match(submit?.description || "", /x_insolvency/);
  assert.equal((submit?.description || "").includes("the_gazette"), false);
  const internal = (submit?.input_schema.properties.sequences as { items: { properties: { internal_settings: { properties: Record<string, unknown> } } } }).items.properties.internal_settings.properties;
  assert.equal("coverage" in internal, true);
  const intake = (updateSettings.pipeline_settings.properties as { daily_intake_limit?: { minimum: number; maximum: number } }).daily_intake_limit;
  assert.equal(intake?.minimum, 0);
  assert.equal(intake?.maximum, 1000);
});

test("daily intake defaults to 50, pauses at 0, and rejects a number above 1000", () => {
  const paused = alignHandoff({
    settings: { pipeline_settings: { refuse_insolvent: true, match_strictness: "signals_only", daily_intake_limit: 0 } },
    steps: [signal("s1", "main", "Hiring")],
  });
  assert.equal((paused.sequence.settings as { pipeline_settings: { daily_intake_limit: number } }).pipeline_settings.daily_intake_limit, 0);
  assert.match(alignHandoff({ settings: { pipeline_settings: { daily_intake_limit: 1001, refuse_insolvent: true } }, steps: [signal("s1", "main", "Hiring")] }).error || "", /0 to 1000/);
  assert.match(alignHandoff({ settings: { pipeline_settings: { daily_intake_limit: 1.5, refuse_insolvent: true } }, steps: [signal("s1", "main", "Hiring")] }).error || "", /0 to 1000/);
  const lines = draftChoiceLines({ pipeline_settings: { daily_intake_limit: 50, refuse_insolvent: true, match_strictness: "signals_only" } });
  assert.match(lines.join(" "), /Up to 50 new leads a day/);
  assert.equal(lines.join(" ").includes("daily_intake_limit"), false);
});

test("the client draft, a client notification and the chat reply stay free of staff detail", () => {
  const aligned = alignHandoff({
    client_label: "Commercial roofing",
    audience_summary: "Main contractors who have just won work",
    settings: {
      start_mode: "event_led",
      pipeline_settings: { refuse_insolvent: true, match_strictness: "signals_only" },
      qualification_rules: { list_spec: { sic_prefixes: ["4120"], postcode_areas: ["B"] } },
    },
    steps: [signal("s_award", "main", "New contract won")],
  });
  const draft = visibleDraft(aligned.sequence).draft;
  const notes = parseNotifications([{
    notification_id: "n1",
    title: "Your lead pipeline is with the team",
    body: "We'll email you when it's ready.",
  }]);
  const reply = "A couple of these steps switch on once we've connected the source, usually within the 48-hour setup. Meanwhile I can start from firms that fit you.";
  const surface = JSON.stringify({
    draft,
    reply,
    notifications: notes.map((note) => ({ title: note.title, body: note.body })),
  });
  assert.equal(/thin_coverage|connection_status|list_spec|x_insolvency|the_gazette|companies_house_streaming_api|lusha|apollo|hunter|fullenrich/i.test(surface), false);
  assert.equal(clientSurfaceLeak(reply), false);
  assert.match(draft?.choices?.join(" ") || "", /We leave out companies in insolvency/);
  assert.match(draft?.choices?.join(" ") || "", /firms that fit you while we set up the rest/);
});

test("the served prompt has the Move 4b chips and the same locked opening", () => {
  const prompt = buildV2SystemPrompt({ context: { client: { name: "North" } }, websiteSummary: "Roofs." });
  assert.match(prompt, /\["Leave them out","Keep them in","You decide"\]/);
  assert.match(prompt, /\["Only when something has happened","Fitting firms too, that's fine","As many fitting firms as possible","You decide"\]/);
  assert.equal(prompt.split(V2_LOCKED_INTRO).length - 1, 1);
  assert.match(prompt, /48-hour setup/);
  const profile = clientProfileBlock(withClientProfile(
    { client: { name: "North" } },
    { area_covered: "Leeds", linkedin_url: "https://www.linkedin.com/in/ada" },
  ));
  assert.match(profile, /Area: Leeds/);
  assert.match(profile, /LinkedIn: on file/);
  assert.equal(profile.includes("linkedin.com"), false);
  assert.equal(normaliseLinkedInPage("www.linkedin.com/company/acme?trk=public"), "https://www.linkedin.com/company/acme");
  assert.equal(profileMirrorArgs({ area_covered: "Leeds", linkedin_url: "" }, { area: "York", linkedin: "linkedin.com/in/bea" }, null)?.p_area_covered, undefined);
  assert.equal(profileMirrorArgs({ area_covered: "", linkedin_url: "" }, { area: "York", linkedin: "not a link" }, "session")?.p_linkedin_url, undefined);
  assert.equal(profileMirrorArgs({ area_covered: "", linkedin_url: "" }, { area: "York", linkedin: "linkedin.com/in/bea" }, null)?.p_area_covered, "York");
});

test("three scripted chats settle the pipeline without a live model", async () => {
  const roofing = alignHandoff({
    client_label: "Commercial roofing",
    audience_summary: "Main contractors in the West Midlands",
    settings: {
      start_mode: "event_led",
      qualification_rules: { list_spec: { sic_prefixes: ["4120", "4321"], postcode_areas: ["b", "wv"], entity_types: ["Limited", "LLP"] } },
    },
    steps: [
      signal("s_award", "main", "New contract won"),
      { key: "r_in", lane: "reach_out", type: "linkedin_draft", client_label: "Draft LinkedIn message" },
    ],
  });
  assert.equal(roofing.error, null);
  const roofPipeline = (roofing.sequence.settings as { pipeline_settings: { refuse_insolvent?: boolean; match_strictness: string }; qualification_rules: { list_spec: { sic_prefixes: string[]; postcode_areas: string[] } } });
  assert.equal(roofPipeline.pipeline_settings.refuse_insolvent, undefined);
  assert.equal(roofPipeline.pipeline_settings.match_strictness, "signals_only");
  assert.deepEqual(roofPipeline.qualification_rules.list_spec.sic_prefixes, ["4120", "4321"]);
  assert.deepEqual(roofPipeline.qualification_rules.list_spec.postcode_areas, ["B", "WV"]);
  assert.equal((roofing.sequence.steps as Array<{ key: string }>).some((item) => item.key === "x_insolvency"), false);
  assert.deepEqual(profileQuestions({ area: "West Midlands", linkedin: "" }, roofing.sequence.steps as Array<{ type?: string }>), { area: false, linkedin: true });

  const insolvency = alignHandoff({
    client_label: "Turnaround advice",
    audience_summary: "Companies in administration or liquidation",
    settings: {
      start_mode: "event_led",
      pipeline_settings: { refuse_insolvent: false, match_strictness: "signals_only" },
      qualification_rules: { list_spec: { sic_prefixes: ["6920"], postcode_areas: ["M"] } },
    },
    steps: [signal("s_insolvency", "main", "Company in insolvency")],
  });
  assert.equal(insolvency.error, null);
  assert.equal((insolvency.sequence.steps as Array<{ key?: string }>).some((item) => item.key === "x_insolvency"), false);
  assert.equal((insolvency.sequence.settings as { pipeline_settings: { refuse_insolvent: boolean } }).pipeline_settings.refuse_insolvent, false);
  assert.deepEqual(profileQuestions({ area: "Manchester", linkedin: "https://www.linkedin.com/in/ada" }, insolvency.sequence.steps as Array<{ type?: string }>), { area: false, linkedin: false });

  const care = alignHandoff({
    client_label: "Care recruitment",
    audience_summary: "Care providers opening a new location",
    settings: {
      start_mode: "event_led",
      pipeline_settings: { refuse_insolvent: true, match_strictness: "events_only" },
      qualification_rules: { list_spec: { sic_prefixes: ["8710", "8730"], postcode_areas: ["LS", "BD"] } },
    },
    steps: [
      { key: "s_care", lane: "buying_moments", type: "signal", client_label: "New care location", internal: { role: "main", connection_status: "not_connected" } },
      { key: "r_in", lane: "reach_out", type: "linkedin_draft", client_label: "Draft LinkedIn message" },
    ],
  });
  assert.equal(care.error, null);
  assert.equal((care.sequence.settings as { pipeline_settings: { match_strictness: string } }).pipeline_settings.match_strictness, "events_only");
  const covered = withCoverageSnapshot(care.sequence, { listSpecUsable: care.listSpecUsable, now: NOW });
  const thin = (covered.internal_settings as { thin_coverage: { level: string; fallback: string } }).thin_coverage;
  assert.equal(thin.level, "thin");
  assert.equal(thin.fallback, "target_list");
  assert.deepEqual(profileQuestions({ area: "", linkedin: "" }, care.sequence.steps as Array<{ type?: string }>), { area: true, linkedin: true });
  const forced = alignHandoff({
    settings: { pipeline_settings: { match_strictness: "strict", refuse_insolvent: true } },
    steps: [signal("s_care", "main", "New care location")],
  });
  assert.match(forced.error || "", /strict is not available/);

  const spoken = [
    "A couple of these steps switch on once we've connected the source, usually within the 48-hour setup. Meanwhile I can start from firms that fit you.",
    "Shall I send only firms where something has just happened, or also firms that fit you but have no recent change yet?",
  ];
  const said = spoken.join(" ");
  assert.match(said, /48-hour setup/);
  assert.match(said, /firms that fit you/);
  assert.equal(/strict|events only|\bSIC\b|coverage|suppressor|cqc|gazette|companies house/i.test(said), false);
  assert.equal(/include dissolved|include struck-off|struck off companies could/i.test(said), false);
  for (const line of spoken) assert.equal(clientSurfaceLeak(line), false);
  assert.equal(JSON.stringify(visibleDraft(care.sequence).draft).includes("not_connected"), false);

  let searches = 0;
  for (let index = 0; index < 5; index += 1) {
    const outcome = await searchSignals({
      supabase: { schema: () => ({ rpc: async () => ({ data: { results: [] }, error: null }) }) } as never,
      clientId: "care",
      callsSoFar: index,
      query: "new care home opening",
    });
    if (outcome.calledRpc) searches += 1;
  }
  assert.equal(searches, 4);
});

test("live wrappers: vocabulary, list spec, coverage and explicit settings", async () => {
  const parsed = vocabularyFromPayload({
    lanes: ["buying_moments", "get_to_know_them", "good_fit", "reach_out"],
    step_types: ["signal", "watchlist"],
    signal_roles: ["main", "suppressor"],
    start_modes: ["event_led", "audience_led"],
    watchlist_actions: ["wait_for_signal", "enrich_now"],
    link_kinds: ["leads_sold_to"],
    providers: [
      { code: "the_gazette", engine_ready: false },
      { code: "companies_house_streaming_api", engine_ready: false },
    ],
    insolvency_sources_active: false,
    pipeline_settings: { refuse_insolvent: { type: "boolean", default: true } },
  });
  assert.equal(parsed?.insolvency_sources_active, false);
  assert.equal(parsed?.providers.find((item) => item.code === "the_gazette")?.engine_ready, false);
  assert.deepEqual(parsed?.link_kinds, ["leads_sold_to"]);

  const coverage = await loadVersionSourceCoverage({
    schema: () => ({
      rpc: async (name: string, args?: Record<string, unknown>) => {
        assert.equal(name, "version_source_coverage");
        assert.equal(args?.p_version_id, "ver-1");
        return {
          data: {
            version_id: "ver-1",
            sequence_id: "seq-1",
            version: 2,
            status: "awaiting_approval",
            level: "none",
            list_spec_usable: true,
            fallback: "none",
            computed_at: NOW,
            pipeline_settings: { refuse_insolvent: true, match_strictness: "signals_only" },
            steps: [{
              key: "s_care",
              client_label: "New care location",
              lane: "buying_moments",
              type: "signal",
              role: "main",
              position: 0,
              rating: "none",
              sources: [{ source_kind: "directory", code: "cqc_api", connection_status: "not_connected", rating: "none" }],
            }],
          },
          error: null,
        };
      },
    }),
  }, "ver-1");
  assert.notEqual(coverage, "unknown");
  if (coverage !== "unknown") {
    assert.equal(coverage.level, "none");
    assert.equal(coverage.uncovered_steps[0]?.reason, "not_connected");
  }
  const banner = staffCoverageBanner({
    live: { thin: false, level: "good", list_spec_usable: true, fallback: "none", uncovered_steps: [], computed_at: NOW },
    snapshot: null,
    insolvencySourcesActive: false,
  });
  assert.match(banner?.note || "", /not yet active/);
  assert.match(banner?.note || "", /not connected/);
  assert.equal(banner?.text, "Coverage OK");

  const kept = alignHandoff({
    settings: { pipeline_settings: { refuse_insolvent: true, match_strictness: "open" } },
    steps: [signal("s1", "main", "Hiring")],
  }, { explicitSettings: { refuse_insolvent: false, match_strictness: "signals_only" } });
  assert.equal(kept.error, null);
  assert.equal((kept.sequence.settings as { pipeline_settings: { refuse_insolvent: boolean } }).pipeline_settings.refuse_insolvent, false);
  assert.equal((kept.sequence.steps as Array<{ key?: string }>).some((item) => item.key === "x_insolvency"), false);

  const note = effectivePipelineNote({
    pipeline_settings: {
      sequence_id: "seq",
      version_id: "ver",
      explicit: { match_strictness: "strict" },
      effective: { refuse_insolvent: true, match_strictness: "strict" },
    },
  });
  assert.match(note, /refuse_insolvent: true/);
  assert.match(note, /match_strictness: strict/);
  const prompt = buildV2SystemPrompt({
    context: {
      client: { name: "North" },
      pipeline_settings: { effective: { refuse_insolvent: false, match_strictness: "events_only" } },
    },
  });
  assert.match(prompt, /refuse_insolvent: false/);
  assert.match(prompt, /match_strictness: events_only/);
});

test("the red coverage banner never says the target list has no sector codes when it has some", () => {
  const none = (fields: Partial<{ list_spec_usable: boolean; fallback: "target_list" | "none" }>) => ({
    thin: true,
    level: "none" as const,
    list_spec_usable: false,
    fallback: "none" as const,
    uncovered_steps: [],
    computed_at: "2026-12-11T09:00:00Z",
    ...fields,
  });
  const usable = staffCoverageBanner({ live: none({ list_spec_usable: true, fallback: "target_list" }), snapshot: null, listCodes: ["6910", "7022"] });
  assert.equal(usable?.tone, "warn");
  assert.match(usable?.text || "", /Leads start from the target list \(sector codes 6910, 7022\) only/);
  assert.doesNotMatch(usable?.text || "", /no sector codes/);
  const unused = staffCoverageBanner({ live: none({}), snapshot: null, listCodes: ["6910", "7022"] });
  assert.equal(unused?.tone, "danger");
  assert.match(unused?.text || "", /sector codes 6910, 7022\) is not being used/);
  assert.doesNotMatch(unused?.text || "", /has no sector codes/);
  const empty = staffCoverageBanner({ live: none({}), snapshot: null, listCodes: [] });
  assert.match(empty?.text || "", /The target list has no sector codes/);
  const stale = staffCoverageBanner({
    live: none({ list_spec_usable: true, fallback: "target_list" }),
    snapshot: null,
    listCodes: ["6910"],
    scoutNote: "No monitoring signal reports connected; client chose events_only so no target-list fallback leads until feeds are live.",
    matchStrictness: "signals_only",
  });
  assert.equal(stale?.note, null, "a Scout note that says events only is dropped when the saved setting is signals only");
  const agreeing = staffCoverageBanner({ live: none({}), snapshot: null, scoutNote: "client chose events_only", matchStrictness: "events_only" });
  assert.match(agreeing?.note || "", /Scout's note when it saved this: client chose events_only/);
  const rows = staffChoiceRows({ pipeline_settings: { match_strictness: "signals_only" } }, {});
  assert.equal(rows.find((row) => row.label === "How closely a lead must match")?.value, "Signals only (default): fitting firms too, while the rest is set up");
});
