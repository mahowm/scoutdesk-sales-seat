import { SALES_PIPELINE_RPC, SALES_PIPELINE_RPC_ENABLED } from "@/lib/scout/v2/pipeline-settings";
import { isMissingSequenceRpc } from "@/lib/sequences/model";

/** Hard-coded copy of the engine step types. The sales wrapper replaces this when it is there. */
export const V2_STEP_TYPES = [
  "signal",
  "watchlist",
  "company_check",
  "research",
  "find_contacts",
  "qualify",
  "assign_bdm",
  "email_draft",
  "linkedin_draft",
  "call_brief",
  "wait",
  "branch",
  "stop",
] as const;

export type SeqProvider = { code: string; engine_ready: boolean };

/** Type-level runnability from sales.seq_vocabulary().step_type_runnability. Absent before migration 0136. */
export type StepTypeRunnability = {
  has_engine_hook: boolean;
  handled_by: string;
  needs_source: boolean;
  runs_now: boolean;
  reason: string;
};

/** From sales.seq_vocabulary().pipeline_settings.company_filter.values (migration 0189). */
export type CompanyFilterVocabulary = {
  entity_types: string[];
  company_status: string[];
  email_policy: string[];
};

export function fallbackCompanyFilterVocabulary(): CompanyFilterVocabulary {
  return {
    entity_types: [
      "ltd", "guarantee", "cic", "plc", "llp", "partnership", "scottish_partnership", "sole_trader", "charity",
      "registered_society", "public_body", "overseas", "unlimited", "unincorporated", "other_corporate", "unknown",
    ],
    company_status: ["active", "dormant", "dissolved", "insolvent", "strike_off_proposed", "other", "unknown"],
    email_policy: ["show_all", "corporate_only"],
  };
}

/** The vocabulary's own company-filter values, or the portal copy above. */
export function companyFilterVocabulary(vocabulary?: SeqVocabulary | null): CompanyFilterVocabulary {
  return vocabulary?.company_filter ?? fallbackCompanyFilterVocabulary();
}

function companyFilterFromPayload(pipelineSettings: unknown): CompanyFilterVocabulary | undefined {
  const settings = pipelineSettings && typeof pipelineSettings === "object" && !Array.isArray(pipelineSettings) ? pipelineSettings as Record<string, unknown> : null;
  const filter = settings?.company_filter;
  const filterRow = filter && typeof filter === "object" && !Array.isArray(filter) ? filter as Record<string, unknown> : null;
  const values = filterRow?.values;
  const row = values && typeof values === "object" && !Array.isArray(values) ? values as Record<string, unknown> : null;
  if (!row) return undefined;
  const base = fallbackCompanyFilterVocabulary();
  const entity = stringList(row.entity_types);
  const status = stringList(row.company_status);
  const policy = stringList(row.email_policy);
  if (!entity.length && !status.length && !policy.length) return undefined;
  return {
    entity_types: entity.length ? entity : base.entity_types,
    company_status: status.length ? status : base.company_status,
    email_policy: policy.length ? policy : base.email_policy,
  };
}

export type SeqVocabulary = {
  lanes: string[];
  step_types: string[];
  signal_roles: string[];
  start_modes: string[];
  watchlist_actions: string[];
  link_kinds: string[];
  providers: SeqProvider[];
  /** True only when both insolvency feeds are engine-ready and connected. False today. */
  insolvency_sources_active: boolean;
  /** Omitted when the vocabulary has no step_type_runnability yet. */
  step_type_runnability?: Record<string, StepTypeRunnability>;
  /** Omitted when the vocabulary has no pipeline_settings.company_filter yet (before migration 0189). */
  company_filter?: CompanyFilterVocabulary;
};

const TTL_MS = 10 * 60 * 1000;

const logged = new Set<string>();

export type RpcClient = {
  schema: (name: string) => {
    rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{
      data: unknown;
      error: { code?: string | null; message?: string | null; details?: string | null } | null;
    }>;
  };
};

/**
 * Portal copy of the live vocabulary, used until sales.seq_vocabulary() answers.
 * sales.seq_vocabulary() is the read, with the user's JWT. No arguments.
 * A failed call keeps this fallback. insolvency_sources_active stays false,
 * so the insolvency step is saved without directory codes.
 * core.seq_vocabulary() is not called from the portal.
 */
export function fallbackVocabulary(): SeqVocabulary {
  return {
    lanes: ["buying_moments", "get_to_know_them", "good_fit", "reach_out"],
    step_types: [...V2_STEP_TYPES],
    signal_roles: ["main", "confirming", "optional", "monitor", "suppressor"],
    start_modes: ["event_led", "audience_led"],
    watchlist_actions: ["wait_for_signal", "enrich_now"],
    link_kinds: [],
    insolvency_sources_active: false,
    providers: [],
  };
}

type Loader = () => Promise<SeqVocabulary>;

let cache: { at: number; value: SeqVocabulary } | null = null;
let testLoader: Loader | null = null;

export function setSeqVocabularyLoaderForTests(next: Loader | null) {
  testLoader = next;
  cache = null;
}

export function resetSeqVocabularyCacheForTests() {
  cache = null;
}

function logFallback() {
  if (logged.has("seq_vocabulary")) return;
  logged.add("seq_vocabulary");
  console.error("sales.seq_vocabulary is not available; using the portal step list.");
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const text = typeof item === "string" ? item.trim().toLowerCase() : "";
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

function providersFrom(value: unknown, fallback: SeqProvider[]): SeqProvider[] {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const out: SeqProvider[] = [];
    for (const [code, meta] of Object.entries(value as Record<string, unknown>)) {
      const row = meta && typeof meta === "object" && !Array.isArray(meta) ? meta as Record<string, unknown> : null;
      const ready = row ? row.engine_ready === true : meta === true;
      if (code.trim()) out.push({ code: code.trim().toLowerCase(), engine_ready: ready });
    }
    return out.length ? out : fallback;
  }
  if (!Array.isArray(value)) return fallback;
  const out: SeqProvider[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim()) {
      const known = fallback.find((row) => row.code === item.trim().toLowerCase());
      out.push({ code: item.trim().toLowerCase(), engine_ready: known?.engine_ready ?? false });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const code = typeof row.code === "string" ? row.code.trim().toLowerCase() : "";
    if (!code) continue;
    out.push({ code, engine_ready: row.engine_ready === true });
  }
  return out.length ? out : fallback;
}

function stepTypeRunnabilityFrom(value: unknown): Record<string, StepTypeRunnability> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, StepTypeRunnability> = {};
  for (const [type, meta] of Object.entries(value as Record<string, unknown>)) {
    const name = type.trim();
    const row = meta && typeof meta === "object" && !Array.isArray(meta) ? meta as Record<string, unknown> : null;
    if (!name || !row) continue;
    out[name] = {
      has_engine_hook: row.has_engine_hook === true,
      handled_by: typeof row.handled_by === "string" ? row.handled_by : "",
      needs_source: row.needs_source === true,
      runs_now: row.runs_now === true,
      reason: typeof row.reason === "string" ? row.reason : "",
    };
  }
  return Object.keys(out).length ? out : undefined;
}

/** Null when the payload is not a vocabulary. */
export function vocabularyFromPayload(data: unknown): SeqVocabulary | null {
  const row = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : null;
  if (!row) return null;
  const stepTypes = stringList(row.step_types ?? row.stepTypes);
  if (stepTypes.length === 0) return null;
  const base = fallbackVocabulary();
  const lanes = stringList(row.lanes);
  const roles = stringList(row.signal_roles ?? row.signalRoles ?? row.roles);
  const startModes = stringList(row.start_modes ?? row.startModes);
  const actions = stringList(row.watchlist_actions ?? row.watchlistActions);
  const links = stringList(row.link_kinds ?? row.linkKinds);
  const stepTypeRunnability = stepTypeRunnabilityFrom(row.step_type_runnability);
  const companyFilter = companyFilterFromPayload(row.pipeline_settings);
  return {
    lanes: lanes.length ? lanes : base.lanes,
    step_types: stepTypes,
    signal_roles: roles.length ? roles : base.signal_roles,
    start_modes: startModes.length ? startModes : base.start_modes,
    watchlist_actions: actions.length ? actions : base.watchlist_actions,
    link_kinds: links.length ? links : base.link_kinds,
    providers: providersFrom(row.providers, base.providers),
    insolvency_sources_active: row.insolvency_sources_active === true,
    ...(stepTypeRunnability ? { step_type_runnability: stepTypeRunnability } : {}),
    ...(companyFilter ? { company_filter: companyFilter } : {}),
  };
}

async function loadFromSales(supabase: RpcClient): Promise<SeqVocabulary | null> {
  const { data, error } = await supabase.schema("sales").rpc(SALES_PIPELINE_RPC.seqVocabulary);
  if (error) {
    if (!isMissingSequenceRpc(error.code, error.message)) {
      logFallback();
    } else {
      logFallback();
    }
    return null;
  }
  return vocabularyFromPayload(data);
}

/**
 * Cached for 10 minutes. A failed or missing sales.seq_vocabulary() falls back
 * to V2_STEP_TYPES and does not fail the chat.
 */
export async function getSeqVocabulary(supabase?: RpcClient | null, now = Date.now()): Promise<SeqVocabulary> {
  if (cache && now - cache.at < TTL_MS) return cache.value;
  try {
    if (testLoader) {
      const value = await testLoader();
      cache = { at: now, value };
      return value;
    }
    if (!SALES_PIPELINE_RPC_ENABLED || !supabase) {
      logFallback();
      const value = fallbackVocabulary();
      cache = { at: now, value };
      return value;
    }
    const loaded = await loadFromSales(supabase);
    if (!loaded) {
      logFallback();
      const value = fallbackVocabulary();
      cache = { at: now, value };
      return value;
    }
    cache = { at: now, value: loaded };
    return loaded;
  } catch {
    logFallback();
    const value = fallbackVocabulary();
    cache = { at: now, value };
    return value;
  }
}

export function stepTypeError(type: string, vocabulary: SeqVocabulary): string {
  return `Step type ${type} is not used. Use one of: ${vocabulary.step_types.join(", ")}. Pick the nearest and say what you meant in client_label.`;
}

export function laneError(lane: string, vocabulary: SeqVocabulary): string {
  return `Step lane ${lane} is not used. Use one of: ${vocabulary.lanes.join(", ")}.`;
}

export function roleError(role: string, vocabulary: SeqVocabulary): string {
  return `Step role ${role} is not used. Use one of: ${vocabulary.signal_roles.join(", ")}.`;
}
