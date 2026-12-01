import type { ScoutMessage } from "@/lib/scout/limiter";

export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-4-5";
export const DEFAULT_OPENAI_MODEL = "gpt-4.1";

export type ScoutLlm =
  | { missing: true }
  | { missing: false; stub: true }
  | { missing: false; stub: false; provider: "anthropic" | "openai"; apiKey: string; model: string };

export function readScoutLlm(env: Record<string, string | undefined> = process.env): ScoutLlm {
  if (env.SCOUT_LLM_STUB === "handoff") return { missing: false, stub: true };
  const apiKey = env.SCOUT_LLM_API_KEY?.trim() || "";
  if (!apiKey) return { missing: true };
  const provider = env.SCOUT_LLM_PROVIDER?.trim().toLowerCase() === "openai" ? "openai" : "anthropic";
  const model = env.SCOUT_LLM_MODEL?.trim()
    || (provider === "openai" ? DEFAULT_OPENAI_MODEL : DEFAULT_ANTHROPIC_MODEL);
  return { missing: false, stub: false, provider, apiKey, model };
}

type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;

function textFromAnthropic(body: unknown): string {
  const content = body && typeof body === "object" ? (body as { content?: unknown }).content : null;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : ""))
    .filter(Boolean)
    .join("\n");
}

function textFromOpenAI(body: unknown): string {
  const choices = body && typeof body === "object" ? (body as { choices?: unknown }).choices : null;
  const first = Array.isArray(choices) ? choices[0] : null;
  const message = first && typeof first === "object" ? (first as { message?: { content?: unknown } }).message : null;
  return typeof message?.content === "string" ? message.content : "";
}

export async function completeScout(input: {
  provider: "anthropic" | "openai";
  apiKey: string;
  model: string;
  system: string;
  messages: ScoutMessage[];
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
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: input.model,
        max_tokens: 8000,
        system: input.system,
        messages,
      }),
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
