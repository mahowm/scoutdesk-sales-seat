import { readPipelineContext } from "@/lib/scout/v2/pipeline-context";

/** The engine cap. The prompt does not trim further. */
export const PIPELINE_FULL_MAX = 30_000;

const SENSITIVE = /key|token|secret|password|vault/i;
const DROP_TOP = new Set(["edit_ops", "based_on", "caller", "content_hash", "version_id", "access_method", "adapter_status", "queue_id", "cost", "costs", "internal_settings", "redacted"]);

export type PipelineFullClient = {
  schema(name: string): { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string | null; message?: string | null } | null }> };
};

export type PipelineFullLoad = { ok: true; view: unknown } | { ok: false; code: string };

/** True when this database has not got sales.scout_pipeline_client_view yet. */
export function clientViewMissing(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false;
  const code = error.code || "";
  const message = error.message || "";
  return code === "PGRST202" || /could not find the function/i.test(message) || /schema cache/i.test(message);
}

/**
 * Full view for an edit chat, through the signed-in user's client.
 * sales.scout_pipeline_client_view checks ownership and strips internals,
 * staff settings, and source names. A missing function is not a view.
 * There is no service-role client.
 */
export async function loadScoutPipelineClientView(
  supabase: PipelineFullClient,
  input: { sequenceId: string; actAs: string | null },
): Promise<PipelineFullLoad & { missing?: boolean }> {
  if (!input.sequenceId) return { ok: false, code: "no_sequence" };
  try {
    const { data, error } = await supabase.schema("sales").rpc("scout_pipeline_client_view", {
      p_sequence_id: input.sequenceId,
      p_act_as_session: input.actAs,
    });
    if (clientViewMissing(error) || (!error && data == null)) return { ok: false, code: "missing", missing: true };
    if (error || data == null) return { ok: false, code: (error?.code || "unavailable").slice(0, 40) };
    return { ok: true, view: data };
  } catch {
    return { ok: false, code: "unavailable" };
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Names, codes and provider names found in a view, for the client redaction list. */
export function sourceNamesIn(view: unknown): string[] {
  const names = new Set<string>();
  const walk = (value: unknown, key = "") => {
    if (typeof value === "string") {
      if (/name|code|provider|vendor|source/i.test(key) && value.trim().length >= 3) names.add(value.trim());
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, key);
      return;
    }
    const row = asRecord(value);
    if (!row) return;
    for (const [child, next] of Object.entries(row)) walk(next, child);
  };
  walk(view);
  return [...names];
}

function clientSources(value: unknown): Array<{ category: string; status: string }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const source = asRecord(item);
    if (!source) return [];
    const category = text(source.category);
    const status = text(source.status);
    if (!category && !status) return [];
    return [{ category, status }];
  });
}

function cleanStep(step: unknown): Record<string, unknown> | null {
  const row = asRecord(step);
  if (!row) return null;
  const next: Record<string, unknown> = {
    key: text(row.key) || text(row.step_key),
    lane: text(row.lane),
    type: text(row.type) || text(row.step_type),
    client_label: text(row.client_label) || text(row.label),
  };
  if (row.client_settings && typeof row.client_settings === "object") next.client_settings = row.client_settings;
  const sources = clientSources(row.sources);
  if (sources.length) next.sources = sources;
  if (typeof row.source_count === "number") next.source_count = row.source_count;
  if (Array.isArray(row.source_kinds)) next.source_kinds = row.source_kinds;
  const state = text(row.state);
  if (state === "runs_now" || state === "pending_connect" || state === "needs_build") next.state = state;
  if (typeof row.required === "boolean") next.required = row.required;
  if (typeof row.runs_now === "boolean") next.runs_now = row.runs_now;
  return next;
}

function dropSensitive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropSensitive);
  const row = asRecord(value);
  if (!row) return value;
  const next: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(row)) {
    if (SENSITIVE.test(key) || DROP_TOP.has(key)) continue;
    if (key === "internal") continue;
    next[key] = dropSensitive(child);
  }
  return next;
}

/**
 * The client-visible definition already on the context, with source names and
 * internals removed. Used until a client-callable full-view RPC answers.
 */
export function fallbackPipelineFull(context: unknown): unknown {
  const pipeline = asRecord(readPipelineContext(context).value);
  const sequence = asRecord(pipeline?.sequence);
  const latest = asRecord(asRecord(pipeline?.structure)?.latest);
  const rawSteps = Array.isArray(latest?.steps) ? latest.steps : Array.isArray(sequence?.steps) ? sequence.steps : [];
  const steps = rawSteps.flatMap((step) => {
    const cleaned = cleanStep(step);
    return cleaned ? [cleaned] : [];
  });
  const settings = asRecord(sequence?.settings) ?? asRecord(latest?.settings);
  return {
    sequence: {
      name: text(sequence?.name),
      client_label: text(sequence?.client_label),
      audience_summary: text(sequence?.audience_summary),
    },
    steps,
    ...(settings ? { settings: dropSensitive(settings) } : {}),
    truncated: false,
    omitted: [],
    source: "client_definition",
  };
}

/** Prompt text from the client view. Source names and ids are already gone. */
export function pipelineAsBuiltText(view: unknown, max = PIPELINE_FULL_MAX): { text: string; truncated: boolean; omitted: string[] } {
  const row = asRecord(view) ?? {};
  const steps = (Array.isArray(row.steps) ? row.steps : []).flatMap((step) => {
    const cleaned = cleanStep(step);
    return cleaned ? [cleaned] : [];
  });
  const limited = asRecord(row.internal_settings);
  const coverage = row.coverage ?? limited?.coverage;
  const readiness = row.readiness_status ?? limited?.readiness_status;
  const body: Record<string, unknown> = {
    steps,
    ...(row.settings ? { settings: dropSensitive(row.settings) } : {}),
    ...(coverage != null ? { coverage } : {}),
    ...(readiness != null ? { readiness_status: readiness } : {}),
  };
  const redacted = Array.isArray(row.redacted) ? row.redacted.filter((item): item is string => typeof item === "string") : [];
  const omitted = Array.isArray(row.omitted) ? row.omitted.filter((item): item is string => typeof item === "string") : [];
  const truncated = row.truncated === true;
  let text = JSON.stringify(body);
  if (text.length > max) {
    text = text.slice(0, max);
  }
  const header = [
    truncated ? `Truncated. Omitted: ${omitted.join(", ") || "extra detail"}. Steps are all listed.` : "Staff only. Do not quote source or tool names to the client.",
    redacted.length ? `Redacted: ${redacted.join(", ")}.` : "",
  ].filter(Boolean).join(" ");
  return { text: `${header}\n${text}`, truncated, omitted };
}

export const EDIT_OPEN_LINE = "I can't open this lead pipeline to edit just now. Please refresh the page and try again.";
export const EDIT_OPEN_TAG = "scout_edit_unavailable";

export function stampFromRecord(data: unknown): { versionId: string; contentHash: string } {
  const row = asRecord(data);
  return { versionId: text(row?.version_id), contentHash: text(row?.content_hash) };
}

/**
 * Load the built pipeline after start_sequence_edit has already succeeded.
 * A missing client-view function falls back to the definition already on the context.
 * A refused call does not fall back and does not use another sequence id.
 */
export async function loadEditMaterials(input: {
  supabase: PipelineFullClient;
  sequenceId: string;
  actAs: string | null;
  context: unknown;
  start: unknown;
  startFailed: boolean;
}): Promise<{ blocked: string | null; text: string; names: string[]; versionId: string; contentHash: string }> {
  if (input.startFailed) {
    console.error(EDIT_OPEN_TAG);
    return { blocked: EDIT_OPEN_LINE, text: "", names: [], versionId: "", contentHash: "" };
  }
  const started = stampFromRecord(input.start);
  const loaded = await loadScoutPipelineClientView(input.supabase, { sequenceId: input.sequenceId, actAs: input.actAs });
  const view = loaded.ok ? loaded.view : fallbackPipelineFull(input.context);
  if (!loaded.ok && !loaded.missing && loaded.code !== "missing") {
    console.error(`${EDIT_OPEN_TAG} ${loaded.code}`);
    return { blocked: EDIT_OPEN_LINE, text: "", names: [], versionId: "", contentHash: "" };
  }
  const fromView = stampFromRecord(view);
  const built = pipelineAsBuiltText(view);
  return {
    blocked: null,
    text: built.text,
    names: sourceNamesIn(loaded.ok ? loaded.view : {}),
    versionId: started.versionId || fromView.versionId,
    contentHash: started.contentHash || fromView.contentHash,
  };
}

export function redactSourceNames(text: string, names: string[]): { text: string; hit: boolean } {
  const usable = [...new Set(names.map((name) => name.trim()).filter((name) => name.length >= 3))];
  if (!usable.length || !text.trim()) return { text, hit: false };
  const pattern = new RegExp(usable.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i");
  if (!pattern.test(text)) return { text, hit: false };
  const kept = text.split(/(?<=[.!?])\s+/).filter((sentence) => !pattern.test(sentence));
  const next = kept.join(" ").replace(/\n{3,}/g, "\n\n").trim();
  return { text: next || "Our team will check that detail.", hit: true };
}
