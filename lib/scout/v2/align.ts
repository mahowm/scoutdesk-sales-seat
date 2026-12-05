import type { HandoffSequence } from "@/lib/scout/handoff";
import { coverageFromSequence, type ThinCoverage } from "@/lib/scout/v2/coverage";
import { validateListSpec, withoutUnknownRegions } from "@/lib/scout/v2/list-spec";
import { alignHandoff, type AlignOptions, type AlignResult } from "@/lib/scout/v2/submit";
import { getSeqVocabulary, type RpcClient, type SeqVocabulary } from "@/lib/scout/v2/vocabulary";

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function listSpecOf(sequence: HandoffSequence): Record<string, unknown> {
  const rules = record(record(sequence.settings)?.qualification_rules);
  return record(rules?.list_spec) ?? {};
}

export type LiveAlignOptions = AlignOptions & {
  supabase?: RpcClient | null;
  vocabulary?: SeqVocabulary;
  now?: string;
  /** The last target list whose areas we could use. */
  previousListSpec?: Record<string, unknown> | null;
};

/**
 * alignHandoff plus the sales.list_spec_validate wrapper when it exists.
 * Problems are plain strings for the model. The TypeScript check is the fallback.
 */
export async function finishAlignment(sequence: HandoffSequence, options: LiveAlignOptions = {}): Promise<AlignResult & { coverage: ThinCoverage | null }> {
  const vocabulary = options.vocabulary ?? await getSeqVocabulary(options.supabase, options.now ? Date.parse(options.now) : undefined);
  const aligned = alignHandoff(sequence, { ...options, vocabulary });
  if (aligned.error) return { ...aligned, coverage: null };
  const spec = listSpecOf(aligned.sequence);
  const check = await validateListSpec(options.supabase ?? null, spec, { usable: aligned.listSpecUsable, problems: [] });
  const issues = [...aligned.issues];
  let next = aligned.sequence;
  if (check.source === "sales.list_spec_validate") {
    for (const problem of check.problems) {
      if (!issues.includes(problem)) issues.push(problem);
    }
    if (check.unknownRegions.length > 0) {
      const kept = withoutUnknownRegions(listSpecOf(next), check.unknownRegions, options.previousListSpec ?? null);
      const settings = { ...(record(next.settings) ?? {}) };
      const rules = { ...(record(settings.qualification_rules) ?? {}) };
      rules.list_spec = kept;
      settings.qualification_rules = rules;
      next = { ...next, settings };
      for (const region of check.unknownRegions) {
        const line = `Unknown region: ${region}. Keep the last area we can use and tell the client in plain words.`;
        if (!issues.includes(line)) issues.push(line);
      }
    }
  }
  const listSpecUsable = check.source === "sales.list_spec_validate" ? check.usable : aligned.listSpecUsable;
  const coverage = options.mode === "draft" ? null : coverageFromSequence(next, { listSpecUsable, now: options.now });
  return { ...aligned, sequence: next, issues, listSpecUsable, coverage };
}
