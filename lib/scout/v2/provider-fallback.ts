import { getSeqVocabulary, type RpcClient, type SeqProvider, type SeqVocabulary } from "@/lib/scout/v2/vocabulary";

/** Used only when sales.seq_vocabulary has not answered. Not imported by client pages. */
const FALLBACK_PROVIDERS: SeqProvider[] = [
  { code: "lusha", engine_ready: false },
  { code: "apollo", engine_ready: false },
  { code: "hunter", engine_ready: false },
  { code: "tpscheck", engine_ready: true },
  { code: "brightdata", engine_ready: true },
  { code: "fullenrich", engine_ready: true },
  { code: "companies_house", engine_ready: true },
];

export function withFallbackProviders(vocabulary: SeqVocabulary): SeqVocabulary {
  if (vocabulary.providers.length > 0) return vocabulary;
  return { ...vocabulary, providers: FALLBACK_PROVIDERS };
}

export async function getServerSeqVocabulary(supabase?: RpcClient | null, now = Date.now()): Promise<SeqVocabulary> {
  return withFallbackProviders(await getSeqVocabulary(supabase, now));
}
