import type { ScoutMessage } from "@/lib/scout/limiter";
import { runnabilityNeedsWords } from "@/lib/scout/v2/pipeline-settings";
import { SUBMIT_SEQUENCES_TOOL, type ToolUse } from "@/lib/scout/tool";

export const DEFAULT_ANTHROPIC_MODEL = "claude-fable-5-2";
export const DEFAULT_OPENAI_MODEL = "gpt-4.1";
export const ANTHROPIC_VERSION = "2026-10-21";
export const ANTHROPIC_MAX_TOKENS = 16000;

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

export type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;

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
  messages: unknown[];
  effort?: ScoutEffort | null;
  stream?: boolean;
  tools?: readonly unknown[] | null;
  /**
   * "none" is Anthropic's ToolChoiceNone: the same tools stay on the request,
   * and the model may only speak. Required once the history holds tool blocks.
   * https://platform.claude.com/docs/en/api/messages
   */
  toolChoice?: "none" | null;
}): Record<string, unknown> {
  const tools = input.tools === null ? undefined : (input.tools ?? [SUBMIT_SEQUENCES_TOOL]);
  const body: Record<string, unknown> = {
    model: input.model,
    max_tokens: ANTHROPIC_MAX_TOKENS,
    system: [{
      type: "text",
      text: input.system,
      cache_control: { type: "ephemeral" },
    }],
    ...(tools ? { tools } : {}),
    ...(input.toolChoice === "none" ? { tool_choice: { type: "none" } } : {}),
    messages: input.messages,
    stream: input.stream !== false,
  };
  if (input.effort) body.output_config = { effort: input.effort };
  return body;
}

type Block = {
  type: string;
  id?: string;
  name?: string;
  text?: string;
  input?: unknown;
  thinking?: string;
  signature?: string;
  data?: string;
};

function thinkingBlock(block: Block): Block {
  return { type: "thinking", thinking: block.thinking || "", signature: block.signature || "" };
}

function redactedBlock(block: Block): Block {
  return { type: "redacted_thinking", data: block.data || "" };
}

/** Reads an Anthropic message, JSON or SSE, and forwards only text deltas. */
export class AnthropicMessageReader {
  private buffer = "";
  private blocks = new Map<number, Block>();
  readonly blocksOut: Block[] = [];
  readonly tools: ToolUse[] = [];
  text = "";

  constructor(private readonly onText?: (delta: string) => void) {}

  push(chunk: string) {
    this.buffer += chunk.replace(/\r/g, "");
    const frames = this.buffer.split("\n\n");
    this.buffer = frames.pop() ?? "";
    for (const frame of frames) this.consume(frame);
  }

  finish() {
    if (this.buffer.trim()) this.consume(this.buffer);
    this.buffer = "";
    this.sealOpenTools();
  }

  private consume(frame: string) {
    const data = frame.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
    if (!data || data === "[DONE]") return;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }
    if (event.type === "content_block_start") {
      const index = typeof event.index === "number" ? event.index : this.blocks.size;
      const block = event.content_block && typeof event.content_block === "object" ? event.content_block as Block : { type: "" };
      if (block.type === "thinking") {
        this.blocks.set(index, thinkingBlock(block));
        return;
      }
      if (block.type === "redacted_thinking") {
        this.blocks.set(index, redactedBlock(block));
        return;
      }
      this.blocks.set(index, {
        type: block.type || "text",
        id: block.id,
        name: block.name,
        input: block.input,
        text: typeof block.text === "string" ? block.text : "",
      });
      return;
    }
    if (event.type === "content_block_delta") {
      const index = typeof event.index === "number" ? event.index : 0;
      const block = this.blocks.get(index) ?? { type: "text", text: "" };
      const delta = event.delta && typeof event.delta === "object" ? event.delta as Record<string, unknown> : {};
      if (delta.type === "text_delta" && typeof delta.text === "string") {
        block.text = `${block.text || ""}${delta.text}`;
        this.text += delta.text;
        this.onText?.(delta.text);
      } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
        block.text = `${block.text || ""}${delta.partial_json}`;
      } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
        if (block.type !== "thinking") block.type = "thinking";
        block.thinking = `${block.thinking || ""}${delta.thinking}`;
      } else if (delta.type === "signature_delta" && typeof delta.signature === "string") {
        if (block.type !== "thinking") block.type = "thinking";
        block.signature = `${block.signature || ""}${delta.signature}`;
      }
      this.blocks.set(index, block);
      return;
    }
    if (event.type === "content_block_stop") {
      const index = typeof event.index === "number" ? event.index : undefined;
      if (index === undefined) this.sealOpenTools();
      else this.seal(index);
      return;
    }
    if (event.type === "message_stop") this.sealOpenTools();
  }

  private seal(index: number) {
    const block = this.blocks.get(index);
    if (!block) return;
    this.blocks.delete(index);
    if (block.type === "tool_use") {
      let input: unknown = block.input ?? {};
      if (typeof block.text === "string" && block.text.trim()) {
        try {
          input = JSON.parse(block.text);
        } catch {
          input = {};
        }
      }
      const id = block.id || `tool_${index}`;
      const name = block.name || "";
      this.blocksOut.push({ type: "tool_use", id, name, input });
      if (name) this.tools.push({ id, name, input });
      return;
    }
    if (block.type === "text") {
      this.blocksOut.push({ type: "text", text: block.text || "" });
      return;
    }
    if (block.type === "thinking") {
      this.blocksOut.push(thinkingBlock(block));
      return;
    }
    if (block.type === "redacted_thinking") this.blocksOut.push(redactedBlock(block));
  }

  private sealOpenTools() {
    for (const index of [...this.blocks.keys()]) this.seal(index);
  }
}

export async function readAnthropicMessage(response: Response, onText?: (delta: string) => void): Promise<{ blocks: Block[]; tools: ToolUse[]; text: string }> {
  const type = response.headers.get("content-type") || "";
  if (!type.includes("text/event-stream")) {
    const body = await response.json() as { content?: Block[] };
    const reader = new AnthropicMessageReader(onText);
    for (const [index, block] of (body.content ?? []).entries()) {
      if (block.type === "text" && block.text) {
        reader.text += block.text;
        onText?.(block.text);
        reader.blocksOut.push({ type: "text", text: block.text });
      } else if (block.type === "tool_use") {
        reader.blocksOut.push(block);
        if (block.name && block.id) {
          reader.tools.push({ id: block.id, name: block.name, input: block.input });
        }
      } else if (block.type === "thinking") {
        reader.blocksOut.push(thinkingBlock(block));
      } else if (block.type === "redacted_thinking") {
        reader.blocksOut.push(redactedBlock(block));
      }
      void index;
    }
    return { blocks: reader.blocksOut, tools: reader.tools, text: reader.text };
  }
  const reader = new AnthropicMessageReader(onText);
  const stream = response.body?.getReader();
  if (!stream) return { blocks: [], tools: [], text: "" };
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await stream.read();
    if (done) break;
    reader.push(decoder.decode(value, { stream: true }));
  }
  reader.finish();
  return { blocks: reader.blocksOut, tools: reader.tools, text: reader.text };
}

async function postAnthropic(input: {
  apiKey: string;
  model: string;
  system: string;
  messages: unknown[];
  effort?: ScoutEffort | null;
  fetchImpl: FetchImpl;
  tools?: readonly unknown[] | null;
  toolChoice?: "none" | null;
  signal?: AbortSignal;
}): Promise<Response> {
  const response = await input.fetchImpl("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": input.apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify(anthropicBody({
      model: input.model,
      system: input.system,
      messages: input.messages,
      effort: input.effort,
      tools: input.tools,
      toolChoice: input.toolChoice,
    })),
    signal: input.signal,
  });
  if (!response.ok) {
    await logModelFailure(response);
    throw new Error("Scout could not reply just now.");
  }
  return response;
}

/** Drop values that look like keys or tokens, then keep a short slice of the provider body. */
export function redactProviderError(detail: string): string {
  return detail
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, "[redacted]")
    .replace(/\b(bearer\s+)[A-Za-z0-9._-]{6,}/gi, "$1[redacted]")
    .replace(/\b((?:api[_-]?key|token|secret|authorization|password)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1[redacted]")
    .slice(0, 300);
}

async function logModelFailure(response: Response) {
  const detail = await response.text().catch(() => "");
  console.error(`Scout model call failed ${response.status} ${redactProviderError(detail)}`);
}

const TOOL_ROUND_LIMIT = 4;
/** Reserved for the words round so a long tool round cannot eat it. The job stays under the 120s stale limit. */
export const WORDS_ROUND_MS = 25_000;
/** One model call cannot run longer than this. An in-flight call is aborted so the words round still fits. */
export const TOOL_CALL_CAP_MS = 45_000;
const MIN_CALL_MS = 8_000;
const SPEAK_AFTER_ISSUES = "Reply to the client in plain words in this message, such as what you kept or changed. Do not quote issue codes. Do not say that two records disagree or that something is still flagged.";
const SPEAK_NOW = "Reply to the client in plain words in this message. If there is no draft yet, continue the conversation. Do not quote issue codes.";

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function listLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

/** A bare runnability object is not a reason to continue. Blocking steps, warnings, or issues are. */
export function toolNeedsAnotherTurn(result: unknown): boolean {
  const row = record(result);
  if (!row) return false;
  if (listLength(row.warnings) > 0 || listLength(row.issues) > 0) return true;
  return runnabilityNeedsWords(row);
}

/** Search and draft rounds stop early so the words round still fits before the job goes stale. */
export function roomForToolRound(now: number, deadlineAt: number, wordsMs = WORDS_ROUND_MS): boolean {
  return modelCallBudget(now, deadlineAt, false, wordsMs) !== null;
}

export function roomForWordsRound(now: number, deadlineAt: number): boolean {
  return modelCallBudget(now, deadlineAt, true) !== null;
}

/**
 * How long this model call may run. Null means do not start it:
 * a tool call must leave the words round, and neither may start with under eight seconds left.
 * The whole turn, including homework before this deadline, stays under the 120s stale limit.
 */
export function modelCallBudget(now: number, deadlineAt: number, wordsOnly: boolean, wordsMs = WORDS_ROUND_MS): number | null {
  const remaining = deadlineAt - now;
  const allowance = wordsOnly ? remaining : remaining - wordsMs;
  if (allowance < MIN_CALL_MS) return null;
  return Math.min(wordsOnly ? remaining : TOOL_CALL_CAP_MS, allowance);
}

function callWasAborted(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || /aborted/i.test(err.message));
}

export async function completeScout(input: {
  provider: "anthropic" | "openai";
  apiKey: string;
  model: string;
  system: string;
  messages: ScoutMessage[];
  effort?: ScoutEffort | null;
  fetchImpl?: FetchImpl;
  onText?: (delta: string) => void;
  onTool?: (tool: ToolUse) => Promise<unknown>;
  tools?: readonly unknown[];
  /** Absolute time after which tool rounds must stop. The words round may still run until this instant. */
  deadlineAt?: number;
}): Promise<string> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const messages = input.messages.length > 0 ? input.messages : [{ role: "user" as const, content: "The client opened Talk to Scout." }];
  if (input.provider === "anthropic") {
    let conversation: unknown[] = messages;
    let lastText = "";
    let pendingWords = false;
    const deadlineAt = input.deadlineAt ?? Number.POSITIVE_INFINITY;
    const roundLog: Array<{ tools: string[]; text_len: number; words_only: boolean }> = [];
    let finish = "round_budget";
    for (let round = 0; round < TOOL_ROUND_LIMIT; round += 1) {
      const now = Date.now();
      const wordsOnly = pendingWords;
      const budget = modelCallBudget(now, deadlineAt, wordsOnly);
      if (budget === null) {
        finish = "time_budget";
        break;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), budget);
      let turn: { blocks: Block[]; tools: ToolUse[]; text: string };
      try {
        turn = await readAnthropicMessage(await postAnthropic({
          ...input,
          messages: conversation,
          fetchImpl,
          tools: input.tools,
          toolChoice: wordsOnly ? "none" : null,
          signal: controller.signal,
        }));
      } catch (err) {
        if (!callWasAborted(err)) throw err;
        if (!wordsOnly && !lastText.trim() && modelCallBudget(Date.now(), deadlineAt, true) !== null) {
          pendingWords = true;
          conversation = [...conversation, { role: "user", content: SPEAK_NOW }];
          continue;
        }
        finish = "time_budget";
        break;
      } finally {
        clearTimeout(timer);
      }
      roundLog.push({ tools: turn.tools.map((tool) => tool.name), text_len: turn.text.trim().length, words_only: wordsOnly });
      if (turn.text.trim()) lastText = turn.text;
      if (wordsOnly) {
        finish = lastText.trim() ? "text" : "words_round_empty";
        break;
      }
      if (turn.tools.length === 0 || !input.onTool) {
        if (!lastText.trim() && modelCallBudget(Date.now(), deadlineAt, true) !== null) {
          pendingWords = true;
          conversation = [...conversation, { role: "user", content: SPEAK_NOW }];
          continue;
        }
        finish = lastText.trim() ? "text" : "no_tools";
        break;
      }
      const results: Array<{ type: string; tool_use_id?: string; content?: string; text?: string }> = [];
      let saved = false;
      let needsWords = false;
      for (const tool of turn.tools) {
        const result = await input.onTool(tool);
        if (tool.name === "submit_sequences" && result && typeof result === "object" && (result as { ok?: boolean }).ok === true && !toolNeedsAnotherTurn(result)) saved = true;
        if (toolNeedsAnotherTurn(result)) needsWords = true;
        results.push({
          type: "tool_result",
          tool_use_id: tool.id,
          content: JSON.stringify(result),
        });
      }
      if (saved && !needsWords) {
        finish = "saved";
        break;
      }
      if (needsWords) {
        pendingWords = true;
        results.push({ type: "text", text: SPEAK_AFTER_ISSUES });
      }
      conversation = [...conversation, { role: "assistant", content: turn.blocks }, { role: "user", content: results }];
    }
    console.info(JSON.stringify({
      event: "scout_model",
      rounds: roundLog.length,
      tools: roundLog.map((item) => item.tools),
      text_lens: roundLog.map((item) => item.text_len),
      words_only: roundLog.map((item) => item.words_only),
      finish,
      text_len: lastText.trim().length,
    }));
    return lastText;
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
  if (!response.ok) {
    await logModelFailure(response);
    throw new Error("Scout could not reply just now.");
  }
  return textFromOpenAI(await response.json());
}
