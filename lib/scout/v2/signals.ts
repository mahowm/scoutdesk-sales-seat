import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingSequenceRpc } from "@/lib/sequences/model";

export const SEARCH_CAP = 4;

export type SignalHit = {
  signal_id: string;
  name: string;
  client_label: string;
  detects: string;
  roles: string[];
  lane: string;
  coverage: { regions: string[]; note: string | null };
  freshness: { cadence: string; lag_days: number | null };
  source_type_id: string;
  connection_status: "connected" | "not_connected" | "building" | "broken" | null;
  weight: number | null;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

const CONNECTION_STATUS = new Set(["connected", "not_connected", "building", "broken"]);

function connectionStatus(value: unknown): SignalHit["connection_status"] {
  const status = text(value);
  return CONNECTION_STATUS.has(status) ? status as SignalHit["connection_status"] : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Top hits by relevance. Not-connected rows, including planning, stay in. At most 15. */
export function industryShortlist(rows: unknown[], limit = 15): SignalHit[] {
  const hits: SignalHit[] = [];
  for (const item of rows) {
    const hit = normaliseHit(item);
    if (hit) hits.push(hit);
  }
  hits.sort((left, right) => (right.weight ?? 0) - (left.weight ?? 0));
  return hits.slice(0, limit);
}

export function normaliseHit(value: unknown): SignalHit | null {
  const row = asRecord(value);
  if (!row) return null;
  const signalId = text(row.signal_id);
  const label = text(row.client_label);
  if (!signalId || !label) return null;
  const coverage = asRecord(row.coverage);
  const freshness = asRecord(row.freshness);
  return {
    signal_id: signalId,
    name: text(row.name),
    client_label: label,
    detects: text(row.detects),
    roles: Array.isArray(row.roles) ? row.roles.filter((item): item is string => typeof item === "string") : [],
    lane: text(row.lane),
    coverage: {
      regions: Array.isArray(coverage?.regions) ? coverage.regions.filter((item): item is string => typeof item === "string") : [],
      note: text(coverage?.note) || null,
    },
    freshness: {
      cadence: text(freshness?.cadence) || "varies",
      lag_days: typeof freshness?.lag_days === "number" ? freshness.lag_days : null,
    },
    source_type_id: text(row.source_type_id),
    connection_status: connectionStatus(row.connection_status),
    weight: typeof row.weight === "number" ? row.weight : null,
  };
}

export function searchCapReached(callsSoFar: number): boolean {
  return callsSoFar >= SEARCH_CAP;
}

export type SearchOutcome = {
  forModel: Record<string, unknown>;
  calledRpc: boolean;
};

export type SalesCall = {
  supabase: SupabaseClient;
  clientId?: string | null;
  sessionId?: string | null;
  actAs?: string | null;
  industryKey?: string | null;
};

function salesArgs(input: SalesCall): Record<string, unknown> {
  return {
    p_client_id: input.clientId || null,
    p_act_as_session: input.actAs || null,
  };
}

/** A client JWT calls the sales wrapper. core.* is not executable for authenticated. */
export function scoutRpcKind(error: { code?: string | null; message?: string | null } | null): "ok" | "missing" | "denied" | "cap" | "bad" | "failed" {
  if (!error) return "ok";
  const code = error.code || "";
  const message = error.message || "";
  if (isMissingSequenceRpc(code, message)) return "missing";
  if (code === "P0002" || code === "42501") return "denied";
  if (/cap|too many|limit|rate/i.test(message)) return "cap";
  if (code === "22023") return "bad";
  return "failed";
}

const SEARCH_CAP_NOTE = "Search cap reached. Do not call search_signals again in this conversation.";
const RESEARCH_CAP_NOTE = "Research cap reached. Do not call research_company again in this conversation.";

/** A 200 body can refuse the cap without an error. That is not an empty success. */
export function capRefusalNote(data: unknown, kind: "search" | "research"): string | null {
  const row = asRecord(data);
  if (!row) return null;
  const refused = text(row.refused);
  const note = text(row.note) || text(row.message);
  const empty = !Array.isArray(row.results) || row.results.length === 0;
  const limit = refused === "session_cap"
    || refused === "client_hourly_cap"
    || /session[_ ]cap|client_hourly_cap|limit reached|cap reached/i.test(`${refused} ${note}`);
  if (!limit && !(empty && /limit reached|cap reached/i.test(note))) return null;
  if (kind === "search") {
    return /limit reached|cap reached/i.test(note) ? note : SEARCH_CAP_NOTE;
  }
  if (refused === "client_hourly_cap") return "Research cap reached for this client this hour. Do not call research_company again yet.";
  return RESEARCH_CAP_NOTE;
}

function rpcNote(kind: ReturnType<typeof scoutRpcKind>, missing: string, cap: string): string {
  if (kind === "missing") return missing;
  if (kind === "denied") return "This sign-in cannot use that lookup.";
  if (kind === "cap") return cap;
  if (kind === "bad") return "The lookup was not accepted.";
  return "The lookup did not complete.";
}

/** The model sees the §6.8 shape. A fifth call is refused and does not hit the database. */
export async function searchSignals(input: SalesCall & {
  callsSoFar: number;
  query: unknown;
  role?: unknown;
  lane?: unknown;
  region?: unknown;
  limit?: unknown;
}): Promise<SearchOutcome> {
  if (searchCapReached(input.callsSoFar)) {
    return {
      calledRpc: false,
      forModel: {
        ok: false,
        error: "search limit reached",
        results: [],
        total_matches: 0,
        note: "Search cap reached (4). Do not call search_signals again in this conversation.",
      },
    };
  }
  const query = text(input.query);
  if (query.length < 3 || query.length > 200) {
    return { calledRpc: false, forModel: { results: [], total_matches: 0, note: "Query must be 3 to 200 characters." } };
  }
  if (!input.clientId && !input.sessionId) {
    return { calledRpc: false, forModel: { results: [], total_matches: 0, note: "Signal search needs a client or a session." } };
  }
  const limit = typeof input.limit === "number" ? Math.min(10, Math.max(1, input.limit)) : 8;
  const args: Record<string, unknown> = {
    ...salesArgs(input),
    p_query: query,
    p_role: typeof input.role === "string" && input.role ? input.role : null,
    p_lane: typeof input.lane === "string" && input.lane ? input.lane : null,
    p_region: typeof input.region === "string" && input.region ? input.region : null,
    p_limit: limit,
    p_industry_key: input.industryKey || null,
    p_session_id: input.sessionId || null,
  };
  try {
    const { data, error } = await input.supabase.schema("sales").rpc("scout_search_signals", args);
    if (error) {
      const kind = scoutRpcKind(error);
      return {
        calledRpc: kind !== "missing",
        forModel: {
          results: [],
          total_matches: 0,
          note: rpcNote(kind, "Signal search is not available yet.", SEARCH_CAP_NOTE),
        },
      };
    }
    const refused = capRefusalNote(data, "search");
    if (refused) {
      return { calledRpc: true, forModel: { results: [], total_matches: 0, note: refused } };
    }
    const row = asRecord(data);
    const raw = Array.isArray(data) ? data : Array.isArray(row?.results) ? row.results : [];
    const results = raw.flatMap((item) => {
      const hit = normaliseHit(item);
      return hit ? [hit] : [];
    }).slice(0, 8);
    return {
      calledRpc: true,
      forModel: {
        results,
        total_matches: typeof row?.total_matches === "number" ? row.total_matches : results.length,
        note: text(row?.note) || (results.length === 0 ? "no close match" : null),
      },
    };
  } catch {
    return { calledRpc: false, forModel: { results: [], total_matches: 0, note: "Signal search is not available yet." } };
  }
}

export type ResolvedSignals = { available: boolean; byId: Record<string, { source_refs: string[] }> };

/** Opaque source refs. The save copies them onto internal.directory_codes. A missing resolver invents none. */
export async function resolveSignalIds(input: SalesCall, ids: string[]): Promise<ResolvedSignals> {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))].slice(0, 50);
  if (unique.length === 0) return { available: true, byId: {} };
  if (!input.clientId) return { available: false, byId: {} };
  try {
    const { data, error } = await input.supabase.schema("sales").rpc("scout_resolve_signal_ids", {
      ...salesArgs(input),
      p_ids: unique,
    });
    if (error) return { available: false, byId: {} };
    const rows = Array.isArray(data) ? data : Array.isArray(asRecord(data)?.results) ? asRecord(data)?.results as unknown[] : [];
    const byId: ResolvedSignals["byId"] = {};
    for (const item of rows ?? []) {
      const row = asRecord(item);
      const id = text(row?.signal_id);
      if (!id) continue;
      const refs = Array.isArray(row?.source_refs) ? row.source_refs.filter((code): code is string => typeof code === "string" && code.trim().length > 0) : [];
      byId[id] = { source_refs: refs };
    }
    return { available: true, byId };
  } catch {
    return { available: false, byId: {} };
  }
}

/** Up to 15 rows. The wrapper defaults the industry when p_industry_key is null. */
export async function loadIndustryShortlist(input: SalesCall): Promise<unknown[]> {
  if (!input.clientId) return [];
  try {
    const listed = await input.supabase.schema("sales").rpc("scout_industry_shortlist", {
      ...salesArgs(input),
      p_industry_key: input.industryKey || null,
      p_limit: 15,
    });
    if (listed.error) return [];
    const payload = listed.data;
    const row = asRecord(payload);
    return Array.isArray(payload) ? payload : Array.isArray(row?.results) ? row.results : [];
  } catch {
    return [];
  }
}

/** Client-safe research facts. Directory codes and the internal block stay off the model result. */
export async function researchCompany(input: SalesCall & {
  companyNumber?: string | null;
  name?: string | null;
  domain?: string | null;
  purpose?: string | null;
}): Promise<{ forModel: Record<string, unknown>; calledRpc: boolean }> {
  if (!input.clientId && !input.sessionId) {
    return { calledRpc: false, forModel: { ok: false, note: "Research needs a client or a session." } };
  }
  try {
    const { data, error } = await input.supabase.schema("sales").rpc("scout_research_company", {
      ...salesArgs(input),
      p_company_number: input.companyNumber || null,
      p_name: input.name || null,
      p_domain: input.domain || null,
      p_purpose: input.purpose || "homework",
      p_session_id: input.sessionId || null,
    });
    if (error) {
      const kind = scoutRpcKind(error);
      return {
        calledRpc: kind !== "missing",
        forModel: { ok: false, note: rpcNote(kind, "The registry profile is not available yet.", RESEARCH_CAP_NOTE) },
      };
    }
    const refused = capRefusalNote(data, "research");
    if (refused) return { calledRpc: true, forModel: { ok: false, note: refused } };
    const row = asRecord(data);
    const facts = Array.isArray(row?.facts) ? row.facts.flatMap((item) => {
      const fact = asRecord(item);
      const value = fact?.value;
      const key = text(fact?.fact_key);
      if (!fact || !key) return [];
      if (/directory|vendor|source|connector/i.test(key)) return [];
      return [{ fact_key: key, value }];
    }) : [];
    return { calledRpc: true, forModel: { ok: true, status: text(row?.status) || "ready", facts } };
  } catch {
    return { calledRpc: false, forModel: { ok: false, note: "The registry profile is not available yet." } };
  }
}
