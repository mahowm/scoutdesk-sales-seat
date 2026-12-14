import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CompanyMatchError,
  companyMatchErrorMessage,
  matchConfigSaveArgs,
  matchScoresArgs,
  matchSummaryArgs,
  parseCompanyMatchConfig,
  parseCompanyMatchScores,
  parseCompanyMatchSummary,
  type CompanyMatchConfig,
  type CompanyMatchScore,
  type CompanyMatchSummary,
} from "@/lib/admin/company-match";

/**
 * Company matching calls. Every name is sales.admin_company_match_* on the signed-in aal2 session.
 * Nothing here uses a service-role key or writes to the core schema.
 */

type RpcError = { code?: string | null; message?: string | null };

async function call<T>(supabase: SupabaseClient, name: string, params: Record<string, unknown>, parse: (value: unknown) => T): Promise<T> {
  const { data, error } = await supabase.schema("sales").rpc(name, params);
  if (error) {
    const rpc = error as RpcError;
    throw new CompanyMatchError(companyMatchErrorMessage(rpc), rpc.code);
  }
  return parse(data);
}

export function adminCompanyMatchScores(supabase: SupabaseClient, status: "open" | "all"): Promise<CompanyMatchScore[]> {
  return call(supabase, "admin_company_match_scores", matchScoresArgs(status), parseCompanyMatchScores);
}

export function adminCompanyMatchSummary(
  supabase: SupabaseClient,
  config?: Record<string, unknown> | null,
): Promise<CompanyMatchSummary> {
  return call(supabase, "admin_company_match_summary", matchSummaryArgs(config ?? null), (value) => {
    const summary = parseCompanyMatchSummary(value);
    if (!summary) throw new CompanyMatchError("That could not be loaded.");
    return summary;
  });
}

export function adminCompanyMatchConfig(supabase: SupabaseClient): Promise<CompanyMatchConfig> {
  return call(supabase, "admin_company_match_config", {}, parseCompanyMatchConfig);
}

export function adminSetCompanyMatchConfig(
  supabase: SupabaseClient,
  input: { config: Record<string, unknown>; note?: string },
): Promise<CompanyMatchConfig> {
  return call(
    supabase,
    "admin_set_company_match_config",
    matchConfigSaveArgs(input.config, input.note ?? ""),
    parseCompanyMatchConfig,
  );
}
