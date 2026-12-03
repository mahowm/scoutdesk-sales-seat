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
  availability: "live" | "building" | "planned" | "none";
  weight: number | null;
};

const PLANNING = /planning/i;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Planning rows stay out of every shortlist. At most 15, same shape as a search hit. */
export function industryShortlist(rows: unknown[], limit = 15): SignalHit[] {
  const hits: SignalHit[] = [];
  for (const item of rows) {
    const hit = normaliseHit(item);
    if (!hit) continue;
    if (PLANNING.test(hit.source_type_id) || PLANNING.test(hit.client_label) || PLANNING.test(hit.detects) || PLANNING.test(hit.name)) continue;
    hits.push(hit);
    if (hits.length >= limit) break;
  }
  return hits;
}

export function normaliseHit(value: unknown): SignalHit | null {
  const row = asRecord(value);
  if (!row) return null;
  const signalId = text(row.signal_id);
  const label = text(row.client_label);
  if (!signalId || !label) return null;
  const coverage = asRecord(row.coverage);
  const freshness = asRecord(row.freshness);
  const availability = text(row.availability);
  const allowed = availability === "live" || availability === "building" || availability === "planned" || availability === "none" ? availability : "none";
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
    availability: allowed,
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

/** The model sees the §6.8 shape. A fifth call is refused and does not hit the database. */
export async function searchSignals(input: {
  supabase: SupabaseClient;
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
  const args: Record<string, unknown> = { p_query: query };
  if (typeof input.role === "string" && input.role) args.p_role = input.role;
  if (typeof input.lane === "string" && input.lane) args.p_lane = input.lane;
  if (typeof input.region === "string" && input.region) args.p_region = input.region;
  const limit = typeof input.limit === "number" ? Math.min(10, Math.max(1, input.limit)) : 8;
  args.p_limit = limit;
  try {
    const { data, error } = await input.supabase.schema("core").rpc("kb_search_signals", args);
    if (error) {
      if (isMissingSequenceRpc(error.code, error.message)) {
        return { calledRpc: false, forModel: { results: [], total_matches: 0, note: "Signal search is not available yet." } };
      }
      return { calledRpc: true, forModel: { results: [], total_matches: 0, note: "Signal search did not complete." } };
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
        note: results.length === 0 ? "no close match" : null,
      },
    };
  } catch {
    return { calledRpc: false, forModel: { results: [], total_matches: 0, note: "Signal search is not available yet." } };
  }
}

export type ResolvedSignals = { available: boolean; byId: Record<string, { directory_codes: string[]; connector: string | null }> };

/** Directory codes stay on the server. A missing resolver does not invent any. */
export async function resolveSignalIds(supabase: SupabaseClient, ids: string[]): Promise<ResolvedSignals> {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  if (unique.length === 0) return { available: true, byId: {} };
  try {
    const { data, error } = await supabase.schema("core").rpc("kb_resolve_signal_ids", { p_signal_ids: unique });
    if (error) return { available: false, byId: {} };
    const rows = Array.isArray(data) ? data : Array.isArray(asRecord(data)?.results) ? asRecord(data)?.results as unknown[] : [];
    const byId: ResolvedSignals["byId"] = {};
    for (const item of rows ?? []) {
      const row = asRecord(item);
      const id = text(row?.signal_id);
      if (!id) continue;
      const codes = Array.isArray(row?.directory_codes) ? row.directory_codes.filter((code): code is string => typeof code === "string") : [];
      byId[id] = { directory_codes: codes, connector: text(row?.connector) || null };
    }
    return { available: true, byId };
  } catch {
    return { available: false, byId: {} };
  }
}
