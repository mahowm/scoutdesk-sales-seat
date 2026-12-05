import type { ScoutMessage } from "@/lib/scout/limiter";
import { EMPTY_REPLY, TIME_CAP_LINE } from "@/lib/scout/recover";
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
  maxTokens?: number;
  /**
   * "none" is Anthropic's ToolChoiceNone: the same tools stay on the request,
   * and the model may only speak. Required once the history holds tool blocks.
   * https://platform.claude.com/docs/en/api/messages
   */
  toolChoice?: "none" | { type: "tool"; name: string } | null;
  /** Words rounds must not spend the token budget on a thinking block. */
  thinking?: "disabled";
}): Record<string, unknown> {
  const tools = input.tools === null ? undefined : (input.tools ?? [SUBMIT_SEQUENCES_TOOL]);
  const body: Record<string, unknown> = {
    model: input.model,
    max_tokens: input.maxTokens ?? ANTHROPIC_MAX_TOKENS,
    system: [{
      type: "text",
      text: input.system,
      cache_control: { type: "ephemeral" },
    }],
    ...(tools ? { tools } : {}),
    ...(input.toolChoice === "none"
      ? { tool_choice: { type: "none" } }
      : input.toolChoice && typeof input.toolChoice === "object"
        ? { tool_choice: input.toolChoice }
        : {}),
    messages: input.messages,
    stream: input.stream !== false,
    ...(input.thinking === "disabled" ? { thinking: { type: "disabled" } } : {}),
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
      if (typeof usage.output_tokens === "number") this.outputTokens = usage.output_tokens;
      return;
    }
    if (event.type === "message_start") {
      const message = event.message && typeof event.message === "object" ? event.message as Record<string, unknown> : {};
      const usage = message.usage && typeof message.usage === "object" ? message.usage as Record<string, unknown> : {};
      if (typeof usage.output_tokens === "number") this.outputTokens = usage.output_tokens;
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
}

export type AnthropicRoundMeta = {
  stopReason: string | null;
  outputTokens: number | null;
  blocks: Record<string, number>;
};

function metaFrom(reader: AnthropicMessageReader): AnthropicRoundMeta {
  return { stopReason: reader.stopReason, outputTokens: reader.outputTokens, blocks: { ...reader.blockCounts } };
}

export async function readAnthropicMessage(response: Response, onText?: (delta: string) => void, onBytes?: () => void): Promise<{ blocks: Block[]; tools: ToolUse[]; text: string; meta: AnthropicRoundMeta }> {
  const type = response.headers.get("content-type") || "";
  if (!type.includes("text/event-stream")) {
    const body = await response.json() as { content?: Block[]; stop_reason?: unknown; usage?: { output_tokens?: unknown } };
    const reader = new AnthropicMessageReader(onText);
    if (typeof body.stop_reason === "string") reader.stopReason = body.stop_reason;
    if (typeof body.usage?.output_tokens === "number") reader.outputTokens = body.usage.output_tokens;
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
      } else if (block.type === "thinking") {
        reader.blocksOut.push(thinkingBlock(block));
      } else if (block.type === "redacted_thinking") {
        reader.blocksOut.push(redactedBlock(block));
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
  system: string;
  messages: unknown[];
  effort?: ScoutEffort | null;
  fetchImpl: FetchImpl;
  tools?: readonly unknown[] | null;
  toolChoice?: "none" | { type: "tool"; name: string } | null;
  thinking?: "disabled";
  maxTokens?: number;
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
      maxTokens: input.maxTokens,
      tools: input.tools,
      toolChoice: input.toolChoice,
      thinking: input.thinking,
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
/** Planning cap for starting a tool round. A round that is still streaming may run longer. */
export const TOOL_CALL_CAP_MS = 45_000;
const MIN_CALL_MS = 8_000;
/** Silence between streamed chunks. A draft that is still arriving is not cut off at the planning cap. */
const TOOL_IDLE_MS = 20_000;
const TOOL_HARD_MS = 90_000;
const TOOL_MAX_TOKENS = 8_000;
const WORDS_MAX_TOKENS = 1_024;

function withoutThinking(blocks: Block[]): Block[] {
  return blocks.filter((block) => block.type !== "thinking" && block.type !== "redacted_thinking");
}

/** A words retry must not send the thinking-only reply back to the model. */
function withUserNote(conversation: unknown[], note: string, assistant?: Block[]): unknown[] {
  const spoken = assistant ? withoutThinking(assistant) : [];
  const next = spoken.length > 0 ? [...conversation, { role: "assistant", content: spoken }] : conversation;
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
const WORDS_RETRY = "Reply to the client in two or three sentences.";
const FIX_THEN_SPEAK = "Fix the draft before saving, then reply to the client in plain words. Put the contact lookup after the fit step. Do not quote issue codes.";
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

/** A bare runnability object is not a reason to continue. Info notes are not either. An error, a fix, or a warning is. */
export function toolNeedsAnotherTurn(result: unknown): boolean {
  const row = record(result);
  if (!row) return false;
  if (typeof row.error === "string" && row.error.trim()) return true;
  if (listLength(row.warnings) > 0 || listLength(row.issues) > 0) return true;
  return false;
}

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

function roundTools(tools: readonly unknown[] | undefined, omit?: readonly string[]): readonly unknown[] | undefined {
  if (!tools || !omit || omit.length === 0) return tools;
  const drop = new Set(omit);
  return tools.filter((tool) => {
    const name = tool && typeof tool === "object" ? (tool as { name?: string }).name : "";
    return !name || !drop.has(name);
  });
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
  system: string;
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
  /** When set, a tool round must call this tool until it has. Used when the client asks for a draft and none exists. */
  requireTool?: string;
  /** Names to leave out of the next request, such as a search that has hit its cap. */
  omitTools?: () => readonly string[];
  /** Hashed job id for the model log. */
  jobLogId?: string;
  /** The job was cancelled. Do not start another tool. */
  cancelled?: () => Promise<boolean>;
  /** Test clock. Production uses Date.now. */
  clock?: () => number;
  /** Test overrides for the abort timers. */
  limits?: { toolMs?: number; idleMs?: number };
}): Promise<string> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const messages = input.messages.length > 0 ? input.messages : [{ role: "user" as const, content: "The client opened Talk to Scout." }];
  if (input.provider === "anthropic") {
    let conversation: unknown[] = messages;
    let lastText = "";
    let pendingWords = false;
    let emptyWordsRetried = false;
    let wordsPrompt = SPEAK_NOW;
    let draftForced = false;
    let forceRetried = false;
    const deadlineAt = input.deadlineAt ?? Number.POSITIVE_INFINITY;
    const now = () => input.clock?.() ?? Date.now();
    const outOfTime = () => input.signal?.aborted === true || deadlineAt - now() < MIN_CALL_MS;
    const roundLog: RoundLog[] = [];
    const toolMs: Array<{ name: string; ms: number }> = [];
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
      const forceName = !wordsOnly && input.requireTool && !draftForced ? input.requireTool : "";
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
          fetchImpl,
          tools: roundTools(input.tools, input.omitTools?.()),
          toolChoice: wordsOnly ? "none" : forceName ? { type: "tool", name: forceName } : null,
          thinking: wordsOnly ? "disabled" : undefined,
          effort: wordsOnly && emptyWordsRetried ? "low" : wordsOnly ? (input.effort ?? "low") : "low",
          maxTokens: wordsOnly ? WORDS_MAX_TOKENS : TOOL_MAX_TOKENS,
          signal: controller.signal,
        }), input.onText, () => watchdog.touch());
      } catch (err) {
        if (!callWasAborted(err)) {
          if (forceName && !forceRetried) {
            forceRetried = true;
            draftForced = true;
            conversation = [...conversation, { role: "user", content: "Call update_draft now. The client asked for the draft. Do not say it is coming." }];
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
        if (!lastText.trim() && !emptyWordsRetried && deadlineAt - now() >= MIN_CALL_MS) {
          emptyWordsRetried = true;
          pendingWords = true;
          wordsPrompt = WORDS_RETRY;
          conversation = withUserNote(conversation, WORDS_RETRY, turn.blocks);
          continue;
        }
        if (!lastText.trim()) lastText = outOfTime() ? TIME_CAP_REPLY : EMPTY_REPLY;
        finish = !lastText.trim() || lastText === EMPTY_REPLY ? "words_round_empty" : lastText === TIME_CAP_REPLY ? "time_budget" : "text";
        break;
      }
      if (forceName && !turn.tools.some((tool) => tool.name === forceName)) {
        draftForced = true;
        lastText = "";
        const spoken = turn.blocks.length ? turn.blocks : [{ type: "text", text: " " }];
        conversation = [...conversation, { role: "assistant", content: spoken }, { role: "user", content: "Call update_draft now. The client asked for the draft. Do not say it is coming." }];
        continue;
      }
      if (turn.tools.some((tool) => tool.name === input.requireTool)) draftForced = true;
      if (turn.tools.length === 0 || !input.onTool) {
        if (!lastText.trim() && deadlineAt - now() >= MIN_CALL_MS) {
          pendingWords = true;
          wordsPrompt = SPEAK_NOW;
          conversation = [...conversation, { role: "user", content: SPEAK_NOW }];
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
      for (const tool of turn.tools) {
        if (await input.cancelled?.()) {
          finish = "cancelled";
          break;
        }
        const toolStarted = Date.now();
        const result = await runBoundedTool(input.onTool, tool, deadlineAt, now, input.signal, input.onHeartbeat);
        toolMs.push({ name: tool.name, ms: Date.now() - toolStarted });
        if (tool.name === "submit_sequences" && result && typeof result === "object" && (result as { ok?: boolean }).ok === true && !toolNeedsAnotherTurn(result)) saved = true;
        if (resultMustFix(result)) mustFix = true;
        else if (toolNeedsAnotherTurn(result)) needsWords = true;
        results.push({
          type: "tool_result",
          tool_use_id: tool.id,
          content: JSON.stringify(result),
        });
      }
      if (finish === "cancelled") break;
      const left = deadlineAt - now();
      if (saved && !needsWords && !mustFix) {
        finish = "saved";
        break;
      }
      if (!lastText.trim() && left < MIN_CALL_MS) {
        if (!lastText.trim()) lastText = outOfTime() ? TIME_CAP_REPLY : EMPTY_REPLY;
        finish = outOfTime() ? "time_budget" : "empty_reply";
        break;
      }
      const canTool = roomForToolRound(now(), deadlineAt);
      const drafted = turn.tools.some((tool) => tool.name === "update_draft" || tool.name === "submit_sequences");
      if (mustFix) {
        pendingWords = false;
        results.push({ type: "text", text: FIX_THEN_SPEAK });
      } else if (!lastText.trim() && canTool && !drafted && !needsWords) {
        pendingWords = false;
      } else if (needsWords || !lastText.trim()) {
        pendingWords = true;
        if (!lastText.trim() || needsWords) {
          wordsPrompt = needsWords && !mustFix ? SPEAK_AFTER_ISSUES : SPEAK_NOW;
          results.push({ type: "text", text: wordsPrompt });
        }
      }
      if (!canTool && !lastText.trim()) pendingWords = true;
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
      finish,
      ...(roundLog.some((item) => item.empty_reason) ? { empty_reason: roundLog.flatMap((item) => item.empty_reason ? [item.empty_reason] : []) } : {}),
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
