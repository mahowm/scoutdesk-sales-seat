import { mapRunnability, SALES_PIPELINE_RPC_ENABLED, type StepRunnabilityInfo } from "@/lib/scout/v2/pipeline-settings";
import { heldStepsFrom, type HeldStep } from "@/lib/scout/v2/runnability";
import type { RpcClient } from "@/lib/scout/v2/vocabulary";
import { isMissingSequenceRpc } from "@/lib/sequences/model";

const VERSION_BUILD_PLAN = "admin_version_build_plan";
const HELD_LEADS = "admin_seq_held_leads";

/** Null when the function is missing or fails. An empty list means the version has no step states. */
export async function loadVersionBuildPlan(supabase: RpcClient, versionId: string): Promise<StepRunnabilityInfo[] | null> {
  if (!SALES_PIPELINE_RPC_ENABLED || !versionId) return null;
  try {
    const { data, error } = await supabase.schema("sales").rpc(VERSION_BUILD_PLAN, {
      p_version_id: versionId,
    });
    if (error) {
      if (!isMissingSequenceRpc(error.code, error.message)) {
        console.error(`sales version build plan failed: ${(error.code || "").slice(0, 20)}`);
      }
      return null;
    }
    return mapRunnability(data);
  } catch {
    return null;
  }
}

/** Empty when the function is missing. Pass no sequence to read every pipeline the caller can see. */
export async function loadHeldSteps(supabase: RpcClient, sequenceId?: string | null): Promise<HeldStep[]> {
  if (!SALES_PIPELINE_RPC_ENABLED) return [];
  try {
    const args: Record<string, unknown> = {};
    if (sequenceId) args.p_sequence_id = sequenceId;
    const { data, error } = await supabase.schema("sales").rpc(HELD_LEADS, args);
    if (error) {
      if (!isMissingSequenceRpc(error.code, error.message)) {
        console.error(`sales held leads failed: ${(error.code || "").slice(0, 20)}`);
      }
      return [];
    }
    return heldStepsFrom(data);
  } catch {
    return [];
  }
}
