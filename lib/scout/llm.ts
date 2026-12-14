import type { ScoutMessage } from "@/lib/scout/limiter";
import { EMPTY_REPLY, TIME_CAP_LINE } from "@/lib/scout/recover";
import { SUBMIT_SEQUENCES_TOOL, type ToolUse } from "@/lib/scout/tool";

/** Claude API id for Opus 5.5. A fixed id with no date suffix. SCOUT_LLM_MODEL overrides it. */
export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";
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

export type ScoutSystem = string | {
  static: string;
  /** Whole data block, for callers that still read one string. */
  data?: string;
  /** Stable for this chat. Cached ahead of the messages. */
  stable?: string;
  /** Changes between turns. Sent after the latest message, outside the cached prefix. */
  turn?: string;
};

const CACHE = { type: "ephemeral" } as const;

/** Four is the provider limit: tools, playbook, pipeline snapshot, latest message. */
export function systemBlocks(system: ScoutSystem): Array<{ type: "text"; text: string; cache_control: { type: "ephemeral" } }> {
  if (typeof system === "string") {
    return [{ type: "text", text: system, cache_control: CACHE }];
  }
  const blocks = [{ type: "text" as const, text: system.static, cache_control: CACHE }];
  const stable = system.stable?.trim();
  if (stable) blocks.push({ type: "text", text: stable, cache_control: CACHE });
  return blocks;
}

function turnNoteOf(system: ScoutSystem): string {
  if (typeof system === "string") return "";
  if (system.turn?.trim()) return system.turn.trim();
  if (!system.stable?.trim() && system.data?.trim()) return system.data.trim();
  return "";
}

function withoutCache(value: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...value };
  delete copy.cache_control;
  return copy;
}

function withLastToolCache(tools: readonly unknown[]): unknown[] {
  return tools.map((tool, index) => {
    if (!tool || typeof tool !== "object") return tool;
    const copy = withoutCache(tool as Record<string, unknown>);
    if (index === tools.length - 1) copy.cache_control = CACHE;
    return copy;
  });
}

function contentBlocks(content: unknown): Array<Record<string, unknown>> {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [];
  return content.flatMap((block) => {
    if (typeof block === "string") return [{ type: "text", text: block }];
    if (block && typeof block === "object") return [withoutCache(block as Record<string, unknown>)];
    return [];
  });
}

/**
 * The per-turn block stays on the user message that started the job.
 * Moving it onto a later tool_result changes the prefix a thinking block was signed against.
 * The cache breakpoint stays on the last message. cache_control is not part of that prefix.
 */
function withLatestMessageCache(messages: unknown[], turnNote: string, turnAt?: number): unknown[] {
  const pin = turnAt != null && turnAt >= 0 && turnAt < messages.length ? turnAt : messages.length - 1;
  return messages.map((message, index) => {
    if (!message || typeof message !== "object") return message;
    const row = { ...(message as Record<string, unknown>) };
    const blocks = contentBlocks(row.content);
    const withNote = index === pin && turnNote ? [...blocks, { type: "text", text: turnNote }] : blocks;
    const last = index === messages.length - 1;
    if (!last || withNote.length === 0) {
      row.content = withNote;
      return row;
    }
    const noteHere = index === pin && Boolean(turnNote) && withNote.length > 1;
    const cacheAt = noteHere ? withNote.length - 2 : withNote.length - 1;
    row.content = withNote.map((block, blockIndex) => (
      blockIndex === cacheAt ? { ...block, cache_control: CACHE } : block
    ));
    return row;
  });
}

function openAiSystem(system: ScoutSystem): string {
  if (typeof system === "string") return system;
  const rest = system.data?.trim() || [system.stable, system.turn].filter((item) => item?.trim()).join("\n\n");
  return rest ? `${system.static}\n\n${rest}` : system.static;
}

function stripCacheKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => stripCacheKeys(item));
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key === "cache_control") continue;
    out[key] = stripCacheKeys(item);
  }
  return out;
}

/** Tools, stable system blocks, and messages through `messageCount`, stopping at each cache breakpoint. */
export function anthropicCachePrefix(body: Record<string, unknown>, messageCount: number): string {
  const messages = Array.isArray(body.messages) ? body.messages.slice(0, messageCount) : [];
  const trimmed = messages.map((message) => {
    if (!message || typeof message !== "object") return message;
    const row = { ...(message as Record<string, unknown>) };
    if (Array.isArray(row.content)) {
      const at = row.content.findIndex((block) => block && typeof block === "object" && "cache_control" in (block as object));
      row.content = at >= 0 ? row.content.slice(0, at + 1) : row.content;
    }
    return stripCacheKeys(row);
  });
  return JSON.stringify({
    tools: stripCacheKeys(body.tools),
    system: stripCacheKeys(body.system),
    messages: trimmed,
  });
}

export function anthropicBody(input: {
  model: string;
  system: ScoutSystem;
  messages: unknown[];
  effort?: ScoutEffort | null;
  stream?: boolean;
  tools?: readonly unknown[] | null;
  maxTokens?: number;
  /**
   * "none" is Anthropic's ToolChoiceNone: the same tools stay on the request,
   * and the model may only speak. Required once the history holds tool blocks.
   * https://platform.claude.com/docs/en/api/messages
   */
  toolChoice?: "none" | null;
  /** Index of the user message that opened this job. The per-turn block stays on it. */
  turnAt?: number;
}): Record<string, unknown> {
  const tools = input.tools === null ? undefined : withLastToolCache(input.tools ?? [SUBMIT_SEQUENCES_TOOL]);
  const body: Record<string, unknown> = {
    model: input.model,
    max_tokens: input.maxTokens ?? ANTHROPIC_MAX_TOKENS,
    system: systemBlocks(input.system),
    ...(tools ? { tools } : {}),
    ...(input.toolChoice === "none" ? { tool_choice: { type: "none" } } : {}),
    // 2026-10-21 accepts this only with the thinking-binding-controls beta header.
    thinking: {
      type: "adaptive",
      block_binding: { prefix_mismatch_behavior: "drop_block" },
    },
    messages: withLatestMessageCache(input.messages, turnNoteOf(input.system), input.turnAt),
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
  stopReason: string | null = null;
  outputTokens: number | null = null;
  inputTokens: number | null = null;
  cacheCreationTokens: number | null = null;
  cacheReadTokens: number | null = null;
  readonly blockCounts: Record<string, number> = {};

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
    if (event.type === "message_delta") {
      const delta = event.delta && typeof event.delta === "object" ? event.delta as Record<string, unknown> : {};
      if (typeof delta.stop_reason === "string") this.stopReason = delta.stop_reason;
      const usage = event.usage && typeof event.usage === "object" ? event.usage as Record<string, unknown> : {};
      this.readUsage(usage);
      return;
    }
    if (event.type === "message_start") {
      const message = event.message && typeof event.message === "object" ? event.message as Record<string, unknown> : {};
      const usage = message.usage && typeof message.usage === "object" ? message.usage as Record<string, unknown> : {};
      this.readUsage(usage);
      return;
    }
    if (event.type === "message_stop") this.sealOpenTools();
  }

  private seal(index: number) {
    const block = this.blocks.get(index);
    if (!block) return;
    this.blocks.delete(index);
    const kind = block.type || "unknown";
    this.blockCounts[kind] = (this.blockCounts[kind] ?? 0) + 1;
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

  readUsage(usage: Record<string, unknown>) {
    if (typeof usage.output_tokens === "number") this.outputTokens = usage.output_tokens;
    if (typeof usage.input_tokens === "number") this.inputTokens = usage.input_tokens;
    if (typeof usage.cache_creation_input_tokens === "number") this.cacheCreationTokens = usage.cache_creation_input_tokens;
    if (typeof usage.cache_read_input_tokens === "number") this.cacheReadTokens = usage.cache_read_input_tokens;
  }
}

export type AnthropicRoundMeta = {
  stopReason: string | null;
  outputTokens: number | null;
  inputTokens: number | null;
  cacheCreationTokens: number | null;
  cacheReadTokens: number | null;
  blocks: Record<string, number>;
};

function metaFrom(reader: AnthropicMessageReader): AnthropicRoundMeta {
  return {
    stopReason: reader.stopReason,
    outputTokens: reader.outputTokens,
    inputTokens: reader.inputTokens,
    cacheCreationTokens: reader.cacheCreationTokens,
    cacheReadTokens: reader.cacheReadTokens,
    blocks: { ...reader.blockCounts },
  };
}

export async function readAnthropicMessage(response: Response, onText?: (delta: string) => void, onBytes?: () => void): Promise<{ blocks: Block[]; tools: ToolUse[]; text: string; meta: AnthropicRoundMeta }> {
  const type = response.headers.get("content-type") || "";
  if (!type.includes("text/event-stream")) {
    const body = await response.json() as { content?: Block[]; stop_reason?: unknown; usage?: Record<string, unknown> };
    const reader = new AnthropicMessageReader(onText);
    if (typeof body.stop_reason === "string") reader.stopReason = body.stop_reason;
    if (body.usage && typeof body.usage === "object") reader.readUsage(body.usage);
    for (const [index, block] of (body.content ?? []).entries()) {
      const kind = block.type || "unknown";
      reader.blockCounts[kind] = (reader.blockCounts[kind] ?? 0) + 1;
      if (block.type === "text" && block.text) {
        reader.text += block.text;
        onText?.(block.text);
        reader.blocksOut.push({ type: "text", text: block.text });
      } else if (block.type === "tool_use") {
        reader.blocksOut.push(block);
        if (block.name && block.id) {
          reader.tools.push({ id: block.id, name: block.name, input: block.input });
        }
      } else if (block.type === "thinking" || block.type === "redacted_thinking") {
        reader.blocksOut.push({ ...block });
      }
      void index;
    }
    onBytes?.();
    return { blocks: reader.blocksOut, tools: reader.tools, text: reader.text, meta: metaFrom(reader) };
  }
  const reader = new AnthropicMessageReader(onText);
  const stream = response.body?.getReader();
  if (!stream) return { blocks: [], tools: [], text: "", meta: metaFrom(reader) };
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await stream.read();
    if (done) break;
    onBytes?.();
    reader.push(decoder.decode(value, { stream: true }));
  }
  reader.finish();
  return { blocks: reader.blocksOut, tools: reader.tools, text: reader.text, meta: metaFrom(reader) };
}

async function postAnthropic(input: {
  apiKey: string;
  model: string;
  system: ScoutSystem;
  messages: unknown[];
  effort?: ScoutEffort | null;
  fetchImpl: FetchImpl;
  tools?: readonly unknown[] | null;
  toolChoice?: "none" | null;
  maxTokens?: number;
  signal?: AbortSignal;
  turnAt?: number;
}): Promise<Response> {
  const response = await input.fetchImpl("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": input.apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
      "anthropic-beta": "thinking-binding-controls-2026-08-01",
    },
    body: JSON.stringify(anthropicBody({
      model: input.model,
      system: input.system,
      messages: input.messages,
      effort: input.effort,
      maxTokens: input.maxTokens,
      tools: input.tools,
      toolChoice: input.toolChoice,
      turnAt: input.turnAt,
    })),
    signal: input.signal,
  });
  if (!response.ok) {
    const logged = await logModelFailure(response);
    const failure = new Error("Scout could not reply just now.") as Error & { status?: number; providerLimit?: boolean };
    failure.name = "ModelRoundError";
    failure.status = response.status;
    failure.providerLimit = logged.providerLimit;
    throw failure;
  }
  return response;
}

/** Drop values that look like keys or tokens, then keep a short slice of the provider body. */
export function redactProviderError(detail: string): string {
  return detail
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, "[redacted]")
    .replace(/\b(bearer\s+)[A-Za-z0-9._-]{6,}/gi, "$1[redacted]")
    .replace(/\b((?:api[_-]?key|token|secret|authorization|password)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1[redacted]")
    .slice(0, 1000);
}

async function logModelFailure(response: Response): Promise<{ providerLimit: boolean }> {
  const detail = await response.text().catch(() => "");
  const requestId = response.headers.get("request-id") || "";
  console.error(`Scout model call failed ${response.status} request_id=${requestId.slice(0, 120)} ${redactProviderError(detail)}`);
  return { providerLimit: /invalid_request_error/i.test(detail) && /usage limit/i.test(detail) };
}

const TOOL_ROUND_LIMIT = 4;
/** Reserved for the words round so a long tool round cannot eat it. The job stays under the 120s stale limit. */
export const WORDS_ROUND_MS = 25_000;
/** Planning cap for starting a tool round. A round that is still streaming may run longer. */
export const TOOL_CALL_CAP_MS = 45_000;
const MIN_CALL_MS = 8_000;
/** Silence between streamed chunks. A draft that is still arriving is not cut off at the planning cap. */
const TOOL_IDLE_MS = 20_000;
const TOOL_HARD_MS = 90_000;
const TOOL_MAX_TOKENS = 8_000;
const WORDS_MAX_TOKENS = 4_096;

function withoutThinking(blocks: Block[]): Block[] {
  return blocks.filter((block) => block.type !== "thinking" && block.type !== "redacted_thinking");
}

/** An assistant message that is only thinking is rejected. Keep the other blocks, in order. */
function speakableBlocks(blocks: Block[]): Block[] {
  return withoutThinking(blocks).filter((block) => block.type !== "text" || Boolean(block.text?.trim()));
}


/** Append a note. Thinking blocks are passed back whole, signatures included, in their original order. */
function withUserNote(conversation: unknown[], note: string, assistant?: Block[]): unknown[] {
  const next = assistant && assistant.length > 0 ? [...conversation, { role: "assistant", content: assistant }] : conversation;
  const last = next[next.length - 1] as { role?: string; content?: unknown } | undefined;
  if (last?.role === "user" && typeof last.content === "string") {
    return [...next.slice(0, -1), { role: "user", content: `${last.content}\n\n${note}` }];
  }
  if (last?.role === "user" && Array.isArray(last.content)) {
    return [...next.slice(0, -1), { role: "user", content: [...last.content, { type: "text", text: note }] }];
  }
  return [...next, { role: "user", content: note }];
}
const SPEAK_AFTER_ISSUES = "Reply to the client in plain words in this message, such as what you kept or changed. Do not quote issue codes. Do not say that two records disagree or that something is still flagged.";
const SPEAK_NOW = "Reply to the client in plain words in this message. If there is no draft yet, continue the conversation. Do not quote issue codes.";
const SPEAK_PLAIN = "Reply to the client in plain text in this message. Do not return only your thinking.";
const WORDS_RETRY = "Reply to the client in two or three sentences.";
const DRAFT_NUDGE = "The client asked for the draft and there is no draft yet. Call update_draft in this turn before you reply. Do not say the draft is coming.";
const FIX_THEN_SPEAK = "Fix the draft before saving, then reply to the client in plain words. Put the contact lookup after the fit step and call submit_sequences again. Do not mention a form. Do not quote issue codes.";
/** Shown when a turn runs out of time. It is not stored as Scout's reply. */
export const TIME_CAP_REPLY = TIME_CAP_LINE;

type RoundLog = {
  tools: string[];
  text_len: number;
  words_only: boolean;
  aborted?: boolean;
  elapsed?: number;
  stop_reason?: string | null;
  output_tokens?: number | null;
  blocks?: Record<string, number>;
  empty_reason?: string;
};

/** What the model reads when a tool throws. Nothing is claimed, and the model still speaks. */
export const TOOL_THREW_RESULT = {
  ok: false,
  shown: false,
  changed: false,
  error: "That step failed, so nothing changed. The client still sees the previous draft. Do not say it worked or is on its way. Tell the client in plain words that it did not go through, and offer to try again.",
} as const;

/** Stop a tool before the words round, and cancel its RPC when the job signal fires. */
async function runBoundedTool(
  onTool: (tool: ToolUse, signal: AbortSignal) => Promise<unknown>,
  tool: ToolUse,
  deadlineAt: number,
  now: () => number,
  parent: AbortSignal | undefined,
  onHeartbeat?: () => void,
): Promise<unknown> {
  const child = new AbortController();
  const wait = Math.max(0, deadlineAt - WORDS_ROUND_MS - now());
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finished = false;
  let finish = () => undefined;
  const timed = new Promise<{ ok: false; error: "timed_out" }>((resolve) => {
    finish = () => {
      if (finished) return;
      finished = true;
      child.abort();
      resolve({ ok: false, error: "timed_out" });
    };
    timer = setTimeout(finish, wait);
    parent?.addEventListener("abort", finish);
    if (parent?.aborted) finish();
  });
  const beat = setInterval(() => onHeartbeat?.(), 15_000);
  onHeartbeat?.();
  try {
    return await Promise.race([
      onTool(tool, child.signal).then((value) => {
        finished = true;
        return value;
      }, (err: unknown) => {
        finished = true;
        // A time-out or a cancelled turn belongs to the turn. Anything else a tool throws is told to
        // the model as a failed call, so the turn can still answer and the chat is not left stuck.
        const name = err instanceof Error ? err.name : "";
        if (name === "ScoutCallTimeout" || parent?.aborted || callWasAborted(err)) throw err;
        console.error(JSON.stringify({
          event: "scout_tool_threw",
          tool: tool.name.slice(0, 40),
          error: name.slice(0, 40) || "Error",
          message: (err instanceof Error ? err.message : "").replace(/\s+/g, " ").slice(0, 160),
        }));
        return TOOL_THREW_RESULT;
      }),
      timed,
    ]);
  } finally {
    finished = true;
    if (timer) clearTimeout(timer);
    parent?.removeEventListener("abort", finish);
    clearInterval(beat);
    onHeartbeat?.();
  }
}

function watchAbort(controller: AbortController, hardMs: number, idleMs: number) {
  const started = Date.now();
  let idleTimer = setTimeout(() => controller.abort(), Math.min(idleMs, hardMs));
  const hardTimer = setTimeout(() => controller.abort(), hardMs);
  return {
    touch() {
      clearTimeout(idleTimer);
      const left = hardMs - (Date.now() - started);
      if (left <= 0) return;
      idleTimer = setTimeout(() => controller.abort(), Math.min(idleMs, left));
    },
    stop() {
      clearTimeout(idleTimer);
      clearTimeout(hardTimer);
    },
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function listLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

/** A successful submit is finished. Warnings on that result are not another round. */
export function submitSucceeded(name: string, result: unknown): boolean {
  if (name !== "submit_sequences" && name !== "submit_edits") return false;
  const row = record(result);
  return row?.ok === true && row.submitted === true;
}

/** A bare runnability object is not a reason to continue. Info notes are not either. An error, a fix, or a warning is. */
export function toolNeedsAnotherTurn(result: unknown): boolean {
  const row = record(result);
  if (!row) return false;
  if (typeof row.error === "string" && row.error.trim()) return true;
  if (listLength(row.warnings) > 0 || listLength(row.issues) > 0) return true;
  return false;
}

/** update_draft came back with the draft unchanged: either refused, or a re-send that matched nothing new. */
export function draftCallChangedNothing(name: string, result: unknown): boolean {
  if (name !== "update_draft") return false;
  return record(result)?.changed === false;
}

const RETRY_DRAFT =
  "The draft did not change. Look at current_steps in that result, name each step you want to change by its key, send only those steps with their new client_label, and call update_draft once more. If it still cannot be done, tell the client plainly that it did not go through. Never say the draft is updated unless it changed.";

function resultMustFix(result: unknown): boolean {
  const row = record(result);
  if (!row) return false;
  const issues = Array.isArray(row.issues) ? row.issues.filter((item): item is string => typeof item === "string") : [];
  const error = typeof row.error === "string" ? row.error : "";
  return /Fix before saving/i.test([error, ...issues].join(" "));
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
/** A tool round stops 25 seconds before the deadline so the words round still fits. */
export function toolRoundCap(remaining: number, budget: number, wordsMs = WORDS_ROUND_MS): number {
  return Math.min(budget, Math.max(0, remaining - wordsMs));
}

export function modelCallBudget(now: number, deadlineAt: number, wordsOnly: boolean, wordsMs = WORDS_ROUND_MS): number | null {
  const remaining = deadlineAt - now;
  const allowance = wordsOnly ? remaining : remaining - wordsMs;
  if (allowance < MIN_CALL_MS) return null;
  return Math.min(wordsOnly ? remaining : TOOL_CALL_CAP_MS, allowance);
}

function emptyWordsReason(blocks: Block[], stopReason: string | null | undefined): string {
  if (stopReason === "max_tokens") return "max_tokens";
  if (blocks.length > 0 && withoutThinking(blocks).length === 0) return "thinking_only";
  return stopReason || "no_text";
}

function callWasAborted(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || /aborted/i.test(err.message));
}

export async function completeScout(input: {
  provider: "anthropic" | "openai";
  apiKey: string;
  model: string;
  system: ScoutSystem;
  messages: ScoutMessage[];
  effort?: ScoutEffort | null;
  fetchImpl?: FetchImpl;
  onText?: (delta: string) => void;
  onTool?: (tool: ToolUse, signal: AbortSignal) => Promise<unknown>;
  onHeartbeat?: () => void;
  tools?: readonly unknown[];
  /** Absolute time after which tool rounds must stop. The words round may still run until this instant. */
  deadlineAt?: number;
  /** Aborted when the job watchdog fires, or when the client cancels. Stops the model call and any tool still running. */
  signal?: AbortSignal;
  /** When set, a text-only round is nudged to call this tool. The request stays on tool_choice auto. */
  requireTool?: string;
  /** Hashed job id for the model log. */
  jobLogId?: string;
  /** The job was cancelled. Do not start another tool. */
  cancelled?: () => Promise<boolean>;
  /** Test clock. Production uses Date.now. */
  clock?: () => number;
  /** Test overrides for the abort timers. */
  limits?: { toolMs?: number; idleMs?: number };
  /** Told how the model loop ended, and why a words round came back empty. */
  onOutcome?: (outcome: { finish: string; emptyReasons: string[] }) => void;
}): Promise<string> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const messages = input.messages.length > 0 ? input.messages : [{ role: "user" as const, content: "The client opened Talk to Scout." }];
  const turnAt = messages.length - 1;
  if (input.provider === "anthropic") {
    let conversation: unknown[] = messages;
    let lastText = "";
    let pendingWords = false;
    let emptyWordsRetried = false;
    let wordsPrompt = SPEAK_NOW;
    let draftNudged = false;
    let oweDraftSpeech = false;
    let forcedDraftSpeech = false;
    let draftRetried = false;
    const deadlineAt = input.deadlineAt ?? Number.POSITIVE_INFINITY;
    const now = () => input.clock?.() ?? Date.now();
    const outOfTime = () => input.signal?.aborted === true || deadlineAt - now() < MIN_CALL_MS;
    const roundLog: RoundLog[] = [];
    const toolMs: Array<{ name: string; ms: number }> = [];
    const usage = { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 };
    let finish = "round_budget";
    for (let round = 0; round < TOOL_ROUND_LIMIT; round += 1) {
      if (input.signal?.aborted) {
        if (!lastText.trim()) lastText = TIME_CAP_REPLY;
        finish = "time_budget";
        break;
      }
      let wordsOnly = pendingWords;
      const remaining = deadlineAt - now();
      let budget = modelCallBudget(now(), deadlineAt, wordsOnly);
      if (budget === null && !lastText.trim() && remaining >= MIN_CALL_MS) {
        wordsOnly = true;
        pendingWords = true;
        budget = Math.min(remaining, WORDS_ROUND_MS);
      }
      if (budget === null) {
        if (!lastText.trim()) lastText = outOfTime() ? TIME_CAP_REPLY : EMPTY_REPLY;
        finish = outOfTime() ? "time_budget" : "empty_reply";
        break;
      }
      const controller = new AbortController();
      const stopForTurn = () => controller.abort();
      input.signal?.addEventListener("abort", stopForTurn, { once: true });
      if (input.signal?.aborted) controller.abort();
      const hardMs = wordsOnly ? budget : (input.limits?.toolMs ?? Math.min(TOOL_HARD_MS, toolRoundCap(remaining, budget)));
      const idleMs = wordsOnly ? hardMs : (input.limits?.idleMs ?? TOOL_IDLE_MS);
      const watchdog = watchAbort(controller, hardMs, idleMs);
      const startedAt = Date.now();
      input.onHeartbeat?.();
      const beat = setInterval(() => input.onHeartbeat?.(), 15_000);
      let turn: { blocks: Block[]; tools: ToolUse[]; text: string; meta: AnthropicRoundMeta };
      try {
        turn = await readAnthropicMessage(await postAnthropic({
          ...input,
          messages: conversation,
          turnAt,
          fetchImpl,
          tools: input.tools,
          toolChoice: wordsOnly ? "none" : null,
          effort: wordsOnly ? "low" : "low",
          maxTokens: wordsOnly ? WORDS_MAX_TOKENS : TOOL_MAX_TOKENS,
          signal: controller.signal,
        }), input.onText, () => watchdog.touch());
      } catch (err) {
        if (!callWasAborted(err)) {
          const status = typeof (err as { status?: unknown }).status === "number" ? (err as { status: number }).status : 0;
          const errorType = err instanceof Error ? err.name : "Error";
          const providerLimit = (err as { providerLimit?: boolean }).providerLimit === true;
          console.info(JSON.stringify({
            event: "scout_model",
            ...(input.jobLogId ? { job: input.jobLogId } : {}),
            finish: providerLimit ? "provider_limit" : "model_error",
            status,
            error: errorType,
            round,
            rounds: roundLog.length,
            tools: roundLog.map((item) => item.tools),
            text_lens: roundLog.map((item) => item.text_len),
          }));
          if (oweDraftSpeech && !forcedDraftSpeech && !providerLimit && deadlineAt - now() >= MIN_CALL_MS) {
            forcedDraftSpeech = true;
            pendingWords = true;
            wordsPrompt = SPEAK_NOW;
            conversation = withUserNote(conversation, SPEAK_NOW);
            continue;
          }
          throw err;
        }
        roundLog.push({ tools: [], text_len: 0, words_only: wordsOnly, aborted: true, elapsed: Date.now() - startedAt });
        if (input.signal?.aborted || deadlineAt - now() < MIN_CALL_MS) {
          if (!lastText.trim()) lastText = TIME_CAP_REPLY;
          finish = "time_budget";
          break;
        }
        const left = deadlineAt - now();
        if (!wordsOnly && !lastText.trim() && left >= MIN_CALL_MS && roomForToolRound(now(), deadlineAt)) continue;
        if (!wordsOnly && !lastText.trim() && left >= MIN_CALL_MS) {
          pendingWords = true;
          wordsPrompt = SPEAK_NOW;
          conversation = withUserNote(conversation, SPEAK_NOW);
          continue;
        }
        if (wordsOnly && !lastText.trim() && !emptyWordsRetried && left >= MIN_CALL_MS) {
          emptyWordsRetried = true;
          pendingWords = true;
          wordsPrompt = WORDS_RETRY;
          conversation = withUserNote(conversation, WORDS_RETRY);
          continue;
        }
        if (!lastText.trim()) lastText = outOfTime() ? TIME_CAP_REPLY : EMPTY_REPLY;
        finish = outOfTime() ? "time_budget" : "empty_reply";
        break;
      } finally {
        clearInterval(beat);
        watchdog.stop();
        input.signal?.removeEventListener("abort", stopForTurn);
      }
      usage.input_tokens += turn.meta.inputTokens ?? 0;
      usage.cache_creation_input_tokens += turn.meta.cacheCreationTokens ?? 0;
      usage.cache_read_input_tokens += turn.meta.cacheReadTokens ?? 0;
      usage.output_tokens += turn.meta.outputTokens ?? 0;
      roundLog.push({
        tools: turn.tools.map((tool) => tool.name),
        text_len: turn.text.trim().length,
        words_only: wordsOnly,
        stop_reason: turn.meta.stopReason,
        output_tokens: turn.meta.outputTokens,
        blocks: turn.meta.blocks,
      });
      if (turn.text.trim()) lastText = turn.text;
      if (wordsOnly) {
        if (!lastText.trim()) {
          roundLog[roundLog.length - 1].empty_reason = emptyWordsReason(turn.blocks, turn.meta.stopReason);
        }
        if (!lastText.trim() && oweDraftSpeech && !forcedDraftSpeech && deadlineAt - now() >= MIN_CALL_MS) {
          forcedDraftSpeech = true;
          pendingWords = true;
          wordsPrompt = SPEAK_NOW;
          conversation = withUserNote(conversation, SPEAK_NOW, turn.blocks);
          continue;
        }
        if (!lastText.trim() && !emptyWordsRetried && deadlineAt - now() >= MIN_CALL_MS) {
          emptyWordsRetried = true;
          pendingWords = true;
          const thoughtOnly = emptyWordsReason(turn.blocks, turn.meta.stopReason) === "thinking_only";
          wordsPrompt = thoughtOnly ? SPEAK_PLAIN : WORDS_RETRY;
          conversation = withUserNote(conversation, wordsPrompt, turn.blocks);
          continue;
        }
        if (!lastText.trim()) lastText = outOfTime() ? TIME_CAP_REPLY : EMPTY_REPLY;
        finish = !lastText.trim() || lastText === EMPTY_REPLY ? "words_round_empty" : lastText === TIME_CAP_REPLY ? "time_budget" : "text";
        break;
      }
      if (input.requireTool && !draftNudged && !turn.tools.some((tool) => tool.name === input.requireTool)) {
        draftNudged = true;
        lastText = "";
        const spoken = speakableBlocks(turn.blocks);
        conversation = spoken.length > 0
          ? [...conversation, { role: "assistant", content: spoken }, { role: "user", content: DRAFT_NUDGE }]
          : withUserNote(conversation, DRAFT_NUDGE);
        continue;
      }
      if (turn.tools.length === 0 || !input.onTool) {
        if (!lastText.trim() && deadlineAt - now() >= MIN_CALL_MS) {
          pendingWords = true;
          const thoughtOnly = emptyWordsReason(turn.blocks, turn.meta.stopReason) === "thinking_only";
          wordsPrompt = thoughtOnly ? SPEAK_PLAIN : SPEAK_NOW;
          const prior = turn.blocks;
          conversation = prior.length > 0
            ? [...conversation, { role: "assistant", content: prior }, { role: "user", content: wordsPrompt }]
            : [...conversation, { role: "user", content: wordsPrompt }];
          continue;
        }
        if (!lastText.trim()) lastText = outOfTime() ? TIME_CAP_REPLY : EMPTY_REPLY;
        finish = lastText === TIME_CAP_REPLY ? "time_budget" : lastText === EMPTY_REPLY ? "empty_reply" : "text";
        break;
      }
      const results: Array<{ type: string; tool_use_id?: string; content?: string; text?: string }> = [];
      let saved = false;
      let needsWords = false;
      let mustFix = false;
      let retryDraft = false;
      for (const tool of turn.tools) {
        if (await input.cancelled?.()) {
          finish = "cancelled";
          break;
        }
        const toolStarted = Date.now();
        const result = await runBoundedTool(input.onTool, tool, deadlineAt, now, input.signal, input.onHeartbeat);
        toolMs.push({ name: tool.name, ms: Date.now() - toolStarted });
        if (submitSucceeded(tool.name, result)) saved = true;
        else if (resultMustFix(result)) mustFix = true;
        else if (draftCallChangedNothing(tool.name, result) && !draftRetried) retryDraft = true;
        else if (toolNeedsAnotherTurn(result)) needsWords = true;
        results.push({
          type: "tool_result",
          tool_use_id: tool.id,
          content: JSON.stringify(result),
        });
      }
      if (finish === "cancelled") break;
      const left = deadlineAt - now();
      const drafted = turn.tools.some((tool) => tool.name === "update_draft" || tool.name === "submit_sequences");
      const stopForTool = turn.meta.stopReason === "tool_use" || turn.tools.length > 0;
      if (!saved && drafted && !lastText.trim()) oweDraftSpeech = true;
      if (saved) {
        finish = "saved";
        break;
      }
      if (!lastText.trim() && left < MIN_CALL_MS && !(oweDraftSpeech && !forcedDraftSpeech)) {
        if (!lastText.trim()) lastText = outOfTime() ? TIME_CAP_REPLY : EMPTY_REPLY;
        finish = outOfTime() ? "time_budget" : "empty_reply";
        break;
      }
      const canTool = roomForToolRound(now(), deadlineAt);
      const retrying = retryDraft && !mustFix && canTool && !draftRetried;
      if (retrying) draftRetried = true;
      if (mustFix) {
        pendingWords = false;
        results.push({ type: "text", text: FIX_THEN_SPEAK });
      } else if (retrying) {
        pendingWords = false;
        results.push({ type: "text", text: RETRY_DRAFT });
      } else if (!lastText.trim() && (drafted || stopForTool && !canTool)) {
        pendingWords = true;
        wordsPrompt = needsWords ? SPEAK_AFTER_ISSUES : SPEAK_NOW;
        results.push({ type: "text", text: wordsPrompt });
      } else if (!lastText.trim() && canTool && !drafted && !needsWords) {
        pendingWords = false;
      } else if (needsWords || !lastText.trim()) {
        pendingWords = true;
        if (!lastText.trim() || needsWords) {
          wordsPrompt = needsWords && !mustFix ? SPEAK_AFTER_ISSUES : SPEAK_NOW;
          results.push({ type: "text", text: wordsPrompt });
        }
      }
      if (!mustFix && !retrying && (oweDraftSpeech || !canTool) && !lastText.trim()) pendingWords = true;
      conversation = [...conversation, { role: "assistant", content: turn.blocks }, { role: "user", content: results }];
    }
    console.info(JSON.stringify({
      event: "scout_model",
      ...(input.jobLogId ? { job: input.jobLogId } : {}),
      rounds: roundLog.length,
      tools: roundLog.map((item) => item.tools),
      text_lens: roundLog.map((item) => item.text_len),
      words_only: roundLog.map((item) => item.words_only),
      stop_reason: roundLog.map((item) => item.stop_reason ?? null),
      output_tokens: roundLog.map((item) => item.output_tokens ?? null),
      blocks: roundLog.map((item) => item.blocks ?? {}),
      aborted: roundLog.filter((item) => item.aborted).map((item) => ({ aborted: true, elapsed: item.elapsed })),
      tool_ms: toolMs,
      usage,
      finish,
      ...(roundLog.some((item) => item.empty_reason) ? { empty_reason: roundLog.flatMap((item) => item.empty_reason ? [item.empty_reason] : []) } : {}),
      text_len: lastText.trim().length,
    }));
    try {
      input.onOutcome?.({ finish, emptyReasons: roundLog.flatMap((item) => item.empty_reason ? [item.empty_reason] : []) });
    } catch {
      // A report that cannot be made never changes the turn.
    }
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
      messages: [{ role: "system", content: openAiSystem(input.system) }, ...messages],
    }),
  });
  if (!response.ok) {
    await logModelFailure(response);
    throw new Error("Scout could not reply just now.");
  }
  return textFromOpenAI(await response.json());
}
