import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StaffRunnabilityNotice } from "@/components/admin/runnability-notice";
import { ClientChatSurface } from "@/components/sequences/scout-chat";
import { jobKey, readScoutJob, scoutJobResponse, storedAssistantContent } from "@/lib/scout/jobs";
import { isFailedReply } from "@/lib/scout/recover";
import { roomForToolRound, roomForWordsRound, toolNeedsAnotherTurn } from "@/lib/scout/llm";
import { runScoutTurn } from "@/lib/scout/turn";
import { jobPollDecision, shouldSetHomework } from "@/lib/scout/v2/playbook";
import { withoutUnsavedClaims } from "@/lib/scout/tool";
import { stripForClient } from "@/lib/scout/redact";
import { splitStoredDraft } from "@/lib/scout/v2/draft";
import { clientSurfaceLeak, guardClientText } from "@/lib/scout/v2/guard";
import { plainRpcStrings } from "@/lib/scout/v2/rpc-notices";
import { blockingMessageFromSubmit, CLIENT_RUNNABILITY_LINE, issuesFromRunnability, staffRunnabilityText } from "@/lib/scout/v2/runnability";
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
      signal: { has_engine_hook: true, handled_by: "engine", needs_source: true, runnable_now: false, reason: "The signal switch is off." },
      assign_bdm: { has_engine_hook: false, handled_by: "your_team", needs_source: false, runnable_now: true, reason: "Your team handles this step." },
    },
  });
  assert.equal(withField?.step_type_runnability?.signal.has_engine_hook, true);
  assert.equal(withField?.step_type_runnability?.signal.needs_source, true);
  assert.equal(withField?.step_type_runnability?.signal.runnable_now, false);
  assert.equal(withField?.step_type_runnability?.signal.reason, "The signal switch is off.");
  assert.equal(withField?.step_type_runnability?.assign_bdm.handled_by, "your_team");
  assert.equal(withField?.step_type_runnability?.assign_bdm.runnable_now, true);
  const clause = stepTypeRunnabilityClause(withField || fallbackVocabulary());
  assert.match(clause, /step_type_runnability/);
  assert.match(clause, /runnable_now false/);
  const tools = buildV2Tools(withField || fallbackVocabulary());
  assert.match(String(tools.find((tool) => tool.name === "update_draft")?.description), /step_type_runnability/);
  const without = vocabularyFromPayload({ step_types: ["signal"] });
  assert.equal(without?.step_type_runnability, undefined);
  assert.equal(stepTypeRunnabilityClause(without || fallbackVocabulary()), "");
  assert.equal(stepTypeRunnabilityClause(fallbackVocabulary()), "");
  assert.equal(String(buildV2Tools().find((tool) => tool.name === "submit_sequences")?.description).includes("step_type_runnability"), false);
});

test("a PT422 submit names each blocking step and keeps the engine reason", () => {
  const error = submitRefusal("qualintro-0002.json");
  const shown = blockingMessageFromSubmit(error);
  assert.ok(shown);
  assert.equal(shown?.startsWith(error.message), true);
  assert.match(shown || "", new RegExp(SITE_WORK_REASON));
  assert.match(shown || "", new RegExp(SITE_CHECK_REASON));
  assert.match(shown || "", /site_work/);
  assert.match(shown || "", /site_check/);
  assert.equal(blockingMessageFromSubmit({ code: "22023", message: "Something else." }), null);
  assert.equal(isFailedReply(shown || ""), false);
  const issues = issuesFromRunnability(runnabilityResult("qualintro-0002.json", false));
  assert.equal(issues.includes(SITE_WORK_MESSAGE), true);
  assert.equal(issues.includes(SITE_CHECK_MESSAGE), true);
  assert.match(issues.join(" "), /internal\.optional = true/);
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

test("the client job keeps the plain submit line and not the engine text", async () => {
  const shown = scoutJobResponse({
    userId: "qual-user",
    status: "done",
    phase: "done",
    reply: "I can change that.",
    blocking: CLIENT_RUNNABILITY_LINE,
  });
  assert.equal(shown.blocking, CLIENT_RUNNABILITY_LINE);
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
    blocking: CLIENT_RUNNABILITY_LINE,
  });
  const read = await readScoutJob(store, "qual-user", "job-1");
  assert.equal(read?.blocking, CLIENT_RUNNABILITY_LINE);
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
    const issues = told?.issues as string[];
    for (const warning of documentedWarnings(name)) {
      assert.equal(issues.includes(warning.message), true);
      assert.equal(JSON.stringify(result.body.reply || "").includes(warning.message), false);
      assert.equal(JSON.stringify(result.body.draft || {}).includes(warning.message), false);
    }
    assert.equal("notices" in result.body, false);
    const run = told?.runnability as { blocking_steps?: Array<{ step_key: string; reason: string }> };
    assert.deepEqual(run.blocking_steps?.map((step) => step.step_key), documentedSteps(name).map((step) => step.step_key));
    assert.equal(run.blocking_steps?.[0]?.reason, documentedSteps(name)[0]?.reason);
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
  const engine = blockingMessageFromSubmit(refusal);
  assert.equal(told?.error, engine);
  assert.match(String(told?.error), /seq_step_not_runnable/);
  assert.match(String(told?.error), /salesperson_in_post/);
  assert.match(String(told?.error), new RegExp(SALESPERSON_REASON));
  assert.equal(refusedResult.body.blocking, CLIENT_RUNNABILITY_LINE);
  assert.equal(refusedResult.body.handoff, false);
  assert.equal((refusedResult.body.reply || "").includes(GENERIC), false);
  assert.equal((refusedResult.body.blocking || "").includes("seq_step_not_runnable"), false);
  assert.equal((refusedResult.body.blocking || "").includes("salesperson_in_post"), false);
  assert.equal(staffRunnabilityText(runnabilityResult(name, false))?.includes("seq_step_not_runnable"), true);
  assert.equal(staffRunnabilityText(runnabilityResult(name, false))?.includes("salesperson_in_post"), true);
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
  for (const leak of LEAKS.filter((line) => line !== "seq_step_not_runnable")) {
    assert.equal(issues.includes(leak), true, leak);
  }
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
  assert.equal(toolNeedsAnotherTurn({ runnability: { blocking_steps: [{ step_key: "m_roof" }] } }), true);
  assert.equal(toolNeedsAnotherTurn({ issues: ["no_sic_codes"] }), true);
  assert.equal(roomForToolRound(0, 100_000), true);
  assert.equal(roomForToolRound(80_000, 100_000), false);
  assert.equal(roomForWordsRound(80_000, 100_000), true);
  assert.equal(roomForWordsRound(100_000, 100_000), false);
});

test("same-round text keeps the plain sentence when an issue sentence is cleaned", () => {
  const raw = "That region isn't one I can use, so I've kept Yorkshire. The target list has no sector codes, so it cannot start.";
  const cleaned = guardClientText(withoutUnsavedClaims(stripForClient(raw), false, true)).text;
  assert.match(cleaned, /I've kept Yorkshire/);
  assert.equal(cleaned.includes("target list"), false);
  assert.equal(cleaned.includes("no_sic_codes"), false);
});

test("the words round after update_draft has no tools and returns the model's text", async () => {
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
      const body = JSON.parse(String(init?.body)) as { tools?: unknown; messages?: Array<{ content?: unknown }> };
      if (round === 2) {
        wordsOnly = body.tools == null;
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
  const detail = logged?.args.p_detail as { issue_count?: number; shown?: boolean };
  assert.equal(typeof detail.issue_count, "number");
  assert.equal(JSON.stringify(detail).includes("Commercial solar"), false);
  resetSeqVocabularyCacheForTests();
});

test("a finished job is never left on the homework line", () => {
  assert.equal(shouldSetHomework(true, { status: "running", phase: "homework", reply: "" }), false);
  assert.equal(shouldSetHomework(false, { status: "running", phase: "homework", reply: "" }), true);
  assert.equal(shouldSetHomework(false, { status: "done", phase: "homework", reply: "The draft is updated." }), false);
  assert.equal(jobPollDecision({ status: "done", phase: "homework", reply: "The draft is updated." }), "reply");
  assert.equal(jobPollDecision({ status: "done", phase: "done", reply: "" }), "failed");
  assert.equal(jobPollDecision({ status: "error", phase: "homework", reply: "Scout could not reply just now." }), "failed");
  assert.equal(jobPollDecision({ status: "error", phase: "done", reply: "Here is the draft." }), "reply");
  assert.equal(jobPollDecision({ status: "running", phase: "homework", reply: "" }), "wait");
  assert.equal(jobPollDecision({ status: "running", phase: "building", reply: "" }), "wait");
});

test("the staff review lists each blocking step and keeps the engine text collapsed", () => {
  const data = {
    blocking_steps: [
      { step_key: "m_roof", step_type: "research", reason: "No runnable source for the roof check." },
      { step_key: "g_contacts", step_type: "find_contacts", reason: "apollo is not connected." },
    ],
    warnings: [
      { code: "required_step_not_runnable", step_key: "m_roof", required: true, message: "m_roof cannot run yet." },
      { code: "contact_before_fit", step_key: null, required: true, message: "contacts step comes before the fit check" },
    ],
    steps: [
      { step_key: "m_roof", client_label: "Check the roof", reason: "No runnable source for the roof check." },
      { step_key: "g_contacts", client_label: "Find the facilities manager", reason: "apollo is not connected." },
    ],
  };
  const html = visibleText(renderToStaticMarkup(StaffRunnabilityNotice({ data })));
  assert.match(html, /These required steps can't run yet/);
  assert.match(html, /Check the roof/);
  assert.match(html, /m_roof/);
  assert.match(html, /No runnable source for the roof check/);
  assert.match(html, /Find the facilities manager/);
  assert.match(html, /Other things to check/);
  assert.match(html, /contacts step comes before the fit check/);
  assert.match(html, /Technical detail/);
  assert.match(html, /seq_step_not_runnable/);
  assert.equal(html.includes("m_roof cannot run yet."), false);
});
