import type { ScoutMessage } from "@/lib/scout/limiter";

export const DEFAULT_ANTHROPIC_MODEL = "claude-fable-5-2";
export const DEFAULT_OPENAI_MODEL = "gpt-4.1";
export const ANTHROPIC_VERSION = "2026-10-21";
export const ANTHROPIC_MAX_TOKENS = 4000;

export type ScoutEffort = "low" | "medium" | "high";

export type ScoutLlm =
  | { missing: true }
  | { missing: false; stub: true }
  | { missing: false; stub: false; provider: "anthropic" | "openai"; apiKey: string; model: string; effort: ScoutEffort | null };

const EFFORTS = new Set<ScoutEffort>(["low", "medium", "high"]);

export function readScoutEffort(value: string | undefined): ScoutEffort | null {
  const effort = value?.trim().toLowerCase();
  return effort && EFFORTS.has(effort as ScoutEffort) ? effort as ScoutEffort : null;
}

export function readScoutLlm(env: Record<string, string | undefined> = process.env): ScoutLlm {
  if (env.SCOUT_LLM_STUB === "handoff") return { missing: false, stub: true };
  const apiKey = env.SCOUT_LLM_API_KEY?.trim() || "";
  if (!apiKey) return { missing: true };
  const provider = env.SCOUT_LLM_PROVIDER?.trim().toLowerCase() === "openai" ? "openai" : "anthropic";
  const model = env.SCOUT_LLM_MODEL?.trim()
    || (provider === "openai" ? DEFAULT_OPENAI_MODEL : DEFAULT_ANTHROPIC_MODEL);
  return { missing: false, stub: false, provider, apiKey, model, effort: readScoutEffort(env.SCOUT_LLM_EFFORT) };
}

type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;

/** Visible reply only. Thinking and redacted thinking blocks stay off the page. */
export function textFromAnthropic(body: unknown): string {
  const content = body && typeof body === "object" ? (body as { content?: unknown }).content : null;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((part) => {
      if (!part || typeof part !== "object") return [];
      const block = part as { type?: unknown; text?: unknown };
      return block.type === "text" && typeof block.text === "string" ? [block.text] : [];
    })
    .join("\n");
}

function textFromOpenAI(body: unknown): string {
  const choices = body && typeof body === "object" ? (body as { choices?: unknown }).choices : null;
  const first = Array.isArray(choices) ? choices[0] : null;
  const message = first && typeof first === "object" ? (first as { message?: { content?: unknown } }).message : null;
  return typeof message?.content === "string" ? message.content : "";
}

export function anthropicBody(input: {
  model: string;
  system: string;
  messages: ScoutMessage[];
  effort?: ScoutEffort | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: input.model,
    max_tokens: ANTHROPIC_MAX_TOKENS,
    system: [{
      type: "text",
      text: input.system,
      cache_control: { type: "ephemeral" },
    }],
    messages: input.messages,
  };
  if (input.effort) body.output_config = { effort: input.effort };
  return body;
}

export async function completeScout(input: {
  provider: "anthropic" | "openai";
  apiKey: string;
  model: string;
  system: string;
  messages: ScoutMessage[];
  effort?: ScoutEffort | null;
  fetchImpl?: FetchImpl;
}): Promise<string> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const messages = input.messages.length > 0 ? input.messages : [{ role: "user" as const, content: "The client opened Talk to Scout." }];
  if (input.provider === "anthropic") {
    const response = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": input.apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: JSON.stringify(anthropicBody({
        model: input.model,
        system: input.system,
        messages,
        effort: input.effort,
      })),
    });
    if (!response.ok) throw new Error("Scout could not reply just now.");
    return textFromAnthropic(await response.json());
  }
  const response = await fetchImpl("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${input.apiKey}`,
    },
    body: JSON.stringify({
      model: input.model,
      messages: [{ role: "system", content: input.system }, ...messages],
    }),
  });
  if (!response.ok) throw new Error("Scout could not reply just now.");
  return textFromOpenAI(await response.json());
}
