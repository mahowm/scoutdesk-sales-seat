import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BuildPlanList, RunnabilityStatusChip } from "@/components/admin/runnability-notice";
import { ClientChatSurface } from "@/components/sequences/scout-chat";
import { jobKey, readScoutJob, scoutJobResponse, storedAssistantContent } from "@/lib/scout/jobs";
import { isFailedReply, shouldPersistAssistantReply } from "@/lib/scout/recover";
import { completeScout, modelCallBudget, roomForToolRound, roomForWordsRound, TIME_CAP_REPLY, toolNeedsAnotherTurn, WORDS_ROUND_MS } from "@/lib/scout/llm";
import { EMPTY_REPLY } from "@/lib/scout/recover";
import { OPENING_QUESTION, replyAfterDraft, runScoutTurn } from "@/lib/scout/turn";
import { jobPollDecision, shouldSetHomework } from "@/lib/scout/v2/playbook";
import { withoutUnsavedClaims } from "@/lib/scout/tool";
import { stripForClient, guardClientText } from "@/lib/scout/vendor-redact";
import { splitStoredDraft } from "@/lib/scout/v2/draft";
import { clientSurfaceLeak } from "@/lib/scout/v2/guard";
import { plainRpcStrings } from "@/lib/scout/v2/rpc-notices";
import { CLIENT_NOT_RUNNING_LINE, mapRunnability } from "@/lib/scout/v2/pipeline-settings";
import { loadVersionBuildPlan } from "@/lib/admin/build-plan";
import { heldLeadLine, heldStepsFrom, issuesFromRunnability, runnabilitySubmitNote, spendRuleLines } from "@/lib/scout/v2/runnability";
import { staffPlainReason, stepsStillToConnect } from "@/lib/scout/v2/pipeline-settings";
import { homeworkMemoryFrom } from "@/lib/scout/v2/homework";
import { buildV2Tools, stepTypeRunnabilityClause } from "@/lib/scout/v2/tools";
import { fallbackVocabulary, resetSeqVocabularyCacheForTests, vocabularyFromPayload } from "@/lib/scout/v2/vocabulary";
import type { ScoutStore } from "@/lib/scout/idempotency";

const GENERIC = "Scout could not save that lead pipeline. You can fill in the form instead.";
const FIXTURES = ["qualintro-0002.json", "qualintro-0004.json"] as const;

const SITE_WORK_REASON = "site_work has no source the engine can run.";
const SITE_CHECK_REASON = "site_check has no source the engine can run.";
const SALESPERSON_REASON = "salesperson_in_post has no source the engine can run.";
const SITE_WORK_MESSAGE = "site_work cannot run yet.";
const SITE_CHECK_MESSAGE = "site_check cannot run yet.";
const SALESPERSON_MESSAGE = "salesperson_in_post cannot run yet.";

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")) as Record<string, unknown>;
}

function marker(definition: Record<string, unknown>): string {
  const settings = definition.settings as { tone?: { style?: string } } | undefined;
  const style = settings?.tone?.style;
  if (!style) throw new Error("fixture has no tone style");
  return style;
}

/** The blocking steps migration 0136 recorded for these two payloads. */
function documentedSteps(name: string) {
  if (name === "qualintro-0002.json") {
    return [
      { step_key: "site_work", step_type: "signal", reason: SITE_WORK_REASON },
      { step_key: "site_check", step_type: "research", reason: SITE_CHECK_REASON },
    ];
  }
  return [{ step_key: "salesperson_in_post", step_type: "signal", reason: SALESPERSON_REASON }];
}

function documentedWarnings(name: string) {
  if (name === "qualintro-0002.json") {
    return [
      { code: "required_step_not_runnable", step_key: "site_work", required: true, message: SITE_WORK_MESSAGE },
      { code: "required_step_not_runnable", step_key: "site_check", required: true, message: SITE_CHECK_MESSAGE },
    ];
  }
  return [{ code: "required_step_not_runnable", step_key: "salesperson_in_post", required: true, message: SALESPERSON_MESSAGE }];
}

function runnabilityResult(name: string, submittable: boolean) {
  const blocking = submittable ? [] : documentedSteps(name);
  const warnings = submittable
    ? [{ code: "optional_step_not_runnable", step_key: "salesperson_in_post", required: false, message: SALESPERSON_MESSAGE }]
    : documentedWarnings(name);
  return {
    mode: "payload" as const,
    version_id: null,
    sequence_id: null,
    version: null,
    version_status: null,
    submittable,
    contact_order_ok: true,
    runnable_pending: false,
    blocking_steps: blocking,
    counts: { steps: blocking.length, runnable_now: 0, runnable_pending: 0, your_team: 0, not_runnable: blocking.length },
    warnings,
    steps: blocking.map((step) => ({
      step_key: step.step_key,
      step_type: step.step_type,
      required: true,
      has_engine_hook: step.step_type !== "assign_bdm",
      handled_by: "engine",
      needs_source: step.step_type === "signal",
      state: "needs_build",
      runnable: false,
      runnable_now: false,
      runnable_pending: false,
      runnable_sources: [],
      other_sources: [{ source_kind: "directory", code: "example", state: "not_runnable", status: "not_connected" }],
      reason: step.reason,
    })),
    checked_at: "2026-12-05T13:00:00.000Z",
  };
}

function submitRefusal(name: string) {
  const steps = documentedSteps(name);
  const keys = steps.map((step) => step.step_key).join(", ");
  return {
    code: "PT422",
    message: `seq_step_not_runnable: required step(s) ${keys} cannot run in the engine, so this version cannot be submitted`,
    details: JSON.stringify(steps),
  };
}

test("vocabulary keeps step_type_runnability and still parses when it is absent", () => {
  const withField = vocabularyFromPayload({
    step_types: ["signal", "assign_bdm"],
    step_type_runnability: {
      signal: { has_engine_hook: true, handled_by: "engine", needs_source: true, runs_now: false, reason: "The signal switch is off." },
      assign_bdm: { has_engine_hook: false, handled_by: "your_team", needs_source: false, runs_now: true, reason: "Your team handles this step." },
    },
  });
  assert.equal(withField?.step_type_runnability?.signal.has_engine_hook, true);
  assert.equal(withField?.step_type_runnability?.signal.needs_source, true);
  assert.equal(withField?.step_type_runnability?.signal.runs_now, false);
  assert.equal(withField?.step_type_runnability?.signal.reason, "The signal switch is off.");
  assert.equal(withField?.step_type_runnability?.assign_bdm.handled_by, "your_team");
  assert.equal(withField?.step_type_runnability?.assign_bdm.runs_now, true);
  const clause = stepTypeRunnabilityClause(withField || fallbackVocabulary());
  assert.match(clause, /step_type_runnability/);
  assert.match(clause, /runs_now false/);
  const tools = buildV2Tools(withField || fallbackVocabulary());
  assert.equal(String(tools.find((tool) => tool.name === "update_draft")?.description).includes("step_type_runnability"), false);
  assert.match(String(tools.find((tool) => tool.name === "update_draft")?.description), /48-hour setup/);
  const without = vocabularyFromPayload({ step_types: ["signal"] });
  assert.equal(without?.step_type_runnability, undefined);
  assert.equal(stepTypeRunnabilityClause(without || fallbackVocabulary()), "");
  assert.equal(stepTypeRunnabilityClause(fallbackVocabulary()), "");
  assert.equal(String(buildV2Tools().find((tool) => tool.name === "submit_sequences")?.description).includes("step_type_runnability"), false);
});

test("a PT422 payload maps to per-step statuses and does not ask Scout to change the step", () => {
  const error = submitRefusal("qualintro-0002.json");
  const note = runnabilitySubmitNote(error);
  assert.ok(note);
  assert.equal(runnabilitySubmitNote({ code: "22023", message: "Something else." }), null);
  assert.equal(isFailedReply(note || ""), false);
  const mapped = mapRunnability(runnabilityResult("qualintro-0002.json", false));
  assert.deepEqual(mapped.map((item) => item.step_key), ["site_work", "site_check"]);
  assert.equal(mapped.every((item) => item.status === "needs_build"), true);
  const issues = issuesFromRunnability(runnabilityResult("qualintro-0002.json", false));
  assert.equal(issues.join(" ").includes("internal.optional"), false);
  assert.equal(issues.join(" ").includes("mark it optional"), false);
});

test("save warnings are the plain strings, copied off the Qualintro payload", () => {
  for (const name of FIXTURES) {
    const definition = fixture(name);
    const result = runnabilityResult(name, false);
    const save = {
      applied: true,
      warnings: result.warnings.map((item) => item.message),
      runnability: result,
      handoff: definition,
    };
    assert.deepEqual(plainRpcStrings(save), save.warnings);
    assert.equal(JSON.stringify(save.handoff), JSON.stringify(definition));
  }
});

test("a finished job keeps Scout's reply and does not invent a runnability block", async () => {
  const shown = scoutJobResponse({
    userId: "qual-user",
    status: "done",
    phase: "done",
    reply: "I can change that.",
  });
  assert.equal(shown.blocking, undefined);
  assert.equal(JSON.stringify(shown).includes("seq_step_not_runnable"), false);
  assert.equal(JSON.stringify(shown).includes(SALESPERSON_MESSAGE), false);
  const memory = new Map<string, unknown>();
  const store: ScoutStore = {
    async get(key) {
      return memory.get(key) ?? null;
    },
    async set(key, value) {
      memory.set(key, value);
    },
  };
  await store.set(jobKey("qual-user", "job-1"), {
    userId: "qual-user",
    status: "done",
    phase: "done",
    reply: "I can change that.",
  });
  const read = await readScoutJob(store, "qual-user", "job-1");
  assert.equal(read?.blocking, undefined);
  assert.equal(read?.reply, "I can change that.");
});

type RpcCall = { name: string; args: Record<string, unknown> };

function salesRpc(calls: RpcCall[], options: { runnability?: "missing" | Record<string, unknown>; submit?: { data: unknown; error: unknown }; createWarnings?: string[]; problems?: string[]; unknownRegions?: string[] } = {}) {
  return async (name: string, args: Record<string, unknown> = {}) => {
    calls.push({ name, args });
    if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
    if (name === "scout_get_context") {
      return {
        data: {
          client: { name: "Qualintro" },
          history: { messages: [{ message_id: 1, role: "user", content: "Please save this lead pipeline.", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false },
        },
        error: null,
      };
    }
    if (name === "list_spec_validate") {
      return { data: { usable: !options.problems?.length, problems: options.problems ?? [], unknown_regions: options.unknownRegions ?? [] }, error: null };
    }
    if (name === "seq_step_runnability") {
      if (options.runnability === "missing" || !options.runnability) {
        return { data: null, error: { code: "PGRST202", message: "Could not find the function sales.seq_step_runnability" } };
      }
      assert.equal("p_version_id" in args, false);
      assert.equal(args.p_act_as_session, null);
      return { data: options.runnability, error: null };
    }
    if (name === "scout_create_sequence") {
      return {
        data: {
          applied: true,
          ref: "SEQ-QUAL",
          version_id: "ver-qual",
          ...(options.createWarnings ? { warnings: options.createWarnings, runnability: options.runnability && options.runnability !== "missing" ? { ...options.runnability, mode: "version", version_id: "ver-qual" } : undefined } : {}),
        },
        error: null,
      };
    }
    if (name === "submit_sequence_for_approval") return options.submit || { data: { applied: true }, error: null };
    return { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
  };
}

function turn(name: string, calls: RpcCall[], tool: { name: string; input: unknown }, rpc: ReturnType<typeof salesRpc>) {
  let round = 0;
  const toolResults: Array<Record<string, unknown>> = [];
  return {
    toolResults,
    run: () => runScoutTurn({
      supabase: { schema: () => ({ rpc }) } as never,
      userId: `${tool.name}-${name}`,
      skipRateLimit: true,
      env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
      fetchImpl: async (_url, init) => {
        round += 1;
        const body = JSON.parse(String(init?.body)) as { messages?: Array<{ content?: unknown }> };
        for (const message of body.messages ?? []) {
          if (!Array.isArray(message.content)) continue;
          for (const block of message.content) {
            const row = block as { type?: string; content?: string };
            if (row.type === "tool_result" && row.content) toolResults.push(JSON.parse(row.content) as Record<string, unknown>);
          }
        }
        if (round === 1) {
          return new Response(JSON.stringify({
            content: [{ type: "tool_use", id: "toolu_1", name: tool.name, input: tool.input }],
          }), { headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({ content: [{ type: "text", text: "I can change that." }] }), { headers: { "content-type": "application/json" } });
      },
      body: { messages: [], clientId: "c1", sessionId: "11111111-1111-4111-8111-111111111111" },
    }),
  };
}

test("Qualintro drafts feed seq_step_runnability warnings into Scout's issues", async () => {
  resetSeqVocabularyCacheForTests();
  for (const name of FIXTURES) {
    const definition = fixture(name);
    const calls: RpcCall[] = [];
    const payload = runnabilityResult(name, false);
    const harness = turn(name, calls, { name: "update_draft", input: { sequences: [definition] } }, salesRpc(calls, { runnability: payload }));
    const result = await harness.run();
    const preview = calls.find((item) => item.name === "seq_step_runnability");
    assert.ok(preview);
    assert.equal(JSON.stringify(preview?.args.p_payload).includes(marker(definition)), true);
    assert.equal(calls.some((item) => item.name === "scout_create_sequence"), false);
    const told = harness.toolResults.at(-1);
    assert.ok(told);
    const issues = (told?.issues as string[]) || [];
    for (const warning of documentedWarnings(name)) {
      assert.equal(issues.includes(warning.message), false);
      assert.equal(JSON.stringify(result.body.reply || "").includes(warning.message), false);
      assert.equal(JSON.stringify(result.body.draft || {}).includes(warning.message), false);
    }
    assert.equal("notices" in result.body, false);
    const run = told?.runnability as Array<{ step_key: string; status: string }>;
    assert.deepEqual(run.map((step) => step.step_key), documentedSteps(name).map((step) => step.step_key));
    assert.equal(run.every((step) => step.status === "needs_build"), true);
    assert.deepEqual(told?.notes, [CLIENT_NOT_RUNNING_LINE]);
    assert.equal(told?.warnings, undefined);
    assert.equal(JSON.stringify(told).includes("not_connected"), false);
    assert.equal((result.body.reply || "").includes(GENERIC), false);
    assert.equal(JSON.stringify(result.body).includes("seq_step_not_runnable"), false);
  }
  resetSeqVocabularyCacheForTests();
});

test("a Qualintro save shows plain warnings, and a PT422 submit names the steps", async () => {
  resetSeqVocabularyCacheForTests();
  const name = "qualintro-0004.json";
  const definition = fixture(name);
  const optional = runnabilityResult(name, true);
  const savedCalls: RpcCall[] = [];
  const saved = turn(name, savedCalls, { name: "submit_sequences", input: { sequences: [definition] } }, salesRpc(savedCalls, {
    runnability: optional,
    createWarnings: [SALESPERSON_MESSAGE],
    submit: { data: { applied: true }, error: null },
  }));
  const savedResult = await saved.run();
  assert.equal(savedCalls.some((item) => item.name === "scout_create_sequence"), true);
  assert.equal(savedCalls.some((item) => item.name === "seq_step_runnability"), true);
  const savedTool = saved.toolResults.at(-1);
  assert.deepEqual(savedTool?.warnings, [SALESPERSON_MESSAGE]);
  assert.equal(JSON.stringify(savedResult.body).includes(SALESPERSON_MESSAGE), false);
  assert.equal(savedResult.body.handoff, true);
  assert.equal(savedResult.body.blocking, undefined);
  assert.equal((savedResult.body.reply || "").includes(GENERIC), false);

  const refusedCalls: RpcCall[] = [];
  const refusal = submitRefusal(name);
  const refused = turn(`${name}-submit`, refusedCalls, { name: "submit_sequences", input: { sequences: [definition] } }, salesRpc(refusedCalls, {
    runnability: runnabilityResult(name, false),
    createWarnings: [SALESPERSON_MESSAGE],
    submit: { data: null, error: refusal },
  }));
  const refusedResult = await refused.run();
  const told = refused.toolResults.at(-1);
  assert.equal(told?.error, undefined);
  assert.equal(told?.ok, true);
  assert.equal(told?.submitted, true);
  const statuses = told?.runnability as Array<{ step_key: string; status: string }>;
  assert.equal(statuses.some((step) => step.step_key === "salesperson_in_post" && step.status === "needs_build"), true);
  assert.equal(JSON.stringify(told).includes("seq_step_not_runnable"), false);
  assert.equal(refusedResult.body.blocking, undefined);
  assert.equal(refusedResult.body.handoff, true);
  assert.equal((refusedResult.body.reply || "").includes(GENERIC), false);
  assert.equal(JSON.stringify(refusedResult.body).includes("salesperson_in_post"), false);
  const created = refusedCalls.find((item) => item.name === "scout_create_sequence");
  assert.equal(JSON.stringify(created?.args).includes("salesperson_in_post"), true);
  resetSeqVocabularyCacheForTests();
});

test("without migration 0136 the draft and the save keep today's behaviour", async () => {
  resetSeqVocabularyCacheForTests();
  const name = "qualintro-0004.json";
  const definition = fixture(name);
  const draftCalls: RpcCall[] = [];
  const draft = turn(name, draftCalls, { name: "update_draft", input: { sequences: [definition] } }, salesRpc(draftCalls, { runnability: "missing" }));
  const drafted = await draft.run();
  assert.equal(draftCalls.some((item) => item.name === "seq_step_runnability"), true);
  assert.equal(draftCalls.some((item) => item.name === "scout_create_sequence"), false);
  assert.equal(drafted.body.draft == null, false);
  assert.equal(drafted.body.blocking, undefined);
  assert.equal(draft.toolResults.at(-1)?.runnability, undefined);
  assert.equal((drafted.body.reply || "").includes(GENERIC), false);

  const saveCalls: RpcCall[] = [];
  const saved = turn(`${name}-save`, saveCalls, { name: "submit_sequences", input: { sequences: [definition] } }, salesRpc(saveCalls, { runnability: "missing" }));
  const result = await saved.run();
  assert.equal(saveCalls.filter((item) => item.name === "scout_create_sequence").length, 1);
  assert.equal(saveCalls.filter((item) => item.name === "submit_sequence_for_approval").length, 1);
  assert.equal(result.body.handoff, true);
  assert.equal(result.body.blocking, undefined);
  assert.equal(saved.toolResults.at(-1)?.runnability, undefined);
  assert.equal((result.body.reply || "").includes(GENERIC), false);
  resetSeqVocabularyCacheForTests();
});

const LEAKS = [
  "no_sic_codes",
  "unknown_region:Narnia",
  "Unknown region: Narnia",
  "The target list has no sector codes, so it cannot start.",
  "seq_step_not_runnable",
  SITE_WORK_MESSAGE,
  "site_work",
];

function visibleText(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

test("the client chat, stored reply and draft hide issue text that Scout still receives", async () => {
  resetSeqVocabularyCacheForTests();
  const calls: RpcCall[] = [];
  const definition = {
    client_label: "Roof owners",
    audience_summary: "Contractors who just won work",
    settings: { pipeline_settings: { refuse_insolvent: true, match_strictness: "signals_only" }, qualification_rules: { list_spec: { sic_prefixes: ["41"] } } },
    steps: [{ key: "s_award", type: "signal", lane: "buying_moments", client_label: "New contract won", internal: { role: "main" } }],
  };
  const harness = turn("client-surface", calls, { name: "update_draft", input: { sequences: [definition] } }, salesRpc(calls, {
    runnability: runnabilityResult("qualintro-0002.json", false),
    problems: ["no_sic_codes", "unknown_region:Narnia", "The target list has no sector codes, so it cannot start."],
    unknownRegions: ["Narnia"],
  }));
  const result = await harness.run();
  const told = harness.toolResults.at(-1);
  const issues = JSON.stringify(told?.issues ?? []);
  for (const leak of ["no_sic_codes", "unknown_region:Narnia", "Unknown region: Narnia", "The target list has no sector codes, so it cannot start."]) {
    assert.equal(issues.includes(leak), true, leak);
  }
  const statuses = told?.runnability as Array<{ step_key: string; status: string }>;
  assert.equal(statuses.some((step) => step.step_key === "site_work" && step.status === "needs_build"), true);
  const reply = result.body.reply || "";
  const stored = storedAssistantContent(reply, result.body.draft ?? null);
  const chat = visibleText(renderToStaticMarkup(ClientChatSurface({
    reply,
    blocking: result.body.blocking,
    draft: result.body.draft,
  })));
  const draftHtml = visibleText(renderToStaticMarkup(ClientChatSurface({
    reply: "",
    draft: result.body.draft,
  })));
  const storedWords = splitStoredDraft(stored).reply;
  for (const leak of LEAKS) {
    assert.equal(chat.includes(leak), false, leak);
    assert.equal(stored.includes(leak), false, leak);
    assert.equal(storedWords.includes(leak), false, leak);
    assert.equal(draftHtml.includes(leak), false, leak);
  }
  assert.equal(clientSurfaceLeak(chat), false);
  assert.equal(clientSurfaceLeak(storedWords), false);
  assert.equal(clientSurfaceLeak(draftHtml), false);
  assert.equal(/\b[a-z]+_[a-z0-9_]+\b/.test(chat), false);
  assert.equal(/\b[a-z]+_[a-z0-9_]+\b/.test(draftHtml), false);
  assert.equal(/\b[a-z]+_[a-z0-9_]+\b/.test(storedWords), false);
  resetSeqVocabularyCacheForTests();
});

const SOLAR_DRAFT = {
  client_label: "Commercial solar",
  audience_summary: "Warehouses and factories in the South West",
  settings: { pipeline_settings: { refuse_insolvent: true, match_strictness: "signals_only" } },
  steps: [{ key: "m_roof", type: "research", lane: "get_to_know_them", client_label: "Check the roof", internal: { role: "main" } }],
};

test("a bare runnability object does not demand another turn, and the words round is reserved", () => {
  assert.equal(toolNeedsAnotherTurn({ runnability: { submittable: true, blocking_steps: [], warnings: [] } }), false);
  assert.equal(toolNeedsAnotherTurn({ runnability: { steps: [{ step_key: "m_roof", state: "needs_build" }] } }), false);
  assert.equal(toolNeedsAnotherTurn({ notes: ["This step still needs building."] }), false);
  assert.equal(toolNeedsAnotherTurn({ issues: ["no_sic_codes"] }), true);
  assert.equal(toolNeedsAnotherTurn({ error: "Fix before saving: move the contact lookup to after the fit step." }), true);
  assert.equal(roomForToolRound(0, 100_000), true);
  assert.equal(roomForToolRound(80_000, 100_000), false);
  assert.equal(roomForWordsRound(80_000, 100_000), true);
  assert.equal(roomForWordsRound(100_000, 100_000), false);
  assert.equal(modelCallBudget(0, 100_000, false), 45_000);
  assert.equal(modelCallBudget(80_000, 100_000, false), null);
  assert.equal(modelCallBudget(80_000, 100_000, true), 20_000);
  assert.ok((modelCallBudget(0, 100_000, false) || 0) + WORDS_ROUND_MS < 120_000);
  assert.equal(replyAfterDraft("", true), "");
  assert.equal(replyAfterDraft(OPENING_QUESTION, true), "");
  assert.equal(replyAfterDraft("I've kept the roof check.", true), "I've kept the roof check.");
  assert.equal(replyAfterDraft("", false), OPENING_QUESTION);
  assert.equal(replyAfterDraft("", false, true), EMPTY_REPLY);
  assert.equal(replyAfterDraft("", false, true) === OPENING_QUESTION, false);
});

test("same-round text keeps the plain sentence when an issue sentence is cleaned", () => {
  const raw = "That region isn't one I can use, so I've kept Yorkshire. The target list has no sector codes, so it cannot start.";
  const cleaned = guardClientText(withoutUnsavedClaims(stripForClient(raw), false, true)).text;
  assert.match(cleaned, /I've kept Yorkshire/);
  assert.equal(cleaned.includes("target list"), false);
  assert.equal(cleaned.includes("no_sic_codes"), false);
});

test("the words round keeps tools, forbids another call, and returns the model's text", async () => {
  resetSeqVocabularyCacheForTests();
  const calls: RpcCall[] = [];
  let round = 0;
  let matchedId = false;
  let wordsOnly = false;
  const modelReply = "That region isn't one I can use, so I've kept Yorkshire.";
  const result = await runScoutTurn({
    supabase: { schema: () => ({ rpc: salesRpc(calls, { runnability: runnabilityResult("qualintro-0002.json", false) }) }) } as never,
    userId: "draft-follow-up",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async (_url, init) => {
      round += 1;
      const body = JSON.parse(String(init?.body)) as { tools?: unknown; tool_choice?: { type?: string }; messages?: Array<{ content?: unknown }> };
      if (round === 2) {
        wordsOnly = Array.isArray(body.tools) && body.tools.length > 0 && body.tool_choice?.type === "none";
        const last = body.messages?.at(-1);
        if (Array.isArray(last?.content)) {
          matchedId = last.content.some((block) => (block as { type?: string; tool_use_id?: string }).type === "tool_result" && (block as { tool_use_id?: string }).tool_use_id === "toolu_draft");
        }
      }
      if (round === 1) {
        return new Response(JSON.stringify({
          content: [{ type: "tool_use", id: "toolu_draft", name: "update_draft", input: { sequences: [SOLAR_DRAFT] } }],
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: modelReply }] }), { headers: { "content-type": "application/json" } });
    },
    body: { messages: [{ role: "user", content: "Yes, let's go. We are a commercial solar installer in Bristol." }], clientId: "c1", sessionId: "11111111-1111-4111-8111-111111111111" },
  });
  assert.equal(round, 2);
  assert.equal(wordsOnly, true);
  assert.equal(matchedId, true);
  assert.equal(result.body.reply, modelReply);
  assert.equal((result.body.reply || "").includes("Who is your ideal client?"), false);
  const logged = calls.find((item) => item.name === "scout_log_tool_call");
  assert.equal(logged?.args.p_tool, "update_draft");
  assert.equal("p_client_id" in (logged?.args || {}), false);
  assert.equal("p_detail" in (logged?.args || {}), false);
  const detail = logged?.args.p_meta as { issue_count?: number; shown?: boolean; blocking_count?: number };
  assert.equal(typeof detail.issue_count, "number");
  assert.equal(typeof detail.blocking_count, "number");
  assert.equal(JSON.stringify(detail).includes("Commercial solar"), false);
  resetSeqVocabularyCacheForTests();
});

test("the opening question is not saved once a draft is on screen", async () => {
  resetSeqVocabularyCacheForTests();
  const calls: RpcCall[] = [];
  const result = await runScoutTurn({
    supabase: { schema: () => ({ rpc: salesRpc(calls, { runnability: runnabilityResult("qualintro-0002.json", false) }) }) } as never,
    userId: "draft-opening",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async () => {
      const round = calls.filter((item) => item.name === "seq_step_runnability").length;
      if (round === 0) {
        return new Response(JSON.stringify({
          content: [{ type: "tool_use", id: "toolu_open", name: "update_draft", input: { sequences: [SOLAR_DRAFT] } }],
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: OPENING_QUESTION }] }), { headers: { "content-type": "application/json" } });
    },
    body: { messages: [{ role: "user", content: "Yes, let's go. We are a commercial solar installer in Bristol." }], clientId: "c1", sessionId: "11111111-1111-4111-8111-111111111111" },
  });
  assert.equal(result.body.reply, "");
  assert.ok(result.body.draft);
  assert.equal((result.body.reply || "").includes(OPENING_QUESTION), false);
  resetSeqVocabularyCacheForTests();
});

test("a finished job is never left on the homework line", () => {
  assert.equal(shouldSetHomework(true, { status: "running", phase: "homework", reply: "" }), false);
  assert.equal(shouldSetHomework(false, { status: "running", phase: "homework", reply: "" }), true);
  assert.equal(shouldSetHomework(false, { status: "done", phase: "homework", reply: "The draft is updated." }), false);
  assert.equal(jobPollDecision({ status: "done", phase: "homework", reply: "The draft is updated." }), "reply");
  assert.equal(jobPollDecision({ status: "done", phase: "done", reply: "" }), "failed");
  assert.equal(jobPollDecision({ status: "done", phase: "done", reply: "", draft: { name: "Solar" } }), "failed");
  assert.equal(jobPollDecision({ status: "done", phase: "done", reply: "The draft is updated.", draft: { name: "Solar" } }), "reply");
  assert.equal(jobPollDecision({ status: "error", phase: "done", reply: "Scout could not reply just now." }), "failed");
  assert.equal(jobPollDecision({ status: "error", phase: "homework", reply: "Scout could not reply just now." }), "failed");
  assert.equal(jobPollDecision({ status: "error", phase: "done", reply: "Here is the draft." }), "reply");
  assert.equal(jobPollDecision({ status: "running", phase: "homework", reply: "" }), "wait");
  assert.equal(jobPollDecision({ status: "running", phase: "building", reply: "" }), "wait");
});

test("needs-building and waiting steps save and submit, and the result keeps every status", async () => {
  resetSeqVocabularyCacheForTests();
  const name = "qualintro-0004.json";
  const definition = fixture(name);
  const mixed = {
    steps: [
      { step_key: "s_now", state: "runs_now", client_label: "Award won", reason: "This step runs today." },
      { step_key: "s_wait", state: "pending_connect", client_label: "Website check", reason: "This connects on its own." },
      { step_key: "salesperson_in_post", state: "needs_build", client_label: "Salesperson in post", reason: "This step still needs building." },
    ],
  };
  const calls: RpcCall[] = [];
  const harness = turn(name, calls, { name: "submit_sequences", input: { sequences: [definition] } }, salesRpc(calls, {
    runnability: mixed,
    submit: { data: { applied: true }, error: null },
  }));
  const result = await harness.run();
  const told = harness.toolResults.at(-1);
  assert.equal(told?.ok, true);
  assert.equal(told?.submitted, true);
  assert.equal(told?.error, undefined);
  assert.deepEqual((told?.runnability as Array<{ step_key: string; status: string }>).map((step) => ({ step_key: step.step_key, status: step.status })), [
    { step_key: "s_now", status: "runs_now" },
    { step_key: "s_wait", status: "pending_connect" },
    { step_key: "salesperson_in_post", status: "needs_build" },
  ]);
  assert.equal(result.body.handoff, true);
  assert.equal(result.body.blocking, undefined);
  const created = calls.find((item) => item.name === "scout_create_sequence");
  assert.equal(JSON.stringify(created?.args).includes("salesperson_in_post"), true);
  const html = visibleText(renderToStaticMarkup(createElement(Fragment, null,
    createElement(RunnabilityStatusChip, { status: "runs_now" }),
    createElement(RunnabilityStatusChip, { status: "pending_connect" }),
    createElement(RunnabilityStatusChip, { status: "needs_build" }),
  )));
  assert.match(html, /Runs now/);
  assert.match(html, /Waiting to connect/);
  assert.match(html, /Needs building/);
  assert.equal(html.includes("seq_step_not_runnable"), false);
  assert.equal(html.includes("not_connected"), false);
  assert.equal(html.includes("apollo"), false);
  const plan = mapRunnability({
    steps: [
      { step_key: "s_now", state: "runs_now", client_label: "Award won", reason: "This step runs today." },
      { step_key: "s_wait", state: "pending_connect", client_label: "Website check", reason: "This connects on its own." },
      { step_key: "s_build", state: "needs_build", client_label: "Roof check", reason: "apollo is not connected.", needs_build: [{ code: "apollo", source_key: "provider:apollo" }] },
    ],
  });
  assert.equal(staffPlainReason("apollo is not connected."), null);
  assert.equal(staffPlainReason("This connects on its own."), "This connects on its own.");
  const list = visibleText(renderToStaticMarkup(createElement(BuildPlanList, {
    steps: plan,
    heldByStep: { s_build: 14 },
  })));
  assert.match(list, /Steps still to connect or build/);
  assert.equal(list.includes("Runs now"), false);
  assert.equal(list.includes("Award won"), false);
  assert.match(list, /Waiting to connect/);
  assert.match(list, /Needs building/);
  assert.match(list, /This connects on its own/);
  assert.match(list, /14 leads waiting at this step/);
  assert.equal(list.includes("apollo"), false);
  assert.equal(list.includes("provider:apollo"), false);
  assert.equal(list.includes("s_build"), false);
  assert.equal(heldLeadLine(1), "1 lead waiting at this step");
  assert.deepEqual(heldStepsFrom({ by_step: [{ sequence_id: "seq", step_key: "s_build", held_leads: 14, reason: "Waiting until apollo is connected." }] }), [
    { sequenceId: "seq", stepKey: "s_build", heldLeads: 14 },
  ]);
  const missing = await loadVersionBuildPlan({
    schema: () => ({ rpc: async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function sales.admin_version_build_plan" } }) }),
  } as never, "ver-1");
  assert.equal(missing, null);
  const staging = mapRunnability({
    headline: "2 of 4 steps run today (1 by your team); 1 needs building.",
    all_run_now: false,
    pending_connect: 1,
    needs_build: 1,
    summary: { runs_now: 2, your_team: 1, pending_connect: 1, needs_build: 1 },
    contact_order_ok: true,
    steps: [
      { step_key: "s_award", step_type: "signal", client_label: "New contract won", state: "runs_now", runs_now: true, pending_connect: false, handled_by: "engine", reason: "This step runs today." },
      { step_key: "s_team", step_type: "assign_bdm", client_label: "Pass it to the team", handled_by: "your_team", runs_now: true },
      { step_key: "s_wait", step_type: "research", client_label: "Website check", state: "pending_connect", runs_now: false, pending_connect: true, handled_by: "engine", reason: "This connects on its own." },
      { step_key: "s_build", step_type: "signal", client_label: "Roof check", state: "needs_build", runs_now: false, pending_connect: false, handled_by: "nobody", needs_build: [{ source_kind: "provider", code: "apollo", source_key: "provider:apollo" }], reason: "This step still needs building." },
    ],
  });
  assert.equal(staging.length, 4);
  assert.equal(staging.find((step) => step.step_key === "s_team")?.status, "runs_now");
  assert.equal(staging.find((step) => step.step_key === "s_team")?.team, true);
  assert.equal(staging.find((step) => step.step_key === "s_team")?.reason, "");
  const teamChip = visibleText(renderToStaticMarkup(createElement(RunnabilityStatusChip, { status: "runs_now", team: true })));
  assert.match(teamChip, /Handled by our team/);
  assert.equal(teamChip.includes("Runs now"), false);
  assert.equal(staffPlainReason("No engine step runs this. Your team carries it out."), null);
  const gaps = stepsStillToConnect([
    { step_key: "s_hire", status: "needs_build", client_label: "Hiring", reason: "" },
    { step_key: "s_ins", status: "needs_build", client_label: "Company in insolvency", reason: "" },
    { step_key: "s_team", status: "runs_now", client_label: "Assign to a BDM", reason: "No engine step runs this. Your team carries it out.", team: true },
  ]);
  assert.deepEqual(gaps.map((step) => step.client_label), ["Hiring", "Company in insolvency"]);
  assert.equal(gaps.every((step) => step.reason === "We need to build this source before it runs."), true);
  const hiring = visibleText(renderToStaticMarkup(createElement(BuildPlanList, {
    steps: [
      { step_key: "s_hire", status: "needs_build", client_label: "Hiring", reason: "step_needs_build" },
      { step_key: "s_ins", status: "needs_build", client_label: "Company in insolvency", reason: "" },
    ],
  })));
  assert.match(hiring, /Hiring/);
  assert.match(hiring, /Company in insolvency/);
  assert.match(hiring, /We need to build this source before it runs/);
  const spend = spendRuleLines({
    warnings: [{ code: "contact_before_fit", level: "spend_rule", message: "g_contacts (find_contacts, reach_out) is before the fit step.", step_key: "g_contacts" }],
    steps: [{ step_key: "g_contacts", step_type: "find_contacts", lane: "reach_out", client_label: "Find the right person" }],
  });
  assert.deepEqual(spend, ["Fix before saving: Find the right person (Find contacts, Reach out) is before the fit step."]);
  assert.equal(spend.join(" ").includes("g_contacts"), false);
  assert.equal(spend.join(" ").includes("find_contacts"), false);
  assert.equal(spend.join(" ").includes("reach_out"), false);
  assert.equal(staging.find((step) => step.step_key === "s_wait")?.status, "pending_connect");
  assert.equal(staging.find((step) => step.step_key === "s_build")?.status, "needs_build");
  assert.equal(staging.find((step) => step.step_key === "s_award")?.status, "runs_now");
  resetSeqVocabularyCacheForTests();
});

test("an empty opening still gets a words round before the fallback question", async () => {
  resetSeqVocabularyCacheForTests();
  let round = 0;
  let wordsChoice = false;
  const result = await runScoutTurn({
    supabase: { schema: () => ({ rpc: salesRpc([], { runnability: "missing" }) }) } as never,
    userId: "opening-words",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async (_url, init) => {
      round += 1;
      const body = JSON.parse(String(init?.body)) as { tool_choice?: { type?: string }; tools?: unknown };
      if (round === 2) wordsChoice = body.tool_choice?.type === "none" && Array.isArray(body.tools) && body.tools.length > 0;
      if (round === 1) return new Response(JSON.stringify({ content: [{ type: "text", text: "" }] }), { headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ content: [{ type: "text", text: "You fit commercial roofs in the south west." }] }), { headers: { "content-type": "application/json" } });
    },
    body: { messages: [{ role: "user", content: "We install commercial solar in Bristol." }], clientId: "c1", sessionId: "11111111-1111-4111-8111-111111111111" },
  });
  assert.equal(round, 2);
  assert.equal(wordsChoice, true);
  assert.equal(result.body.reply, "You fit commercial roofs in the south west.");
  assert.equal((result.body.reply || "").includes(OPENING_QUESTION), false);
  resetSeqVocabularyCacheForTests();
});

test("a hung tool returns inside the deadline", async () => {
  let t = 1_000_000;
  const deadline = t + 100_000;
  const start = Date.now();
  let sawTimeout = false;
  const reply = await completeScout({
    provider: "anthropic",
    apiKey: "test",
    model: "claude-fable-5-2",
    system: "sys",
    messages: [{ role: "user", content: "draft it" }],
    deadlineAt: deadline,
    clock: () => t,
    tools: [{ name: "search_signals", input_schema: { type: "object" } }],
    onTool: () => new Promise(() => undefined),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { tool_choice?: { type?: string }; messages?: unknown };
      if (JSON.stringify(body.messages ?? "").includes("timed_out")) sawTimeout = true;
      if (body.tool_choice?.type === "none") {
        return new Response(JSON.stringify({ content: [{ type: "text", text: "I can carry on from here." }] }), { headers: { "content-type": "application/json" } });
      }
      t = deadline - 8_000 - 20;
      return new Response(JSON.stringify({
        content: [{ type: "tool_use", id: "toolu_hang", name: "search_signals", input: { query: "roofs" } }],
      }), { headers: { "content-type": "application/json" } });
    },
  });
  assert.ok(Date.now() - start < 5_000);
  assert.equal(sawTimeout, true);
  assert.equal(reply, "I can carry on from here.");
  assert.equal(reply.includes(OPENING_QUESTION), false);
});

test("a tool round that will not fit still gets a words round when eight seconds remain", async () => {
  let t = 0;
  let words = false;
  const reply = await completeScout({
    provider: "anthropic",
    apiKey: "test",
    model: "claude-fable-5-2",
    system: "sys",
    messages: [{ role: "user", content: "draft it" }],
    deadlineAt: 100_000,
    clock: () => t,
    tools: [{ name: "search_signals", input_schema: { type: "object" } }],
    onTool: async () => {
      t = 90_000;
      return { ok: true };
    },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { tool_choice?: { type?: string } };
      if (body.tool_choice?.type === "none") {
        words = true;
        return new Response(JSON.stringify({ content: [{ type: "text", text: "Here is the shape of it." }], stop_reason: "end_turn", usage: { output_tokens: 8 } }), { headers: { "content-type": "application/json" } });
      }
      t = 20_000;
      return new Response(JSON.stringify({
        content: [{ type: "tool_use", id: "toolu_1", name: "search_signals", input: { query: "roofs" } }],
        stop_reason: "tool_use",
        usage: { output_tokens: 20 },
      }), { headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(words, true);
  assert.equal(reply, "Here is the shape of it.");
  assert.equal(reply.includes(OPENING_QUESTION), false);
});

test("an aborted tool round is logged with elapsed time", async () => {
  const lines: string[] = [];
  const original = console.info;
  console.info = ((line?: unknown) => {
    if (typeof line === "string") lines.push(line);
  }) as typeof console.info;
  try {
    let round = 0;
    await completeScout({
      provider: "anthropic",
      apiKey: "test",
      model: "claude-fable-5-2",
      system: "sys",
      messages: [{ role: "user", content: "draft it" }],
      deadlineAt: Date.now() + 100_000,
      limits: { toolMs: 40, idleMs: 40 },
      tools: [{ name: "update_draft", input_schema: { type: "object" } }],
      fetchImpl: (_url, init) => {
        round += 1;
        const body = JSON.parse(String(init?.body)) as { tool_choice?: { type?: string } };
        if (round > 1 || body.tool_choice?.type === "none") {
          return Promise.resolve(new Response(JSON.stringify({ content: [{ type: "text", text: "I can draft that." }], stop_reason: "end_turn", usage: { output_tokens: 4 } }), { headers: { "content-type": "application/json" } }));
        }
        return new Promise((_resolve, reject) => {
          const fail = () => {
            const err = new Error("This operation was aborted");
            err.name = "AbortError";
            reject(err);
          };
          if (init?.signal?.aborted) fail();
          else init?.signal?.addEventListener("abort", fail, { once: true });
        });
      },
    });
  } finally {
    console.info = original;
  }
  const logged = lines.flatMap((line) => {
    try {
      return [JSON.parse(line) as { event?: string; aborted?: Array<{ aborted?: boolean; elapsed?: number }> }];
    } catch {
      return [];
    }
  }).find((row) => row.event === "scout_model");
  assert.equal(logged?.aborted?.[0]?.aborted, true);
  assert.equal(typeof logged?.aborted?.[0]?.elapsed, "number");
});

test("an empty model turn is not stored as the opening question", async () => {
  assert.equal(replyAfterDraft("", false, true), EMPTY_REPLY);
  assert.equal(replyAfterDraft("", false, true).includes(OPENING_QUESTION), false);
  assert.equal(shouldPersistAssistantReply([{ role: "user", content: "draft it" }], TIME_CAP_REPLY), false);
  assert.equal(shouldPersistAssistantReply([{ role: "user", content: "draft it" }], EMPTY_REPLY), false);
  assert.equal(isFailedReply(TIME_CAP_REPLY), true);
  assert.equal(isFailedReply(EMPTY_REPLY), true);
  assert.equal(jobPollDecision({ status: "done", reply: TIME_CAP_REPLY }), "failed");
  assert.equal(jobPollDecision({ status: "done", reply: EMPTY_REPLY }), "failed");
  resetSeqVocabularyCacheForTests();
  const result = await runScoutTurn({
    supabase: { schema: () => ({ rpc: salesRpc([], { runnability: "missing" }) }) } as never,
    userId: "empty-stand-in",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async () => new Response(JSON.stringify({ content: [{ type: "text", text: "" }] }), { headers: { "content-type": "application/json" } }),
    body: { messages: [{ role: "user", content: "draft it" }], clientId: "c1", sessionId: "11111111-1111-4111-8111-111111111111" },
  });
  assert.equal(result.body.reply, EMPTY_REPLY);
  assert.equal((result.body.reply || "").includes(OPENING_QUESTION), false);
  resetSeqVocabularyCacheForTests();
});

test("an unknown area stays out of the draft the tool shows", async () => {
  resetSeqVocabularyCacheForTests();
  const calls: RpcCall[] = [];
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const store = new Map<string, unknown>();
  const memory = homeworkMemoryFrom({
    async get(key) { return store.get(key) ?? null; },
    async set(key, value) { store.set(key, value); },
  });
  await memory.remember("narnia-tool", sessionId, {
    domain: "",
    industryKey: "",
    shortlist: [],
    facts: [],
    searches: 0,
    listSpec: { sic_prefixes: ["4120"], regions: ["Yorkshire"] },
  });
  let round = 0;
  const base = salesRpc(calls, { runnability: "missing" });
  const result = await runScoutTurn({
    supabase: {
      schema: () => ({
        rpc: async (name: string, args: Record<string, unknown> = {}) => {
          if (name === "list_spec_validate") {
            calls.push({ name, args });
            const regions = Array.isArray((args.p_spec as { regions?: unknown })?.regions) ? (args.p_spec as { regions: string[] }).regions : [];
            return { data: { usable: true, problems: [], unknown_regions: regions.filter((region) => region.toLowerCase() === "narnia") }, error: null };
          }
          return base(name, args);
        },
      }),
    } as never,
    userId: "narnia-tool",
    skipRateLimit: true,
    homeworkMemory: memory,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async () => {
      round += 1;
      if (round === 1) {
        return new Response(JSON.stringify({
          content: [{
            type: "tool_use",
            id: "toolu_area",
            name: "update_draft",
            input: {
              client_label: "Roofs",
              audience_summary: "Roofing firms in Narnia",
              settings: {
                start_mode: "audience_led",
                watchlist_action: "wait_for_signal",
                pipeline_settings: { refuse_insolvent: false, match_strictness: "open" },
                qualification_rules: { list_spec: { sic_prefixes: ["4120"], regions: ["Narnia"] } },
              },
              steps: [{
                key: "w1",
                type: "watchlist",
                lane: "buying_moments",
                client_label: "Who we watch",
                client_settings: { summary: "Firms in Narnia" },
                internal: { audience: { description: "Narnia roofers", regions: ["Narnia"] } },
              }],
            },
          }],
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "I've kept Yorkshire." }] }), { headers: { "content-type": "application/json" } });
    },
    body: { messages: [{ role: "user", content: "Cover Narnia." }], clientId: "c1", sessionId },
  });
  assert.equal(result.body.draft?.audience.includes("Narnia"), false);
  assert.match(result.body.draft?.audience || "", /Yorkshire/);
  const kept = await memory.recall("narnia-tool", sessionId);
  assert.deepEqual(kept?.listSpec?.regions, ["Yorkshire"]);
  resetSeqVocabularyCacheForTests();
});

test("an update with only an invalid area keeps the rest of the draft and Yorkshire", async () => {
  resetSeqVocabularyCacheForTests();
  const calls: RpcCall[] = [];
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const store = new Map<string, unknown>();
  const memory = homeworkMemoryFrom({
    async get(key) { return store.get(key) ?? null; },
    async set(key, value) { store.set(key, value); },
  });
  const stored = {
    client_label: "Solar roofs",
    audience_summary: "Roofing firms in Yorkshire",
    settings: {
      start_mode: "event_led",
      pipeline_settings: { refuse_insolvent: true, match_strictness: "open", daily_intake_limit: 50 },
      qualification_rules: { list_spec: { sic_prefixes: ["4120"], regions: ["Yorkshire"] } },
    },
    steps: [
      { key: "s_award", type: "signal", lane: "buying_moments", role: "main", client_label: "New contract won" },
      { key: "s_hire", type: "signal", lane: "buying_moments", role: "confirming", client_label: "Hiring a buyer" },
    ],
  };
  await memory.remember("narnia-patch", sessionId, {
    domain: "",
    industryKey: "",
    shortlist: [],
    facts: [],
    searches: 0,
    listSpec: { sic_prefixes: ["4120"], regions: ["Yorkshire"] },
    sequence: stored,
  });
  let round = 0;
  const base = salesRpc(calls, { runnability: "missing" });
  const result = await runScoutTurn({
    supabase: {
      schema: () => ({
        rpc: async (name: string, args: Record<string, unknown> = {}) => {
          if (name === "list_spec_validate") {
            calls.push({ name, args });
            const regions = Array.isArray((args.p_spec as { regions?: unknown })?.regions) ? (args.p_spec as { regions: string[] }).regions : [];
            return { data: { usable: true, problems: [], unknown_regions: regions.filter((region) => region.toLowerCase() === "narnia") }, error: null };
          }
          return base(name, args);
        },
      }),
    } as never,
    userId: "narnia-patch",
    skipRateLimit: true,
    homeworkMemory: memory,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async () => {
      round += 1;
      if (round === 1) {
        return new Response(JSON.stringify({
          content: [{
            type: "tool_use",
            id: "toolu_area",
            name: "update_draft",
            input: { settings: { qualification_rules: { list_spec: { regions: ["Narnia"] } } } },
          }],
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "I've kept Yorkshire." }] }), { headers: { "content-type": "application/json" } });
    },
    body: { messages: [{ role: "user", content: "Cover Narnia." }], clientId: "c1", sessionId },
  });
  assert.equal(result.body.draft?.name, "Solar roofs");
  assert.match(result.body.draft?.audience || "", /Yorkshire/);
  assert.equal((result.body.draft?.audience || "").includes("Narnia"), false);
  const labels = (result.body.draft?.steps || []).map((step) => step.label);
  assert.equal(labels.includes("New contract won"), true);
  assert.equal(labels.includes("Hiring a buyer"), true);
  const kept = await memory.recall("narnia-patch", sessionId);
  assert.deepEqual(kept?.listSpec?.regions, ["Yorkshire"]);
  assert.equal(kept?.sequence?.client_label, "Solar roofs");
  const keptSteps = Array.isArray(kept?.sequence?.steps) ? kept.sequence.steps as Array<{ client_label?: string }> : [];
  assert.equal(keptSteps.some((step) => step.client_label === "New contract won"), true);
  assert.equal(keptSteps.some((step) => step.client_label === "Hiring a buyer"), true);
  resetSeqVocabularyCacheForTests();
});

test("draft it calls update_draft when no draft exists", async () => {
  resetSeqVocabularyCacheForTests();
  let forced = false;
  let drafted = false;
  const result = await runScoutTurn({
    supabase: { schema: () => ({ rpc: salesRpc([], { runnability: "missing" }) }) } as never,
    userId: "draft-it",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { tool_choice?: { type?: string; name?: string }; messages?: unknown };
      assert.equal(body.tool_choice?.type === "tool" || body.tool_choice?.type === "any", false);
      if (!drafted && JSON.stringify(body.messages ?? "").includes("Call update_draft")) {
        drafted = true;
        forced = true;
        return new Response(JSON.stringify({
          content: [{
            type: "tool_use",
            id: "toolu_draft",
            name: "update_draft",
            input: {
              client_label: "Solar roofs",
              audience_summary: "Roofing firms in Yorkshire",
              settings: {
                start_mode: "event_led",
                pipeline_settings: { refuse_insolvent: false, match_strictness: "open" },
                qualification_rules: { list_spec: { sic_prefixes: ["4120"], regions: ["Yorkshire"] } },
              },
              steps: [{ key: "s_award", type: "signal", lane: "buying_moments", role: "main", client_label: "New contract won" }],
            },
          }],
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "The draft is on screen." }] }), { headers: { "content-type": "application/json" } });
    },
    body: { messages: [{ role: "user", content: "draft it" }], clientId: "c1", sessionId: "11111111-1111-4111-8111-111111111111" },
  });
  assert.equal(forced, true);
  assert.equal(result.body.draft?.name, "Solar roofs");
  assert.equal((result.body.reply || "").includes("coming"), false);
  resetSeqVocabularyCacheForTests();
});

test("an empty words round is not the time-cap line", async () => {
  let sawWords = false;
  let retryKeptSignature = false;
  const reply = await completeScout({
    provider: "anthropic",
    apiKey: "test",
    model: "claude-fable-5-2",
    system: "sys",
    messages: [{ role: "user", content: "Hello" }],
    deadlineAt: Date.now() + 90_000,
    tools: [{ name: "search_signals", input_schema: { type: "object" } }],
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        tool_choice?: { type?: string };
        thinking?: { type?: string };
        output_config?: { effort?: string };
        max_tokens?: number;
        messages?: unknown;
      };
      if (body.tool_choice?.type === "none") {
        sawWords = true;
        assert.deepEqual((body as { thinking?: { block_binding?: { prefix_mismatch_behavior?: string } } }).thinking?.block_binding, { prefix_mismatch_behavior: "drop_block" });
        assert.equal(body.tool_choice?.type, "none");
        assert.equal(body.output_config?.effort, "low");
        assert.equal(body.max_tokens, 4096);
        assert.equal(JSON.stringify(body).includes("\"type\":\"tool\""), false);
        assert.equal(JSON.stringify(body).includes("\"type\":\"any\""), false);
        const encoded = JSON.stringify(body.messages ?? []);
        if (encoded.includes("plain text") || encoded.includes("two or three sentences")) {
          retryKeptSignature = encoded.includes("sig-words");
          return new Response(JSON.stringify({ content: [{ type: "text", text: "" }], stop_reason: "end_turn" }), { headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({ content: [{ type: "thinking", thinking: "still thinking", signature: "sig-words" }], stop_reason: "end_turn" }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "" }], stop_reason: "end_turn" }), { headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(sawWords, true);
  assert.equal(retryKeptSignature, true);
  assert.equal(reply, EMPTY_REPLY);
});

test("a real deadline still uses the time-cap line", async () => {
  const reply = await completeScout({
    provider: "anthropic",
    apiKey: "test",
    model: "claude-fable-5-2",
    system: "sys",
    messages: [{ role: "user", content: "Hello" }],
    deadlineAt: Date.now() - 1,
    fetchImpl: async () => new Response("no", { status: 500 }),
  });
  assert.equal(reply, TIME_CAP_REPLY);
});

test("a text-less tool round can call another tool while time remains", async () => {
  let secondChoice: string | undefined;
  let round = 0;
  const reply = await completeScout({
    provider: "anthropic",
    apiKey: "test",
    model: "claude-fable-5-2",
    system: "sys",
    messages: [{ role: "user", content: "Find the firms, then draft it." }],
    deadlineAt: Date.now() + 100_000,
    tools: [
      { name: "search_signals", input_schema: { type: "object" } },
      { name: "update_draft", input_schema: { type: "object" } },
    ],
    onTool: async () => ({ ok: true }),
    fetchImpl: async (_url, init) => {
      round += 1;
      const body = JSON.parse(String(init?.body)) as { tool_choice?: { type?: string } };
      if (round === 2) secondChoice = body.tool_choice?.type;
      if (round === 1) {
        return new Response(JSON.stringify({
          content: [{ type: "tool_use", id: "toolu_search", name: "search_signals", input: { query: "roofs" } }],
          stop_reason: "tool_use",
        }), { headers: { "content-type": "application/json" } });
      }
      if (round === 2) {
        return new Response(JSON.stringify({
          content: [{ type: "tool_use", id: "toolu_draft", name: "update_draft", input: { client_label: "Roofs" } }],
          stop_reason: "tool_use",
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "Here is the draft." }] }), { headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(secondChoice, undefined);
  assert.equal(reply, "Here is the draft.");
});

test("a tool round keeps the signed prefix of the opening user message", async () => {
  const bodies: Array<{ messages: unknown[] }> = [];
  const thinking = { type: "thinking", thinking: "draft it", signature: "sig-bound-to-prefix" };
  const tool = { type: "tool_use", id: "toolu_draft", name: "update_draft", input: { client_label: "Care" } };
  const strip = (value: unknown) => JSON.parse(JSON.stringify(value, (key, item) => (key === "cache_control" ? undefined : item))) as unknown;
  await completeScout({
    provider: "anthropic",
    apiKey: "test",
    model: "claude-opus-5-5",
    system: { static: "playbook", turn: "TODAY: Sunday" },
    messages: [{ role: "user", content: "Quick check, just say hello back." }],
    deadlineAt: Date.now() + 100_000,
    tools: [{ name: "update_draft", input_schema: { type: "object" } }],
    onTool: async () => ({ ok: true, shown: true }),
    fetchImpl: async (_url, init) => {
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers["anthropic-beta"], "thinking-binding-controls-2026-08-01");
      const body = JSON.parse(String(init?.body)) as {
        messages: unknown[];
        thinking?: { type?: string; block_binding?: { prefix_mismatch_behavior?: string } };
      };
      bodies.push(body);
      assert.equal(body.thinking?.type, "adaptive");
      assert.equal(body.thinking?.block_binding?.prefix_mismatch_behavior, "drop_block");
      if (bodies.length === 1) {
        return new Response(JSON.stringify({ content: [thinking, tool], stop_reason: "tool_use" }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "Hello." }], stop_reason: "end_turn" }), { headers: { "content-type": "application/json" } });
    },
  });
  const round2 = bodies[1].messages;
  const assistantAt = round2.findIndex((message) => (message as { role?: string }).role === "assistant");
  assert.ok(assistantAt > 0);
  assert.deepEqual(strip(round2.slice(0, assistantAt)), strip(bodies[0].messages));
  const assistant = round2[assistantAt] as { content: unknown[] };
  assert.deepEqual(assistant.content[0], thinking);
  assert.equal(JSON.stringify(round2[round2.length - 1]).includes("TODAY: Sunday"), false);
  assert.equal(JSON.stringify(round2[0]).includes("TODAY: Sunday"), true);
  const lastBlocks = (round2[round2.length - 1] as { content: Array<{ cache_control?: { type?: string } }> }).content;
  assert.equal(lastBlocks[lastBlocks.length - 1].cache_control?.type, "ephemeral");
});

test("update_draft with no text still gets a reply after an empty end_turn", async () => {
  const choices: Array<string | undefined> = [];
  let blanks = 0;
  const reply = await completeScout({
    provider: "anthropic",
    apiKey: "test",
    model: "claude-opus-5-5",
    system: "sys",
    messages: [{ role: "user", content: "Yes, sort that" }],
    deadlineAt: Date.now() + 100_000,
    tools: [{ name: "update_draft", input_schema: { type: "object" } }],
    onTool: async () => ({ ok: true, shown: true, issues: ["One feed is still being set up."] }),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { tool_choice?: { type?: string }; messages?: unknown };
      choices.push(body.tool_choice?.type);
      const encoded = JSON.stringify(body.messages ?? []);
      if (encoded.includes('"text":" "') || encoded.includes('"text":""')) blanks += 1;
      if (choices.length === 1) {
        return new Response(JSON.stringify({
          content: [
            { type: "text", text: " " },
            { type: "tool_use", id: "toolu_draft", name: "update_draft", input: { client_label: "Care homes" } },
          ],
          stop_reason: "tool_use",
        }), { headers: { "content-type": "application/json" } });
      }
      if (choices.length === 2) {
        return new Response(JSON.stringify({ content: [], stop_reason: "end_turn" }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "I've updated the draft." }], stop_reason: "end_turn" }), { headers: { "content-type": "application/json" } });
    },
  });
  assert.ok(blanks >= 1);
  assert.equal(choices[1], "none");
  assert.equal(choices[2], "none");
  assert.equal(reply, "I've updated the draft.");
});

test("a rejected follow-up after update_draft still gets one text round", async () => {
  let calls = 0;
  const reply = await completeScout({
    provider: "anthropic",
    apiKey: "test",
    model: "claude-opus-5-5",
    system: "sys",
    messages: [{ role: "user", content: "please submit, and fix the order yourself" }],
    deadlineAt: Date.now() + 100_000,
    tools: [{ name: "update_draft", input_schema: { type: "object" } }],
    onTool: async () => ({ ok: true, shown: true }),
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({
          content: [{ type: "tool_use", id: "toolu_draft", name: "update_draft", input: { client_label: "Care homes" } }],
          stop_reason: "tool_use",
        }), { headers: { "content-type": "application/json" } });
      }
      if (calls === 2) {
        return new Response(JSON.stringify({
          type: "error",
          error: { type: "invalid_request_error", message: "text content blocks must be non-empty" },
        }), { status: 400, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "I've updated the draft." }], stop_reason: "end_turn" }), { headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(calls, 3);
  assert.equal(reply, "I've updated the draft.");
});

test("a search cap keeps the same tools and returns the thinking block unchanged", async () => {
  const lists: string[][] = [];
  let signature = "";
  await completeScout({
    provider: "anthropic",
    apiKey: "test",
    model: "claude-fable-5-2",
    system: "sys",
    messages: [{ role: "user", content: "Find roofs" }],
    deadlineAt: Date.now() + 100_000,
    tools: [
      { name: "search_signals", input_schema: { type: "object" } },
      { name: "update_draft", input_schema: { type: "object" } },
    ],
    onTool: async () => ({ ok: false, error: "search limit reached" }),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        tools?: Array<{ name?: string }>;
        tool_choice?: { type?: string };
        messages?: Array<{ role?: string; content?: Array<{ type?: string; signature?: string }> }>;
      };
      lists.push((body.tools ?? []).map((tool) => tool.name || ""));
      const assistant = (body.messages ?? []).find((item) => item.role === "assistant");
      const thinking = assistant?.content?.find((block) => block.type === "thinking");
      if (thinking?.signature) signature = thinking.signature;
      if (lists.length === 1) {
        return new Response(JSON.stringify({
          content: [
            { type: "thinking", thinking: "look up roofs", signature: "sig-keep" },
            { type: "tool_use", id: "toolu_search", name: "search_signals", input: { query: "roofs" } },
          ],
          stop_reason: "tool_use",
        }), { headers: { "content-type": "application/json" } });
      }
      if (body.tool_choice?.type === "none") {
        return new Response(JSON.stringify({ content: [{ type: "text", text: "I can carry on from here." }] }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "I can carry on from here." }] }), { headers: { "content-type": "application/json" } });
    },
  });
  assert.deepEqual(lists[0], ["search_signals", "update_draft"]);
  assert.deepEqual(lists[1], lists[0]);
  assert.equal(signature, "sig-keep");
});

test("a draft nudge drops a blank assistant text block", async () => {
  let nudge = "";
  let nudged = false;
  await completeScout({
    provider: "anthropic",
    apiKey: "test",
    model: "claude-fable-5-2",
    system: "sys",
    messages: [{ role: "user", content: "draft it" }],
    deadlineAt: Date.now() + 60_000,
    requireTool: "update_draft",
    tools: [{ name: "update_draft", input_schema: { type: "object" } }],
    onTool: async () => ({ ok: true }),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { messages?: unknown; tool_choice?: { type?: string } };
      const encoded = JSON.stringify(body.messages ?? "");
      if (!nudged && encoded.includes("Call update_draft")) {
        nudged = true;
        nudge = encoded;
        return new Response(JSON.stringify({
          content: [{ type: "tool_use", id: "toolu_draft", name: "update_draft", input: { client_label: "Roofs" } }],
        }), { headers: { "content-type": "application/json" } });
      }
      if (body.tool_choice?.type === "none" || nudged) {
        return new Response(JSON.stringify({ content: [{ type: "text", text: "The draft is on screen." }] }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: " " }] }), { headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(nudged, true);
  assert.equal(nudge.includes('"text":" "'), false);
  assert.equal(nudge.includes('"text":""'), false);
});

test("a provider usage limit is logged as provider_limit", async () => {
  const lines: string[] = [];
  const original = console.info;
  console.info = ((line?: unknown) => {
    if (typeof line === "string") lines.push(line);
  }) as typeof console.info;
  try {
    await assert.rejects(() => completeScout({
      provider: "anthropic",
      apiKey: "test",
      model: "claude-fable-5-2",
      system: "sys",
      messages: [{ role: "user", content: "Hello" }],
      fetchImpl: async () => new Response(JSON.stringify({
        type: "error",
        error: { type: "invalid_request_error", message: "You have reached your workspace usage limits." },
      }), { status: 400, headers: { "content-type": "application/json" } }),
    }), (err: unknown) => err instanceof Error && err.message === "Scout could not reply just now.");
  } finally {
    console.info = original;
  }
  const logged = lines.flatMap((line) => {
    try {
      return [JSON.parse(line) as { event?: string; finish?: string }];
    } catch {
      return [];
    }
  }).find((row) => row.event === "scout_model");
  assert.equal(logged?.finish, "provider_limit");
});

test("a cancelled job does not start the next tool", async () => {
  let called = false;
  await completeScout({
    provider: "anthropic",
    apiKey: "test",
    model: "claude-fable-5-2",
    system: "sys",
    messages: [{ role: "user", content: "Hello" }],
    deadlineAt: Date.now() + 100_000,
    tools: [{ name: "search_signals", input_schema: { type: "object" } }],
    cancelled: async () => true,
    onTool: async () => {
      called = true;
      return { ok: true };
    },
    fetchImpl: async () => new Response(JSON.stringify({
      content: [{ type: "tool_use", id: "toolu_search", name: "search_signals", input: { query: "roofs" } }],
      stop_reason: "tool_use",
    }), { headers: { "content-type": "application/json" } }),
  });
  assert.equal(called, false);
});
