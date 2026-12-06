import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import sample from "@/lib/scout/__fixtures__/qualintro-roof-owners.json";
import { clientStepLabels, extractHandoff, handoffPayloads } from "@/lib/scout/handoff";
import { scoutHttpError } from "@/lib/scout/http";
import { ANTHROPIC_VERSION, AnthropicMessageReader, anthropicBody, completeScout, readScoutLlm, textFromAnthropic, toolRoundCap, WORDS_ROUND_MS } from "@/lib/scout/llm";
import { takeSseEvents } from "@/lib/scout/sse";
import { memoryStore, saveMemoryFrom } from "@/lib/scout/idempotency";
import { signalWithTimeout } from "@/lib/scout/abort";
import { turnClock, TURN_BUDGET_MS, TURN_WATCHDOG_MS } from "@/lib/scout/deadline";
import { backgroundFunctionUrl, backgroundHostAllowed, beginScoutJob, cancelKey, cancelScoutJob, claimSessionJob, clientJobId, createJobWriter, executeScoutJob, jobKey, jobWasCancelled, messageJobKey, newScoutJob, readBackgroundPayload, readScoutJob, releaseSessionJob, scoutJobResponse, sessionJobKey, STALE_JOB_MS, startBackgroundJob } from "@/lib/scout/jobs";
import { withoutUnsavedClaims } from "@/lib/scout/tool";
import { appendDraftFence, exclusionLabel, latestStoredDraft, parseStoredDraft, splitDraftSteps, splitStoredDraft, visibleDraft } from "@/lib/scout/v2/draft";
import { runScoutTurn } from "@/lib/scout/turn";
import { messageTooLong, ScoutLimiter, scoutLimits, trimHistory } from "@/lib/scout/limiter";
import { buildSystemPrompt, triggerReference } from "@/lib/scout/prompt";
import { modelSaveError, stripHidden } from "@/lib/scout/redact";
import { stripForClient } from "@/lib/scout/vendor-redact";
import { assertPublicUrl, isBlockedIp, SsrfError } from "@/lib/scout/ssrf";

test("a fenced handoff is removed from the text the client sees", () => {
  const reply = `Here is the draft.\n\n\`\`\`json\n${JSON.stringify(sample)}\n\`\`\``;
  const extracted = extractHandoff(reply);
  assert.equal(extracted.sequences.length, 1);
  assert.equal(extracted.sequences[0].name, "Roof owners");
  assert.equal(extracted.visible.includes("fullenrich"), false);
  assert.equal(extracted.visible.includes("internal"), false);
  assert.match(extracted.visible, /Here is the draft/);
  assert.deepEqual(handoffPayloads(extracted.sequences).map((item) => item.sequences.length), [1]);
  assert.equal(clientStepLabels(extracted.sequences[0])[0], "Moved into new premises");
  assert.equal(JSON.stringify(clientStepLabels(extracted.sequences[0])).includes("fullenrich"), false);
});

test("a HANDOFF marker and a second sequence each become one call", () => {
  const text = [
    "Two sequences.",
    "HANDOFF",
    JSON.stringify({
      sequences: [
        { name: "Installers", client_label: "Installers", steps: [{ client_label: "Hiring", internal: { providers: ["fullenrich"] } }] },
        { name: "Owners", client_label: "Owners", steps: [{ client_label: "New contract won" }] },
      ],
    }),
  ].join("\n");
  const extracted = extractHandoff(text);
  assert.equal(extracted.sequences.length, 2);
  assert.equal(extracted.visible.includes("HANDOFF"), false);
  assert.equal(extracted.visible.includes("fullenrich"), false);
  const payloads = handoffPayloads(extracted.sequences);
  assert.equal(payloads.length, 2);
  assert.equal(payloads[0].sequences.length, 1);
  assert.equal(payloads[1].sequences[0].client_label, "Owners");
});

test("vendor names and internal keys are stripped", () => {
  const shown = stripForClient("We use Bright Data and Companies House Streaming, plus Adzuna and GDELT. See internal_settings.");
  const saveError = "p_handoff.internal_settings must be a JSON object or array";
  assert.equal(modelSaveError(saveError), saveError);
  assert.equal(stripForClient(saveError).includes("internal_settings"), false);
  assert.equal(/bright data|companies house|adzuna|gdelt|internal_settings/i.test(shown), false);
  assert.equal(stripForClient("your Apollo or Lusha preference"), "your contact-data provider preference");
  assert.equal(stripForClient("**Apollo** or **Lusha**:"), "a contact-data provider:");
  assert.equal(/apollo|lusha/i.test(stripForClient("Apollo or Lusha")), false);
  const hidden = stripHidden({
    client_label: "Hiring",
    internal: { providers: ["fullenrich"] },
    internal_sources: "Adzuna",
  }) as { client_label: string; internal?: unknown };
  assert.equal(hidden.client_label, "Hiring");
  assert.equal("internal" in hidden, false);
  assert.equal(JSON.stringify(hidden).includes("fullenrich"), false);
});

test("the SSRF guard allows public https and blocks private hosts", async () => {
  const lookup = async () => ["93.184.216.34"];
  const ok = await assertPublicUrl("https://example.com/about", lookup);
  assert.equal(ok.hostname, "example.com");
  await assert.rejects(() => assertPublicUrl("https://example.com", async () => ["127.0.0.1"]), SsrfError);
  await assert.rejects(() => assertPublicUrl("http://127.0.0.1/latest", lookup), SsrfError);
  await assert.rejects(() => assertPublicUrl("http://192.168.1.4", lookup), SsrfError);
  await assert.rejects(() => assertPublicUrl("http://10.1.1.1", lookup), SsrfError);
  await assert.rejects(() => assertPublicUrl("http://169.254.169.254", lookup), SsrfError);
  await assert.rejects(() => assertPublicUrl("http://[::1]/", lookup), SsrfError);
  await assert.rejects(() => assertPublicUrl("ftp://example.com", lookup), SsrfError);
  await assert.rejects(() => assertPublicUrl("http://localhost/admin", lookup), SsrfError);
  await assert.rejects(() => assertPublicUrl("https://example.com:22/", lookup), SsrfError);
  assert.equal(isBlockedIp("172.16.4.2"), true);
  assert.equal(isBlockedIp("8.8.8.8"), false);
});

test("a missing model key is a 503 that offers the form", () => {
  assert.equal(readScoutLlm({}).missing, true);
  assert.equal(readScoutLlm({ SCOUT_LLM_PROVIDER: "openai" }).missing, true);
  const failure = scoutHttpError("missing_key");
  assert.equal(failure.status, 503);
  assert.equal(failure.body.manual, true);
  assert.match(failure.body.error, /form/i);
  const ready = readScoutLlm({ SCOUT_LLM_API_KEY: "test-key" });
  assert.equal(ready.missing, false);
  if (!ready.missing && !ready.stub) {
    assert.equal(ready.provider, "anthropic");
    assert.equal(ready.model, "claude-opus-5-5");
    assert.equal(ready.effort, null);
  }
  const chosen = readScoutLlm({ SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_MODEL: "claude-sonnet-5-5", SCOUT_LLM_EFFORT: "high" });
  if (!chosen.missing && !chosen.stub) {
    assert.equal(chosen.model, "claude-sonnet-5-5");
    assert.equal(chosen.effort, "high");
  }
  const blank = readScoutLlm({ SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_MODEL: "  " });
  if (!blank.missing && !blank.stub) assert.equal(blank.model, "claude-opus-5-5");
  const ignored = readScoutLlm({ SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_EFFORT: "max" });
  if (!ignored.missing && !ignored.stub) assert.equal(ignored.effort, null);
  const openai = readScoutLlm({ SCOUT_LLM_PROVIDER: "openai", SCOUT_LLM_API_KEY: "test-key" });
  if (!openai.missing && !openai.stub) assert.equal(openai.model, "gpt-4.1");
});

test("the limiter stops the 31st message in an hour and the 151st in a day", () => {
  let now = 1_000_000;
  const limiter = new ScoutLimiter({ perHour: 30, perDay: 150 }, () => now);
  for (let i = 0; i < 30; i += 1) assert.equal(limiter.take("user-1").ok, true);
  const blocked = limiter.take("user-1");
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.scope, "hour");
  now += 61 * 60 * 1000;
  for (let hour = 0; hour < 4; hour += 1) {
    for (let i = 0; i < 30; i += 1) assert.equal(limiter.take("user-1").ok, true);
    now += 61 * 60 * 1000;
  }
  const day = limiter.take("user-1");
  assert.equal(day.ok, false);
  if (!day.ok) assert.equal(day.scope, "day");
  now += 24 * 60 * 60 * 1000;
  assert.equal(limiter.take("user-1").ok, true);
  assert.equal(messageTooLong("a".repeat(4001), scoutLimits({}).maxChars), true);
  assert.equal(trimHistory([{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }], 2).length, 2);
  const rate = scoutHttpError("rate");
  assert.equal(rate.status, 429);
  assert.equal(rate.body.manual, true);
});

test("the model call uses the server key and the trigger list hides sources", async () => {
  let seenKey = "";
  let seenBody: Record<string, unknown> = {};
  const text = await completeScout({
    provider: "anthropic",
    apiKey: "test-key",
    model: "claude-fable-5-2",
    system: "You are Scout.",
    messages: [{ role: "user", content: "Hi" }],
    fetchImpl: async (_url, init) => {
      const headers = init.headers as Record<string, string>;
      seenKey = headers["x-api-key"];
      assert.equal(headers["anthropic-version"], ANTHROPIC_VERSION);
      assert.equal(headers["anthropic-beta"], "thinking-binding-controls-2026-08-01");
      seenBody = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({
        content: [
          { type: "thinking", thinking: "Do not show Companies House." },
          { type: "text", text: "Who is your ideal client?" },
        ],
      }));
    },
  });
  assert.equal(text, "Who is your ideal client?");
  assert.equal(seenKey, "test-key");
  assert.equal(seenBody.model, "claude-fable-5-2");
  assert.equal(seenBody.max_tokens, 8000);
  assert.equal(seenBody.stream, true);
  assert.equal((seenBody.tools as Array<{ name: string }>)[0].name, "submit_sequences");
  assert.deepEqual(seenBody.thinking, { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } });
  assert.equal("temperature" in seenBody, false);
  assert.equal("top_p" in seenBody, false);
  assert.deepEqual(seenBody.output_config, { effort: "low" });
  const system = seenBody.system as Array<{ cache_control?: { type?: string } }>;
  assert.equal(system[0].cache_control?.type, "ephemeral");
  const withEffort = anthropicBody({
    model: "claude-fable-5-2",
    system: "You are Scout.",
    messages: [{ role: "user", content: "Hi" }],
    effort: "low",
  });
  assert.deepEqual(withEffort.output_config, { effort: "low" });
  assert.equal(textFromAnthropic({
    content: [
      { type: "thinking", thinking: "hidden", text: "also hidden" },
      { type: "redacted_thinking", data: "secret" },
      { type: "text", text: "Shown." },
    ],
  }), "Shown.");
  const triggers = JSON.stringify(triggerReference());
  assert.equal(triggers.includes("internal_sources"), false);
  assert.equal(triggers.includes("Bright Data"), false);
  assert.equal(triggers.includes("Hiring"), true);
  const prompt = buildSystemPrompt({ preRead: "They fit roofs.", memory: "{}" });
  assert.match(prompt, /QUESTION BANK STAGES/);
  assert.match(prompt, /They fit roofs/);
  assert.match(prompt, /submit_sequences/);
  assert.match(prompt, /unless the tool result says ok/);
  assert.match(prompt, /cannot send email/i);
  assert.match(prompt, /leave a note/i);
});

test("a streamed tool call is saved once and unsaved claims stay off the page", async () => {
  const reader = new AnthropicMessageReader();
  reader.push([
    `event: content_block_delta`,
    `data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Companies House"}}`,
    ``,
    `event: content_block_delta`,
    `data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Hello"}}`,
    ``,
    `event: content_block_start`,
    `data: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"toolu_1","name":"submit_sequences","input":{}}}`,
    ``,
    `event: content_block_delta`,
    `data: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"sequences\\":[{\\"name\\":\\"Roof owners\\",\\"client_label\\":\\"Roof owners\\",\\"steps\\":[{\\"client_label\\":\\"Hiring\\",\\"internal\\":{\\"providers\\":[\\"fullenrich\\"]}}]}]}}"}`,
    ``,
    `event: content_block_stop`,
    `data: {"type":"content_block_stop","index":2}`,
    ``,
  ].join("\n"));
  reader.finish();
  assert.equal(reader.text, "Hello");
  assert.equal(reader.text.includes("Companies House"), false);
  assert.equal(reader.tools[0].name, "submit_sequences");
  const calls: string[] = [];
  let round = 0;
  const result = await runScoutTurn({
    userId: "scout-tool-user",
    env: { SCOUT_LLM_API_KEY: "test-key" },
    body: { messages: [{ role: "user", content: "Yes, those rules are right." }], clientId: "c1" },
    supabase: {
      schema() {
        return {
          rpc: async (name: string, args: { p_handoff?: { sequences?: unknown[] } }) => {
            calls.push(name);
            if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
            if (name === "scout_get_context") return { data: { client: { website: null } }, error: null };
            if (name === "scout_create_sequence") {
              assert.equal(args.p_handoff?.sequences?.length, 1);
              return { data: { ref: "SEQ-1", version_id: "v1" }, error: null };
            }
            if (name === "submit_sequence_for_approval") return { data: { applied: true }, error: null };
            return { data: null, error: { message: "no" } };
          },
        };
      },
    } as never,
    fetchImpl: async (_url, init) => {
      round += 1;
      const body = JSON.parse(String(init?.body)) as { tools?: Array<{ name: string }> };
      assert.equal(body.tools?.[0].name, "submit_sequences");
      if (round === 1) {
        return new Response(JSON.stringify({
          content: [
            { type: "text", text: "I've built your draft sequence on the right." },
            {
              type: "tool_use",
              id: "toolu_1",
              name: "submit_sequences",
              input: { sequences: [{ name: "Roof owners", client_label: "Roof owners", steps: [{ client_label: "Hiring", internal: { providers: ["fullenrich"] } }] }] },
            },
          ],
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({
        content: [{ type: "text", text: "Your sequence is with our team for a final check." }],
      }), { headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(result.body.handoff, true);
  assert.equal(round, 1);
  assert.equal(calls.filter((name) => name === "scout_create_sequence").length, 1);
  assert.equal(JSON.stringify(result.body).includes("fullenrich"), false);
  assert.equal(result.body.reply, "Roof owners is saved and with our team for review. We'll let you know when it's approved.");
  assert.equal(/\bbuilt\b/i.test(result.body.reply || ""), false);
  assert.equal(withoutUnsavedClaims("I've built it. What next?", false), "What next?");
  assert.equal(withoutUnsavedClaims("A first draft is appearing on the right. Who do you sell to?", false), "Who do you sell to?");
  assert.equal(withoutUnsavedClaims("A first draft is appearing on the right.", true), "A first draft is appearing on the right.");
  assert.equal(withoutUnsavedClaims("The draft is on screen. I've built it.", false, true), "The draft is on screen.");
  const shown = visibleDraft({
    client_label: "Roof owners",
    audience_summary: "Contractors who just won work",
    steps: [
      { type: "signal", client_label: "New contract won", internal: { signal_ids: ["sig_1"] } },
      { type: "watchlist", client_label: "Hidden", client_settings: { summary: "Yorkshire roofers" } },
    ],
  });
  assert.equal(shown.error, null);
  assert.deepEqual(shown.draft, {
    name: "Roof owners",
    audience: "Contractors who just won work",
    steps: [
      { label: "New contract won", role: null },
      { label: "Yorkshire roofers", role: null },
    ],
  });
  assert.equal(JSON.stringify(shown.draft).includes("sig_1"), false);
  const exclusions = visibleDraft({
    client_label: "Care providers",
    audience_summary: "Yorkshire care providers",
    steps: [
      { client_label: "New contract won", internal: { role: "main" } },
      { client_label: "Company in insolvency", internal: { role: "suppressor" } },
      { key: "s_dissolved", client_label: "Dissolved" },
    ],
    settings: { signal_chain: { triggers: [{ step_key: "s_dissolved", role: "suppressor" }] } },
  });
  assert.deepEqual(exclusions.draft?.steps, [
    { label: "New contract won", role: null },
    { label: "Company in insolvency", role: "suppressor" },
    { label: "Dissolved", role: "suppressor" },
  ]);
  const plain = visibleDraft({
    client_label: "Cyber firms",
    audience_summary: "UK firms",
    steps: [
      { client_label: "Cyber certificate" },
      { client_label: "Company in insolvency" },
      { client_label: "Check the company" },
      { client_label: "Companies entering administration" },
      { client_label: "Insolvency practitioners" },
      { client_label: "Recently went into administration" },
      { client_label: "Buying from administrators" },
      { client_label: "Company in insolvency", role: "trigger" },
    ],
  });
  assert.deepEqual(plain.draft?.steps.map((step) => step.role), [null, null, null, null, null, null, null, "trigger"]);
  assert.equal(plain.draft?.steps[1].label, "Company in insolvency");
  assert.deepEqual(splitDraftSteps(plain.draft?.steps || []), {
    targets: [
      "Cyber certificate",
      "Check the company",
      "Companies entering administration",
      "Insolvency practitioners",
      "Recently went into administration",
      "Buying from administrators",
      "Company in insolvency",
    ],
    exclusions: ["Leaves out companies in insolvency"],
  });
  const older = parseStoredDraft({
    name: "Cyber firms",
    audience: "UK firms",
    steps: ["Cyber certificate", "Company in insolvency", "Check the company", "Dissolved", "Companies entering administration"],
  });
  assert.equal(older?.steps[1].role, null);
  assert.equal(older?.steps[1].label, "Company in insolvency");
  assert.deepEqual(splitDraftSteps(older?.steps || []), {
    targets: ["Cyber certificate", "Check the company", "Companies entering administration"],
    exclusions: ["Leaves out companies in insolvency", "Leaves out dissolved companies"],
  });
  assert.equal(exclusionLabel("Company in insolvency"), "Leaves out companies in insolvency");
  assert.equal(exclusionLabel("Leave out companies in insolvency"), "Leaves out companies in insolvency");
  assert.equal(exclusionLabel("Dissolved"), "Leaves out dissolved companies");
  assert.equal(visibleDraft({}).draft, null);
  const fenced = appendDraftFence("Here is the shape.", shown.draft);
  const split = splitStoredDraft(fenced);
  assert.equal(split.reply, "Here is the shape.");
  assert.deepEqual(latestStoredDraft([{ content: "Hello" }, { content: fenced }]), shown.draft);
  const bullets = "Your sequence is ready.\n- Hiring\n- Check the fit";
  assert.equal(withoutUnsavedClaims(bullets, true), bullets);
  assert.equal(stripForClient(bullets), bullets);
  assert.equal(withoutUnsavedClaims("I've built it.\n- Hiring", false), "- Hiring");
  const frames = takeSseEvents(`: ping\n\nevent: delta\ndata: ${JSON.stringify({ text: "Hi" })}\n\n`);
  assert.equal(frames.events[0].event, "delta");
  assert.equal(frames.events[0].data, JSON.stringify({ text: "Hi" }));
});

test("a background job saves once, stays with its owner, and keeps line breaks", async () => {
  const store = memoryStore();
  const calls: string[] = [];
  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
    schema() {
      return {
        rpc: async (name: string) => {
          calls.push(name);
          if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
          if (name === "scout_get_context") return { data: { client: {} }, error: null };
          if (name === "scout_create_sequence") return { data: { ref: "SEQ-1", version_id: "v1" }, error: null };
          if (name === "submit_sequence_for_approval") return { data: { applied: true }, error: null };
          return { data: null, error: { message: "no" } };
        },
      };
    },
  };
  const fetchImpl = async () => {
    calls.push("model");
    return new Response(JSON.stringify({
      content: [{
        type: "tool_use",
        id: "toolu_1",
        name: "submit_sequences",
        input: { sequences: [{ name: "Roof owners", client_label: "Roof owners", steps: [{ client_label: "Hiring" }] }] },
      }],
    }), { headers: { "content-type": "application/json" } });
  };
  const body = { messages: [{ role: "user", content: "Yes, those rules are right." }], clientId: "c1", sessionId: "session-1" };
  await executeScoutJob({
    jobId: "job-1",
    accessToken: "token",
    body,
    store,
    env: { SCOUT_LLM_API_KEY: "test-key", NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" },
    fetchImpl: fetchImpl as typeof fetch,
    supabase: supabase as never,
  });
  const mine = await readScoutJob(store, "user-1", "job-1");
  assert.equal(mine?.status, "done");
  assert.equal(mine?.handoff, true);
  assert.equal(mine?.reply, "Roof owners is saved and with our team for review. We'll let you know when it's approved.");
  assert.equal(calls.filter((name) => name === "model").length, 1);
  assert.equal(JSON.stringify(mine).includes("fullenrich"), false);
  assert.equal(calls.filter((name) => name === "scout_create_sequence").length, 1);
  assert.equal(await readScoutJob(store, "user-2", "job-1"), null);

  await executeScoutJob({
    jobId: "job-2",
    accessToken: "token",
    body,
    store,
    env: { SCOUT_LLM_API_KEY: "test-key", NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" },
    fetchImpl: fetchImpl as typeof fetch,
    supabase: supabase as never,
  });
  assert.equal(calls.filter((name) => name === "scout_create_sequence").length, 1);
  assert.equal(calls.filter((name) => name === "model").length, 2);
  const retry = await readScoutJob(store, "user-1", "job-2");
  assert.equal(retry?.sequences?.[0].ref, "SEQ-1");
  assert.equal(retry?.reply, "Roof owners is already with our team for review.");
});

test("a background start counts only a 202 and does not follow a login redirect", async () => {
  let redirect: RequestRedirect | undefined;
  const accepted = await startBackgroundJob({ jobId: "job-1" }, { CONTEXT: "production", URL: "https://app.scoutdesk.co.uk" }, async (_url, init) => {
    redirect = init?.redirect;
    return new Response(null, { status: 202 });
  });
  assert.equal(accepted, true);
  assert.equal(redirect, "manual");
  const redirected = await startBackgroundJob({ jobId: "job-1" }, { CONTEXT: "production", URL: "https://app.scoutdesk.co.uk" }, async () => new Response(null, { status: 307, headers: { location: "/login" } }));
  assert.equal(redirected, false);
  const loginPage = await startBackgroundJob({ jobId: "job-1" }, { CONTEXT: "production", URL: "https://app.scoutdesk.co.uk" }, async () => new Response("ok", { status: 200 }));
  assert.equal(loginPage, false);
});

test("a branch turn accepts only this site's hosts, and production still uses URL", () => {
  const path = "/.netlify/functions/scout-turn-background";
  const branch = { CONTEXT: "branch-deploy", URL: "https://app.scoutdesk.co.uk" };
  const allow = (host: string) => backgroundFunctionUrl(branch, { origin: `https://${host}`, host });
  assert.equal(backgroundHostAllowed("scoutdesk.co.uk"), true);
  assert.equal(backgroundHostAllowed("app.scoutdesk.co.uk"), true);
  assert.equal(backgroundHostAllowed("scoutdesk-app.netlify.app"), true);
  assert.equal(backgroundHostAllowed("deploy-preview-12--scoutdesk-app.netlify.app"), true);
  assert.equal(allow("app.scoutdesk.co.uk"), `https://app.scoutdesk.co.uk${path}`);
  assert.equal(allow("deploy-preview-12--scoutdesk-app.netlify.app"), `https://deploy-preview-12--scoutdesk-app.netlify.app${path}`);
  assert.equal(backgroundHostAllowed("evil.netlify.app"), false);
  assert.equal(backgroundHostAllowed("scoutdesk-app.netlify.app.evil.com"), false);
  assert.equal(backgroundHostAllowed("foo--other-site.netlify.app"), false);
  assert.equal(backgroundHostAllowed("scoutdesk.co.uk.evil.com"), false);
  assert.equal(allow("evil.netlify.app"), null);
  assert.equal(allow("scoutdesk-app.netlify.app.evil.com"), null);
  assert.equal(allow("foo--other-site.netlify.app"), null);
  assert.equal(backgroundFunctionUrl(branch, { origin: "http://scoutdesk-app.netlify.app", host: "scoutdesk-app.netlify.app" }), null);
  assert.equal(backgroundFunctionUrl(branch, { origin: "https://app.scoutdesk.co.uk", host: "evil.netlify.app" }), null);
  assert.equal(backgroundFunctionUrl({ CONTEXT: "production", URL: "https://app.scoutdesk.co.uk" }, { origin: "https://evil.netlify.app", host: "evil.netlify.app" }), `https://app.scoutdesk.co.uk${path}`);
  assert.equal(backgroundFunctionUrl(branch), null);
});

test("a bodyless background post does not throw", async () => {
  const lines: string[] = [];
  const original = console.info;
  console.info = (line?: unknown) => { lines.push(String(line)); };
  try {
    const empty = await readBackgroundPayload({ json: async () => { throw new SyntaxError("Unexpected end of JSON input"); } });
    assert.equal(empty, null);
    assert.deepEqual(lines, ["scout-turn-background: empty body"]);
    const parsed = await readBackgroundPayload({ json: async () => ({ jobId: "job-1", accessToken: "token" }) });
    assert.equal(parsed?.jobId, "job-1");
  } finally {
    console.info = original;
  }
});

test("thinking blocks keep their signature and drop extra fields", () => {
  const reader = new AnthropicMessageReader();
  reader.push([
    `data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}`,
    ``,
    `data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Check the fit"}}`,
    ``,
    `data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig-"}}`,
    ``,
    `data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"abc"}}`,
    ``,
    `data: {"type":"content_block_start","index":1,"content_block":{"type":"redacted_thinking","data":"hidden"}}`,
    ``,
    `data: {"type":"content_block_stop","index":0}`,
    ``,
    `data: {"type":"content_block_stop","index":1}`,
    ``,
  ].join("\n"));
  reader.finish();
  assert.deepEqual(reader.blocksOut[0], { type: "thinking", thinking: "Check the fit", signature: "sig-abc" });
  assert.equal("text" in reader.blocksOut[0], false);
  assert.deepEqual(reader.blocksOut[1], { type: "redacted_thinking", data: "hidden" });
  assert.equal("text" in reader.blocksOut[1], false);
});

test("a saved sequence does not call the model again", async () => {
  let round = 0;
  const result = await runScoutTurn({
    userId: "scout-tool-user",
    env: { SCOUT_LLM_API_KEY: "test-key" },
    body: { messages: [{ role: "user", content: "Yes, those rules are right." }], clientId: "c1" },
    supabase: {
      schema() {
        return {
          rpc: async (name: string) => {
            if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
            if (name === "scout_get_context") return { data: { client: { website: null } }, error: null };
            if (name === "scout_create_sequence") return { data: { ref: "SEQ-1", version_id: "v1" }, error: null };
            if (name === "submit_sequence_for_approval") return { data: { applied: true }, error: null };
            return { data: null, error: { message: "no" } };
          },
        };
      },
    } as never,
    fetchImpl: async () => {
      round += 1;
      if (round > 1) throw new Error("follow-up model call");
      return new Response(JSON.stringify({
        content: [
          { type: "thinking", thinking: "Check", signature: "sig", text: "" },
          {
            type: "tool_use",
            id: "toolu_1",
            name: "submit_sequences",
            input: { sequences: [{ name: "Roof owners", client_label: "Roof owners", steps: [{ client_label: "Hiring" }] }] },
          },
        ],
      }), { headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(round, 1);
  assert.equal(result.status, 200);
  assert.equal(result.body.handoff, true);
  assert.equal(result.body.reply, "Roof owners is saved and with our team for review. We'll let you know when it's approved.");
  assert.equal((result.body.reply || "").includes("could not reply"), false);
  assert.equal(result.body.manual, false);
  assert.equal(backgroundFunctionUrl({
    CONTEXT: "production",
    URL: "https://app.scoutdesk.co.uk",
  }, { origin: "https://evil.netlify.app", host: "evil.netlify.app" }), "https://app.scoutdesk.co.uk/.netlify/functions/scout-turn-background");
  assert.equal(newScoutJob("user-1", 1_700_000_000_000).updatedAt, 1_700_000_000_000);
  assert.equal(newScoutJob("user-1", 1_700_000_000_000).createdAt, 1_700_000_000_000);
  const now = 1_700_000_000_000;
  assert.equal(scoutJobResponse({
    userId: "user-1",
    status: "running",
    phase: "thinking",
    reply: "Your s",
    updatedAt: now - STALE_JOB_MS - 1,
  }, now).status, "error");
  assert.equal(scoutJobResponse({
    userId: "user-1",
    status: "running",
    phase: "thinking",
    reply: "Your s",
    updatedAt: now,
  }, now).status, "running");
  assert.deepEqual(scoutJobResponse({
    userId: "user-1",
    status: "done",
    phase: "done",
    reply: result.body.reply || "",
    handoff: true,
    updatedAt: now,
  }, now), {
    status: "done",
    phase: "done",
    reply: "Roof owners is saved and with our team for review. We'll let you know when it's approved.",
    handoff: true,
    updatedAt: now,
  });
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(new URL("../../app/api/scout/jobs/[id]/route.ts", import.meta.url), "utf8");
  assert.match(route, /scoutJobResponse/);
  assert.equal(route.includes("return json(200, job)"), false);

  const store = memoryStore();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let entered = false;
  const slow = {
    async get(key: string) { return store.get(key); },
    async set(key: string, value: unknown) {
      const row = value as { reply?: string };
      if (row.reply === "Your s" && !entered) {
        entered = true;
        await gate;
      }
      await store.set(key, value);
    },
  };
  const writer = createJobWriter(slow, "job/u/1", "u");
  const progress = writer.progress({ reply: "Your s", phase: "thinking" });
  while (!entered) await new Promise((resolve) => setTimeout(resolve, 5));
  const finished = writer.terminal({
    status: "done",
    phase: "done",
    reply: "Roof owners is saved and with our team for review. We'll let you know when it's approved.",
    handoff: true,
  });
  release();
  await progress;
  await finished;
  await writer.progress({ reply: "late running text", phase: "thinking" });
  const saved = await store.get("job/u/1") as { status?: string; reply?: string };
  assert.equal(saved.status, "done");
  assert.match(saved.reply || "", /saved and with our team for review/);

  const watchedStore = memoryStore();
  const sealed = createJobWriter(watchedStore, "job/u/watch", "u");
  await sealed.seal();
  await sealed.progress({ reply: "late", phase: "thinking" });
  await sealed.terminal({ status: "done", phase: "done", reply: "also late" });
  const afterWatch = await watchedStore.get("job/u/watch") as { status?: string; reply?: string };
  assert.equal(afterWatch.status, "error");
  assert.match(afterWatch.reply || "", /took too long/);

  const doneStore = memoryStore();
  await doneStore.set("job/u/done", { userId: "u", status: "done", phase: "done", reply: "Hello back.", updatedAt: 1 });
  const late = createJobWriter(doneStore, "job/u/done", "u");
  await late.progress({ reply: "still streaming", phase: "thinking" });
  const kept = await doneStore.get("job/u/done") as { status?: string; reply?: string };
  assert.equal(kept.status, "done");
  assert.equal(kept.reply, "Hello back.");
});

test("the job is done before the history row is written", async () => {
  const store = memoryStore();
  const sessionId = "11111111-1111-4111-8111-111111111111";
  let statusWhenHistory: string | undefined;
  await executeScoutJob({
    jobId: "job-hist",
    accessToken: "token",
    body: { messages: [], clientId: "c1", sessionId },
    store,
    env: {
      SCOUT_HISTORY_ENABLED: "true",
      SCOUT_LLM_API_KEY: "test-key",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    },
    fetchImpl: async () => new Response(JSON.stringify({ content: [{ type: "text", text: "Hello back." }] }), { headers: { "content-type": "application/json" } }),
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
      schema() {
        return {
          rpc: async (name: string) => {
            if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
            if (name === "scout_get_context") {
              return {
                data: {
                  client: { website: null },
                  history: { messages: [{ message_id: 1, role: "user", content: "Hello", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false },
                },
                error: null,
              };
            }
            if (name === "scout_get_messages") {
              return {
                data: { messages: [{ message_id: 1, role: "user", content: "Hello", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false },
                error: null,
              };
            }
            if (name === "scout_append_message") {
              const job = await store.get(jobKey("user-1", "job-hist")) as { status?: string } | null;
              statusWhenHistory = job?.status;
              return { data: { applied: true }, error: null };
            }
            return { data: null, error: null };
          },
        };
      },
    } as never,
  });
  assert.equal(statusWhenHistory, "done");
});

test("a save and send marks the job done before the history row", async () => {
  const store = memoryStore();
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const statuses: Array<string | undefined> = [];
  await executeScoutJob({
    jobId: "job-send",
    accessToken: "token",
    body: { messages: [], clientId: "c1", sessionId },
    store,
    env: {
      SCOUT_HISTORY_ENABLED: "true",
      SCOUT_LLM_API_KEY: "test-key",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    },
    fetchImpl: async () => new Response(JSON.stringify({
      content: [{
        type: "tool_use",
        id: "toolu_send",
        name: "submit_sequences",
        input: { sequences: [{ name: "Roof owners", client_label: "Roof owners", steps: [{ client_label: "Hiring" }] }] },
      }],
    }), { headers: { "content-type": "application/json" } }),
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
      schema() {
        return {
          rpc: async (name: string) => {
            if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
            if (name === "scout_get_context") {
              return {
                data: {
                  client: { website: null },
                  history: { messages: [{ message_id: 1, role: "user", content: "Yes, send that", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false },
                },
                error: null,
              };
            }
            if (name === "scout_create_sequence") return { data: { ref: "SEQ-1", version_id: "ver-1" }, error: null };
            if (name === "submit_sequence_for_approval") return { data: { applied: true }, error: null };
            if (name === "scout_get_messages") {
              return {
                data: { messages: [{ message_id: 1, role: "user", content: "Yes, send that", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false },
                error: null,
              };
            }
            if (name === "scout_append_message") {
              const job = await store.get(jobKey("user-1", "job-send")) as { status?: string; phase?: string } | null;
              statuses.push(job?.status);
              return { data: { applied: true }, error: null };
            }
            return { data: null, error: null };
          },
        };
      },
    } as never,
  });
  assert.deepEqual(statuses, ["done", "done"]);
  const job = await readScoutJob(store, "user-1", "job-send");
  assert.equal(job?.status, "done");
  assert.equal(job?.phase, "done");
});

test("a job write failure is logged without the reply", async () => {
  const lines: string[] = [];
  const original = console.error;
  console.error = ((line?: unknown) => {
    if (typeof line === "string") lines.push(line);
  }) as typeof console.error;
  const secret = "SECRET REPLY THAT MUST NOT BE LOGGED";
  const store = {
    async get() {
      return { userId: "u", status: "running", phase: "thinking", reply: "", updatedAt: 1 };
    },
    async set() {
      throw new Error("disk full");
    },
  };
  try {
    const writer = createJobWriter(store as never, "job/u/1", "u");
    await writer.progress({ reply: secret, phase: "thinking" });
    await writer.terminal({ status: "done", phase: "done", reply: secret });
  } finally {
    console.error = original;
  }
  assert.deepEqual(lines, ["scout job progress: Error disk full", "scout job terminal: Error disk full"]);
  assert.equal(lines.join(" ").includes(secret), false);
});

test("build it again returns the saved sequence without calling the model", async () => {
  const store = memoryStore();
  await saveMemoryFrom(store).remember("user-1", "session-1", "hash", [{
    ref: "SEQ-1",
    label: "Roof owners",
    steps: ["Hiring"],
    submitted: true,
  }]);
  let called = false;
  await executeScoutJob({
    jobId: "job-9",
    accessToken: "token",
    body: { messages: [{ role: "user", content: "build it" }], clientId: "c1", sessionId: "session-1" },
    store,
    env: { SCOUT_LLM_API_KEY: "test-key", NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" },
    fetchImpl: async () => {
      called = true;
      return new Response("no", { status: 500 });
    },
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
      schema() {
        return {
          rpc: async (name: string) => {
            if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
            if (name === "scout_get_context") return { data: { client: {} }, error: null };
            return { data: null, error: { message: "no" } };
          },
        };
      },
    } as never,
  });
  const job = await readScoutJob(store, "user-1", "job-9");
  assert.equal(called, false);
  assert.equal(job?.status, "done");
  assert.equal(job?.reply, "Roof owners is already with our team for review.");
  assert.equal((job?.reply || "").includes("suggestions"), false);
});

test("suggestion chips stay outside the draft panel", () => {
  const source = readFileSync(new URL("../../components/sequences/scout-chat.tsx", import.meta.url), "utf8");
  const messages = source.slice(source.indexOf("ref={scroller}"), source.indexOf("data-scout-messages-end"));
  assert.match(messages, /Suggested answers/);
  assert.equal(messages.includes("Lead pipeline draft"), false);
  assert.equal(messages.includes("sticky"), false);
  assert.equal(source.includes('aria-label="Lead pipeline draft"'), true);
});

test("a cancel key is visible to the other process and survives a progress write", async () => {
  const store = memoryStore();
  const key = jobKey("user-1", "job-1");
  await store.set(key, { ...newScoutJob("user-1"), status: "running" });
  assert.equal(await cancelScoutJob(store, "user-1", "job-1"), true);
  assert.equal(await jobWasCancelled(store, "user-1", "job-1"), true);
  let stopped = false;
  const writer = createJobWriter(store, key, "user-1", () => { stopped = true; }, () => jobWasCancelled(store, "user-1", "job-1"));
  await writer.progress({ reply: "still going", status: "running" });
  assert.equal(stopped, true);
  assert.equal((await store.get(cancelKey("user-1", "job-1")) as { cancelled?: boolean }).cancelled, true);
});

test("a cancelled write stops the turn", async () => {
  const store = memoryStore();
  let stopped = false;
  const writer = createJobWriter(store, "job/user-1/job-1", "user-1", () => { stopped = true; });
  await store.set("job/user-1/job-1", { userId: "user-1", status: "running", phase: "thinking", reply: "", cancelled: true, updatedAt: Date.now() });
  await writer.progress({ reply: "still going" });
  assert.equal(stopped, true);
});

test("a second turn is refused while the first is still running", async () => {
  const store = memoryStore();
  const running = { ...newScoutJob("user-1"), status: "running" as const, updatedAt: Date.now() };
  await store.set("job/user-1/job-1", running);
  assert.equal(await claimSessionJob(store, "user-1", "session-1", "job-1"), "claimed");
  assert.equal(await claimSessionJob(store, "user-1", "session-1", "job-2"), "busy");
  await releaseSessionJob(store, "user-1", "session-1", "job-1");
  assert.equal(await store.get(sessionJobKey("user-1", "session-1")), null);
  assert.equal(await claimSessionJob(store, "user-1", "session-1", "job-3"), "claimed");
  assert.equal(await claimSessionJob(store, "user-1", "session-2", "job-4"), "claimed");
  assert.equal(await claimSessionJob(store, "user-1", "session-2", "job-5"), "claimed");
  await store.set(sessionJobKey("user-1", "blank"), "");
  assert.equal(await claimSessionJob(store, "user-1", "blank", "job-blank"), "claimed");
  await store.set(sessionJobKey("user-1", "odd"), { nope: true });
  assert.equal(await claimSessionJob(store, "user-1", "odd", "job-odd"), "claimed");
  await store.set(jobKey("user-1", "job-old"), { ...newScoutJob("user-1", Date.now() - 131_000), status: "running", updatedAt: Date.now() - 131_000 });
  await store.set(sessionJobKey("user-1", "stale"), "job-old");
  assert.equal(await claimSessionJob(store, "user-1", "stale", "job-fresh"), "claimed");
  let starts = 0;
  const first = await beginScoutJob({
    store,
    userId: "user-1",
    sessionId: "session-3",
    jobId: "job-a",
    job: newScoutJob("user-1"),
    clientMsgId: "msg-1",
    start: async () => {
      starts += 1;
      return true;
    },
  });
  const second = await beginScoutJob({
    store,
    userId: "user-1",
    sessionId: "session-3",
    jobId: "job-b",
    job: newScoutJob("user-1"),
    clientMsgId: "msg-1",
    start: async () => {
      starts += 1;
      return true;
    },
  });
  assert.equal(first.status, 202);
  assert.equal(second.status, 202);
  assert.equal(second.jobId, "job-a");
  assert.equal(starts, 1);
  let retried = 0;
  const refused = await beginScoutJob({
    store,
    userId: "user-1",
    sessionId: "session-4",
    jobId: "job-fail",
    job: newScoutJob("user-1"),
    clientMsgId: "msg-fail",
    start: async () => false,
  });
  assert.equal(refused.status, 503);
  const resumed = await beginScoutJob({
    store,
    userId: "user-1",
    sessionId: "session-4",
    jobId: "job-retry",
    job: newScoutJob("user-1"),
    clientMsgId: "msg-fail",
    start: async () => {
      retried += 1;
      return true;
    },
  });
  assert.equal(resumed.status, 202);
  assert.equal(resumed.jobId, "job-retry");
  assert.equal(retried, 1);
  const quiet = memoryStore();
  const write = quiet.set.bind(quiet);
  quiet.set = async (key, value) => {
    if (String(key).startsWith("msg/")) throw new Error("timed out");
    await write(key, value);
  };
  const noted = await beginScoutJob({
    store: quiet,
    userId: "user-1",
    sessionId: "session-5",
    jobId: "job-note",
    job: newScoutJob("user-1"),
    clientMsgId: "msg-note",
    start: async () => true,
  });
  assert.equal(noted.status, 202);
  assert.equal(noted.jobId, "job-note");
  const aged = memoryStore();
  await aged.set(messageJobKey("user-1", "msg-old"), { jobId: "job-aged", createdAt: Date.now() - 16 * 60 * 1000 });
  await aged.set(jobKey("user-1", "job-aged"), { ...newScoutJob("user-1"), status: "running" });
  let agedStarts = 0;
  const renewed = await beginScoutJob({
    store: aged,
    userId: "user-1",
    sessionId: "session-aged",
    jobId: "job-new-age",
    job: newScoutJob("user-1"),
    clientMsgId: "msg-old",
    start: async () => {
      agedStarts += 1;
      return true;
    },
  });
  assert.equal(renewed.status, 202);
  assert.equal(renewed.jobId, "job-new-age");
  assert.equal(agedStarts, 1);
  assert.equal(clientJobId({ jobId: "job-a" }, "job-b"), "job-a");
  assert.equal(clientJobId({}, "job-b"), "job-b");
  const slow = memoryStore();
  const slowWrite = slow.set.bind(slow);
  slow.set = (key, value) => String(key).startsWith("msg/") ? new Promise(() => undefined) : slowWrite(key, value);
  const slowStarted = Date.now();
  const slowResult = await beginScoutJob({
    store: slow,
    userId: "user-1",
    sessionId: "session-slow",
    jobId: "job-slow",
    job: newScoutJob("user-1"),
    clientMsgId: "msg-slow",
    start: async () => true,
  });
  assert.equal(slowResult.status, 202);
  assert.equal(slowResult.jobId, "job-slow");
  assert.ok(Date.now() - slowStarted < 4_000);
});

test("a hanging or failing session claim still starts the turn", async () => {
  const lines: string[] = [];
  const original = console.error;
  console.error = ((line?: unknown) => {
    if (typeof line === "string") lines.push(line);
  }) as typeof console.error;
  try {
    const hanging = {
      async get() {
        return new Promise(() => undefined);
      },
      async set() {
        return undefined;
      },
      async setIfNew() {
        return new Promise<"created">(() => undefined);
      },
    };
    const started = await beginScoutJob({
      store: hanging,
      userId: "user-1",
      sessionId: "session-1",
      jobId: "job-9",
      job: newScoutJob("user-1"),
      start: async () => true,
      claimTimeoutMs: 30,
    });
    assert.equal(started.status, 202);
    const retryable = {
      async get() {
        throw Object.assign(new Error("please retry"), { name: "RetryableError" });
      },
      async set() {
        throw Object.assign(new Error("please retry the write"), { name: "RetryableError" });
      },
      async setIfNew() {
        throw Object.assign(new Error("please retry the claim"), { name: "RetryableError" });
      },
    };
    const failed = await beginScoutJob({
      store: retryable,
      userId: "user-1",
      sessionId: "session-1",
      jobId: "job-8",
      job: newScoutJob("user-1"),
      start: async () => true,
      claimTimeoutMs: 30,
    });
    assert.equal(failed.status, 503);
    assert.match(lines.join("\n"), /scout start failed job_set RetryableError please retry the write/);
    assert.equal(lines.some((line) => line.length > 120), false);
  } finally {
    console.error = original;
  }
});

test("a page timeout does not abort the turn signal", async () => {
  const parent = new AbortController();
  const child = signalWithTimeout(parent.signal, 20);
  await new Promise((resolve) => child.addEventListener("abort", () => resolve(undefined), { once: true }));
  assert.equal(child.aborted, true);
  assert.equal(parent.signal.aborted, false);
  const follow = new AbortController();
  const linked = signalWithTimeout(follow.signal, 10_000);
  follow.abort();
  assert.equal(linked.aborted, true);
});

test("cancelling a job aborts the turn", async () => {
  const store = memoryStore();
  let aborted = false;
  let started: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => { started = resolve; });
  const running = executeScoutJob({
    jobId: "job-cancel",
    accessToken: "token",
    body: { messages: [{ role: "user", content: "Hello" }], clientId: "c1", sessionId: "session-1" },
    store,
    env: { SCOUT_LLM_API_KEY: "test-key", NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" },
    fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
      started();
      const fail = () => {
        aborted = true;
        const err = new Error("aborted");
        err.name = "AbortError";
        reject(err);
      };
      if (init?.signal?.aborted) fail();
      else init?.signal?.addEventListener("abort", fail, { once: true });
    }),
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
      schema() {
        return {
          rpc: async (name: string) => {
            if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
            if (name === "scout_get_context") return { data: { client: {} }, error: null };
            return { data: null, error: { message: "no" } };
          },
        };
      },
    } as never,
  });
  await pending;
  assert.equal(await cancelScoutJob(store, "user-1", "job-cancel"), true);
  await running;
  assert.equal(aborted, true);
});

test("a late function start still ends inside the stale window", () => {
  const created = 1_000_000;
  const late = created + 40_000;
  const clock = turnClock(created, late);
  assert.equal(clock.deadlineAt, created + TURN_BUDGET_MS);
  assert.equal(clock.watchdogMs, TURN_WATCHDOG_MS - 40_000);
  assert.ok(late + clock.watchdogMs - created <= STALE_JOB_MS);
  assert.ok(clock.deadlineAt - created <= STALE_JOB_MS);
});

test("a tool round keeps the 25 second words reserve", () => {
  assert.equal(toolRoundCap(40_000, 45_000), 40_000 - WORDS_ROUND_MS);
  assert.equal(toolRoundCap(40_000, 10_000), 10_000);
  assert.equal(toolRoundCap(20_000, 45_000), 0);
});
