import type { RpcClient } from "@/lib/scout/v2/vocabulary";
import { normaliseLinkedInPage } from "@/lib/compliance";

export type ProfileMirrorPending = { area?: string | null; linkedin?: string | null };

/**
 * Args for sales.upsert_my_profile, the same call the profile screen uses.
 * Only an empty field is filled. A value already on the profile is left alone.
 * Returns null when there is nothing to write.
 */
export function profileMirrorArgs(
  current: { area_covered?: string | null; linkedin_url?: string | null },
  pending: ProfileMirrorPending,
  session: string | null,
): Record<string, unknown> | null {
  const args: Record<string, unknown> = { p_act_as_session: session };
  let write = false;
  const area = (pending.area || "").trim();
  if (!(current.area_covered || "").trim() && area) {
    args.p_area_covered = area;
    write = true;
  }
  const linkedin = normaliseLinkedInPage(pending.linkedin || "");
  if (!(current.linkedin_url || "").trim() && linkedin) {
    args.p_linkedin_url = linkedin;
    write = true;
  }
  return write ? args : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Re-reads the profile, then writes only empty fields. Failures stay quiet. */
export async function mirrorEmptyProfileFields(
  supabase: RpcClient,
  session: string | null,
  pending: ProfileMirrorPending,
): Promise<void> {
  if (!(pending.area || "").trim() && !(pending.linkedin || "").trim()) return;
  try {
    const loaded = await supabase.schema("sales").rpc("get_my_profile", { p_act_as_session: session });
    if (loaded.error) return;
    const profile = record(record(loaded.data)?.profile);
    const args = profileMirrorArgs({
      area_covered: typeof profile?.area_covered === "string" ? profile.area_covered : "",
      linkedin_url: typeof profile?.linkedin_url === "string" ? profile.linkedin_url : "",
    }, pending, session);
    if (!args) return;
    await supabase.schema("sales").rpc("upsert_my_profile", args);
  } catch {
    // The chat carries on. The memory fact is already stored.
  }
}
