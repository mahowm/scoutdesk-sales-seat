/**
 * Scout tool-call logging (sales.scout_log_tool_call).
 *
 * The engine checks p_meta against its own allowlist (core.scout_log_meta_reason) and refuses the
 * whole call with { ok: false, reason: "meta_key_not_allowed" } if any other key is sent. Only the
 * keys below are sent. Widen this list once the engine accepts more keys.
 */
export const SCOUT_TOOL_LOG_META_KEYS = ["shown", "issue_count", "blocking_count"] as const;

export type ScoutToolLogMetaKey = (typeof SCOUT_TOOL_LOG_META_KEYS)[number];

export type ToolLogDetail = {
  shown: boolean;
  issue_count: number;
  blocking_count: number;
  ops?: Array<{ kind: string; reason: boolean }>;
  outcome?: "applied" | "conflict_replayed";
  batch_id?: string | null;
  version_id?: string | null;
};

const MAX_META_BYTES = 2048;

/** Builds p_meta from a detail, keeping only allowlisted keys. Returns null if it is too large to send. */
export function toolLogMeta(detail: ToolLogDetail, allowed: readonly string[] = SCOUT_TOOL_LOG_META_KEYS): Record<string, unknown> | null {
  const full: Record<string, unknown> = {
    shown: detail.shown === true,
    issue_count: Number.isFinite(detail.issue_count) ? detail.issue_count : 0,
    blocking_count: Number.isFinite(detail.blocking_count) ? detail.blocking_count : 0,
  };
  if (detail.ops?.length) full.ops = detail.ops.slice(0, 20);
  if (detail.outcome) full.outcome = detail.outcome;
  if (detail.batch_id) full.batch_id = detail.batch_id;
  if (detail.version_id) full.version_id = detail.version_id;
  const meta: Record<string, unknown> = {};
  for (const key of Object.keys(full)) if (allowed.includes(key)) meta[key] = full[key];
  if (JSON.stringify(meta).length > MAX_META_BYTES) return null;
  return meta;
}

type RpcResult = { data?: unknown; error?: { code?: unknown } | null };
export type ToolLogRpc = (name: string, args: Record<string, unknown>) => PromiseLike<RpcResult>;

function code(value: unknown): string {
  return String(value || "unknown").slice(0, 40);
}

/**
 * Sends one log row. Never throws: a refusal (ok:false), an RPC error or a thrown error is written to
 * the server log with its code and the turn carries on. Returns true only when the engine says ok.
 */
export async function logScoutToolCall(
  rpc: ToolLogRpc,
  input: { sessionId: string; tool: string; detail: ToolLogDetail; actAs: string | null },
  logError: (line: string) => void = (line) => console.error(line),
  /**
   * Told once per refused or failed write, so staff can see it. It must never write another log row:
   * a refused log write is reported through its own channel, not through this one.
   */
  onRejected?: (rejection: { tool: string; reason: string; sqlstate: string | null }) => void,
): Promise<boolean> {
  const tool = input.tool.replace(/^log\./, "");
  const meta = toolLogMeta(input.detail);
  const notify = (reason: string, sqlstate: string | null) => {
    try {
      onRejected?.({ tool: code(tool), reason: code(reason), sqlstate });
    } catch {
      // A report that cannot be made never changes the turn.
    }
  };
  if (!meta) {
    logError(`scout_log_tool_call skipped: meta_too_large tool=${code(tool)}`);
    notify("meta_too_large", null);
    return false;
  }
  try {
    const { data, error } = await rpc("scout_log_tool_call", {
      p_session_id: input.sessionId,
      p_tool: tool,
      p_meta: meta,
      p_act_as_session: input.actAs,
    });
    if (error) {
      logError(`scout_log_tool_call failed: ${code(error.code)} tool=${code(tool)}`);
      notify(`rpc_${code(error.code)}`, error.code ? String(error.code) : null);
      return false;
    }
    const row = data && typeof data === "object" ? (data as { ok?: unknown; reason?: unknown }) : null;
    if (!row || row.ok !== true) {
      logError(`scout_log_tool_call refused: ${code(row?.reason)} tool=${code(tool)}`);
      notify(code(row?.reason), null);
      return false;
    }
    return true;
  } catch (err) {
    const thrown = err && typeof err === "object" && "code" in err ? (err as { code?: unknown }).code : undefined;
    logError(`scout_log_tool_call failed: ${code(thrown)} tool=${code(tool)}`);
    notify(`thrown_${code(thrown)}`, typeof thrown === "string" ? thrown : null);
    return false;
  }
}
