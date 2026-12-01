import assert from "node:assert/strict";
import test from "node:test";
import sample from "@/lib/scout/__fixtures__/qualintro-roof-owners.json";
import { clientStepLabels, extractHandoff, handoffPayloads } from "@/lib/scout/handoff";
import { scoutHttpError } from "@/lib/scout/http";
import { ANTHROPIC_VERSION, anthropicBody, completeScout, readScoutLlm, textFromAnthropic } from "@/lib/scout/llm";
import { messageTooLong, ScoutLimiter, scoutLimits, trimHistory } from "@/lib/scout/limiter";
import { buildSystemPrompt, triggerReference } from "@/lib/scout/prompt";
import { stripForClient, stripHidden } from "@/lib/scout/redact";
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
  assert.equal(/bright data|companies house|adzuna|gdelt|internal_settings/i.test(shown), false);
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
    assert.equal(ready.model, "claude-fable-5-2");
    assert.equal(ready.effort, null);
  }
  const chosen = readScoutLlm({ SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_MODEL: "claude-opus-5-5", SCOUT_LLM_EFFORT: "high" });
  if (!chosen.missing && !chosen.stub) {
    assert.equal(chosen.model, "claude-opus-5-5");
    assert.equal(chosen.effort, "high");
  }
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
  assert.equal(seenBody.max_tokens, 4000);
  assert.equal("thinking" in seenBody, false);
  assert.equal("temperature" in seenBody, false);
  assert.equal("top_p" in seenBody, false);
  assert.equal("output_config" in seenBody, false);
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
});
