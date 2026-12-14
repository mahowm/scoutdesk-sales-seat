/**
 * Tells ScoutDesk staff about an unexpected failure (sales.report_portal_error, migration 0174).
 *
 * Report only what the client cannot fix and staff would want to know: a 5xx, a network error, an
 * unexpected database code, a crashed Scout turn or a refused log write. Never report 22023
 * (a validation, order or audience size nudge) or 42501 (permission). Call it AFTER catching a
 * raised error, because a raised error rolls back the failed call's own transaction.
 *
 * The title and body carry error codes, references and the route or step only. Never put a prompt,
 * a client's message, an email address or a token in either of them.
 *
 * It never throws and never makes the caller wait long. A report that cannot be sent is dropped.
 */
export const REPORT_KINDS = ["portal_submit_failed", "portal_server_error", "scout_turn_crashed", "scout_log_rejected"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/** Client and validation errors. The helper skips these on its own. */
export const EXPECTED_SQLSTATES: readonly string[] = ["22023", "42501"];

export const TITLE_MAX = 200;
export const BODY_MAX = 2000;
/** The same fingerprint is sent at most once in this window. The database dedupes as well. */
export const DEDUPE_WINDOW_MS = 10 * 60 * 1000;
export const DEDUPE_MAX_ENTRIES = 500;
const DEFAULT_TIMEOUT_MS = 2500;

export type ReportInput = {
  kind: ReportKind;
  /** The route, step or tool where it went wrong. For scout_log_rejected this is the tool name. */
  where: string;
  /** A short code: a SQLSTATE, http_503, timeout, or for scout_log_rejected the refusal reason. */
  code: string;
  title: string;
  body?: string | null;
  clientId?: string | null;
  sequenceId?: string | null;
  versionId?: string | null;
  actAsSession?: string | null;
  /** The database code, when the failure came from the database. 22023 and 42501 are never reported. */
  sqlstate?: string | null;
};

export type ReportOutcome = {
  sent: boolean;
  reason: "sent" | "skipped_expected" | "skipped_kind" | "deduped" | "rpc_failed" | "timeout";
};

type RpcReply = { error?: { code?: unknown } | null } | null | undefined;
export type ReportClientLike = {
  schema: (name: string) => { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<RpcReply> };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sentAt = new Map<string, number>();

/** For tests. */
export function resetReportDedupe(): void {
  sentAt.clear();
}

export function reportDedupeSize(): number {
  return sentAt.size;
}

function segment(value: unknown): string {
  return String(value ?? "").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 60) || "unknown";
}

/** kind:where:code:ref. A refused log write collapses to kind:tool:reason. */
export function reportFingerprint(input: Pick<ReportInput, "kind" | "where" | "code" | "versionId" | "sequenceId" | "clientId">): string {
  if (input.kind === "scout_log_rejected") return `${input.kind}:${segment(input.where)}:${segment(input.code)}`;
  const ref = input.versionId || input.sequenceId || input.clientId || "global";
  return `${input.kind}:${segment(input.where)}:${segment(input.code)}:${segment(ref)}`;
}

/** Drops anything that looks like a token, a key or an email, whatever the caller passed. */
export function scrubReportText(value: string | null | undefined, max: number): string {
  const raw = String(value ?? "")
    .replace(/\bBearer\s+\S+/gi, "[removed]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[removed]")
    .replace(/\bsb_[A-Za-z0-9_-]{8,}/g, "[removed]")
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[removed]")
    .replace(/[A-Za-z0-9_-]{32,}/g, (token) => (UUID.test(token) ? token : "[removed]"))
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw;
}

function uuidOrNull(value: string | null | undefined): string | null {
  return value && UUID.test(value) ? value : null;
}

function expected(input: ReportInput): boolean {
  return [input.sqlstate, input.code].some((item) => item && EXPECTED_SQLSTATES.includes(String(item).trim()));
}

function remember(key: string, now: number): void {
  sentAt.delete(key);
  sentAt.set(key, now);
  if (sentAt.size <= DEDUPE_MAX_ENTRIES) return;
  for (const [old, at] of sentAt) {
    if (now - at >= DEDUPE_WINDOW_MS) sentAt.delete(old);
  }
  while (sentAt.size > DEDUPE_MAX_ENTRIES) {
    const oldest = sentAt.keys().next().value;
    if (oldest === undefined) break;
    sentAt.delete(oldest);
  }
}

export async function reportPortalError(
  supabase: ReportClientLike | { schema: unknown } | null | undefined,
  input: ReportInput,
  options: { now?: number; timeoutMs?: number } = {},
): Promise<ReportOutcome> {
  try {
    if (!supabase || typeof (supabase as ReportClientLike).schema !== "function") return { sent: false, reason: "rpc_failed" };
    if (!REPORT_KINDS.includes(input.kind)) return { sent: false, reason: "skipped_kind" };
    if (expected(input)) return { sent: false, reason: "skipped_expected" };
    const now = options.now ?? Date.now();
    const fingerprint = reportFingerprint(input);
    const last = sentAt.get(fingerprint);
    if (last !== undefined && now - last < DEDUPE_WINDOW_MS) return { sent: false, reason: "deduped" };
    remember(fingerprint, now);

    const title = scrubReportText(input.title, TITLE_MAX) || "Something went wrong in the portal";
    const body = scrubReportText(input.body, BODY_MAX);
    const call = Promise.resolve((supabase as ReportClientLike).schema("sales").rpc("report_portal_error", {
      p_kind: input.kind,
      p_fingerprint: fingerprint,
      p_title: title,
      p_body: body || null,
      p_client_id: uuidOrNull(input.clientId),
      p_sequence_id: uuidOrNull(input.sequenceId),
      p_version_id: uuidOrNull(input.versionId),
      p_act_as_session: uuidOrNull(input.actAsSession),
    }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      (timer as { unref?: () => void }).unref?.();
    });
    try {
      const result = await Promise.race([call, limit]);
      if (result === "timeout") return { sent: false, reason: "timeout" };
      if (result && (result as RpcReply)?.error) return { sent: false, reason: "rpc_failed" };
      return { sent: true, reason: "sent" };
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    return { sent: false, reason: "rpc_failed" };
  }
}

/** The plain-English wording for each kind. Codes and references only. */
export function submitFailedReport(input: { where: string; code: string; versionId?: string | null; sequenceId?: string | null; clientId?: string | null; sqlstate?: string | null; actAsSession?: string | null }): ReportInput {
  const step = input.where.replace(/_/g, " ");
  return {
    kind: "portal_submit_failed",
    where: input.where,
    code: input.code,
    sqlstate: input.sqlstate ?? null,
    title: "A lead pipeline could not be sent for approval",
    body: `The send failed unexpectedly (${step}, code ${input.code}). The lead pipeline is still a draft and the client has been told it was not sent.`,
    clientId: input.clientId ?? null,
    sequenceId: input.sequenceId ?? null,
    versionId: input.versionId ?? null,
    actAsSession: input.actAsSession ?? null,
  };
}

export function turnCrashedReport(input: { where: string; code: string; note?: string | null; clientId?: string | null; sequenceId?: string | null; versionId?: string | null; actAsSession?: string | null }): ReportInput {
  return {
    kind: "scout_turn_crashed",
    where: input.where,
    code: input.code,
    title: "A Scout chat turn did not finish",
    body: `Scout could not finish a reply (${input.where.replace(/_/g, " ")}, code ${input.code}). The client was shown a plain message asking them to try again.${input.note ? " " + input.note : ""}`,
    clientId: input.clientId ?? null,
    sequenceId: input.sequenceId ?? null,
    versionId: input.versionId ?? null,
    actAsSession: input.actAsSession ?? null,
  };
}

export function logRejectedReport(input: { tool: string; reason: string; sqlstate?: string | null; actAsSession?: string | null }): ReportInput {
  return {
    kind: "scout_log_rejected",
    where: input.tool,
    code: input.reason,
    sqlstate: input.sqlstate ?? null,
    title: "Scout's activity log refused a write",
    body: `The log write for ${input.tool} was not accepted (${input.reason}). Chats carry on as normal.`,
    actAsSession: input.actAsSession ?? null,
  };
}

export function serverErrorReport(input: { where: string; code: string; actAsSession?: string | null }): ReportInput {
  return {
    kind: "portal_server_error",
    where: input.where,
    code: input.code,
    title: "The portal hit an unexpected error",
    body: `An unexpected error came back from ${input.where.replace(/_/g, " ")} (${input.code}).`,
    actAsSession: input.actAsSession ?? null,
  };
}
