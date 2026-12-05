import type { SupabaseClient } from "@supabase/supabase-js";

/** Bytes the research finish RPC accepts for each JSON argument. */
export const RESEARCH_JSON_LIMIT = 100_000;

/** Homework must finish even when a lookup never returns. */
export const RESEARCH_TIMEOUT_MS = 60_000;

/**
 * Active industry playbooks except "generic". A key is sent only when Scout
 * classified the business as one of these. A profile value or a guess is not.
 */
export const CLASSIFIED_INDUSTRY_KEYS = [
  "b2b_recruitment",
  "facilities_management",
  "fleet_van_plant_hire",
  "lead_reseller",
  "msp_it_cyber",
  "solar_hvac_energy",
] as const;

const CLASSIFIED = new Set<string>(CLASSIFIED_INDUSTRY_KEYS);

export type ResearchResults = {
  brief: unknown;
  internal: unknown;
  hypothesis: unknown;
  pagesRead: number | null;
  industryKey: string | null;
  error: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function researchByteSize(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

/** Keep a JSON value the finish RPC will accept. Oversized text and lists are cut from the end. */
export function fitResearchJson(value: unknown): unknown {
  if (value == null) return null;
  if (researchByteSize(value) <= RESEARCH_JSON_LIMIT) return value;
  if (typeof value === "string") {
    let low = 0;
    let high = value.length;
    let kept = "";
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const slice = value.slice(0, mid);
      if (researchByteSize(slice) <= RESEARCH_JSON_LIMIT) {
        kept = slice;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return kept || null;
  }
  if (Array.isArray(value)) {
    const items = value.slice();
    while (items.length > 1 && researchByteSize(items) > RESEARCH_JSON_LIMIT) items.pop();
    if (items.length === 0) return null;
    if (researchByteSize(items) > RESEARCH_JSON_LIMIT) {
      const fitted = fitResearchJson(items[0]);
      if (fitted == null) return null;
      const wrapped = [fitted];
      return researchByteSize(wrapped) <= RESEARCH_JSON_LIMIT ? wrapped : null;
    }
    return items;
  }
  const row = asRecord(value);
  if (!row) return null;
  const entries = Object.entries(row);
  while (entries.length > 1 && researchByteSize(Object.fromEntries(entries)) > RESEARCH_JSON_LIMIT) entries.pop();
  if (entries.length === 0) return null;
  const fittedValue = researchByteSize(Object.fromEntries(entries)) <= RESEARCH_JSON_LIMIT
    ? Object.fromEntries(entries)
    : { [entries[0][0]]: fitResearchJson(entries[0][1]) };
  return researchByteSize(fittedValue) <= RESEARCH_JSON_LIMIT ? fittedValue : null;
}

/** An industry key Scout classified. "generic", blanks and unknown keys stay null. */
export function classifiedIndustryKey(value: unknown): string | null {
  const key = text(value);
  if (!key || key === "generic" || !CLASSIFIED.has(key)) return null;
  return key;
}

/**
 * The industry on a set_industry or update_draft call.
 * The draft tool puts it on the call, and also on the sequence the panel shows.
 * A null on a later draft does not clear a key already read.
 */
export function toolIndustryKey(input: unknown): string | null {
  const root = asRecord(input);
  if (!root) return null;
  const sequence = Array.isArray(root.sequences) ? asRecord(root.sequences[0]) : asRecord(root.sequence);
  const settings = asRecord(sequence?.settings) ?? asRecord(root.settings);
  return classifiedIndustryKey(root.industry_key)
    || classifiedIndustryKey(sequence?.industry_key)
    || classifiedIndustryKey(settings?.industry_key);
}

export function researchPages(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return null;
  return value;
}

function logResearch(step: "start" | "finish" | "industry", detail: string) {
  console.error(`Scout research ${step} failed: ${detail.slice(0, 200)}`);
}

/** The industry key already stored on a session, if the list payload includes that chat. */
export function sessionIndustryKey(data: unknown, sessionId: string): string | null {
  const row = asRecord(data);
  const pools = [data, row?.sessions, row?.items];
  const rows = pools.flatMap((pool) => (Array.isArray(pool) ? pool : []));
  if (row && (text(row.id) === sessionId || text(row.scout_session_id) === sessionId)) rows.push(row);
  for (const item of rows) {
    const session = asRecord(item);
    const id = text(session?.id) || text(session?.scout_session_id);
    if (id !== sessionId) continue;
    return text(session?.industry_key) || null;
  }
  return null;
}

/** Stamp the session once. A later key, or a failed call, does not break the chat. */
export async function setSessionIndustry(input: {
  supabase: SupabaseClient;
  sessionId: string;
  actAs: string | null;
  industryKey: string | null;
  alreadySet: boolean;
}): Promise<void> {
  const key = classifiedIndustryKey(input.industryKey);
  if (!key || input.alreadySet || !input.sessionId) return;
  try {
    const { error } = await input.supabase.schema("sales").rpc("scout_session_set_industry", {
      p_session_id: input.sessionId,
      p_industry_key: key,
      p_act_as_session: input.actAs,
    });
    if (error) logResearch("industry", error.message || "The industry was not saved.");
  } catch (err) {
    logResearch("industry", err instanceof Error ? err.message : "The industry was not saved.");
  }
}

export type ResearchJob = { researchId: string | null; shouldFinish: boolean };

/** Open the one research row for this chat. A failure leaves the chat running. */
export async function startScoutResearch(input: {
  supabase: SupabaseClient;
  sessionId: string;
  actAs: string | null;
}): Promise<ResearchJob> {
  try {
    const { data, error } = await input.supabase.schema("sales").rpc("scout_research_start", {
      p_session_id: input.sessionId,
      p_industry_key: null,
      p_act_as_session: input.actAs,
    });
    if (error) {
      logResearch("start", error.message || "The research row was not opened.");
      return { researchId: null, shouldFinish: false };
    }
    const row = asRecord(data);
    const researchId = text(row?.research_id);
    if (!researchId) return { researchId: null, shouldFinish: false };
    const already = row?.already_started === true;
    const running = text(row?.status) === "running";
    return { researchId, shouldFinish: !already || running };
  } catch (err) {
    logResearch("start", err instanceof Error ? err.message : "The research row was not opened.");
    return { researchId: null, shouldFinish: false };
  }
}

/** Close that row once. A second close, or a failed call, is logged and ignored. */
export async function finishScoutResearch(input: {
  supabase: SupabaseClient;
  researchId: string;
  actAs: string | null;
  status: "done" | "failed";
  results: ResearchResults;
}): Promise<void> {
  try {
    const { error } = await input.supabase.schema("sales").rpc("scout_research_finish", {
      p_research_id: input.researchId,
      p_status: input.status,
      p_brief: fitResearchJson(input.results.brief),
      p_internal: fitResearchJson(input.results.internal),
      p_hypothesis: fitResearchJson(input.results.hypothesis),
      p_pages_read: researchPages(input.results.pagesRead),
      p_error: input.status === "failed" ? (input.results.error || "Research failed.").slice(0, 2000) : null,
      p_industry_key: classifiedIndustryKey(input.results.industryKey),
      p_act_as_session: input.actAs,
    });
    if (error) logResearch("finish", error.message || "The research row was not closed.");
  } catch (err) {
    logResearch("finish", err instanceof Error ? err.message : "The research row was not closed.");
  }
}

async function withTimeout<T>(work: (signal: AbortSignal) => Promise<T>, ms: number, parent?: AbortSignal): Promise<T> {
  const child = new AbortController();
  const timer = setTimeout(() => child.abort(), ms);
  const onParent = () => child.abort();
  parent?.addEventListener("abort", onParent);
  try {
    return await new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(new Error(parent?.aborted ? "The turn timed out." : "Research timed out."));
      if (child.signal.aborted) {
        onAbort();
        return;
      }
      child.signal.addEventListener("abort", onAbort, { once: true });
      work(child.signal).then((value) => {
        child.signal.removeEventListener("abort", onAbort);
        resolve(value);
      }, reject);
    });
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", onParent);
  }
}

/**
 * Start the chat's research row, run the lookups, and finish that row once.
 * Lookups stay on their own RPCs. A start, lookup or finish failure does not throw.
 */
export async function recordV2Research<T>(input: {
  supabase: SupabaseClient;
  sessionId: string;
  actAs: string | null;
  enabled: boolean;
  alreadyHasIndustry?: boolean;
  work: (signal: AbortSignal) => Promise<T>;
  results: (value: T) => ResearchResults;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ value: T | null; close: (industryKey: string | null, alreadySet?: boolean) => Promise<void> }> {
  const job = input.enabled
    ? await startScoutResearch(input)
    : { researchId: null, shouldFinish: false };
  let finished = false;
  const finish = async (status: "done" | "failed", results: ResearchResults) => {
    if (finished || !job.shouldFinish || !job.researchId) return;
    finished = true;
    await finishScoutResearch({
      supabase: input.supabase,
      researchId: job.researchId,
      actAs: input.actAs,
      status,
      results,
    });
  };
  const stamp = async (industryKey: string | null, alreadySet: boolean) => {
    if (!input.enabled) return;
    await setSessionIndustry({
      supabase: input.supabase,
      sessionId: input.sessionId,
      actAs: input.actAs,
      industryKey,
      alreadySet,
    });
  };
  try {
    const value = await withTimeout(input.work, input.timeoutMs ?? RESEARCH_TIMEOUT_MS, input.signal);
    const results = input.results(value);
    return {
      value,
      close: async (industryKey, alreadySet = input.alreadyHasIndustry === true) => {
        const key = classifiedIndustryKey(industryKey) || classifiedIndustryKey(results.industryKey);
        await finish("done", { ...results, industryKey: key });
        await stamp(key, alreadySet);
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Research failed.";
    await finish("failed", { brief: null, internal: null, hypothesis: null, pagesRead: null, industryKey: null, error: message });
    logResearch("finish", message);
    return { value: null, close: async () => undefined };
  }
}
