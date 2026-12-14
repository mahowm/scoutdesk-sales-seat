import type { SupabaseClient } from "@supabase/supabase-js";
import { adminListUsers, adminPreviewLeadAs, type AdminUserRow } from "@/lib/admin/api";

const previews = new Map<string, Record<string, unknown>>();
const previewLoads = new Map<string, Promise<Record<string, unknown>>>();
const users = new Map<string, AdminUserRow[]>();
const userLoads = new Map<string, Promise<AdminUserRow[]>>();

export function clientPreviewKey(leadId: string, userId?: string | null): string {
  return `${leadId}:${userId || ""}`;
}

export function cachedClientPreview(leadId: string, userId?: string | null): Record<string, unknown> | null {
  return previews.get(clientPreviewKey(leadId, userId)) ?? null;
}

/**
 * The client view, shared by the open lead and a prefetch of the next one.
 * A second ask for the same lead and viewer reuses the result. An aborted ask is not stored.
 */
export function loadClientPreview(
  supabase: SupabaseClient,
  leadId: string,
  userId?: string | null,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const key = clientPreviewKey(leadId, userId);
  const cached = previews.get(key);
  if (cached) return Promise.resolve(cached);
  const pending = previewLoads.get(key);
  if (pending) return pending;
  const load = adminPreviewLeadAs(supabase, leadId, userId, signal)
    .then((data) => {
      previews.set(key, data);
      return data;
    })
    .finally(() => {
      if (previewLoads.get(key) === load) previewLoads.delete(key);
    });
  previewLoads.set(key, load);
  return load;
}

export function loadPreviewUsers(supabase: SupabaseClient, clientId: string, signal?: AbortSignal): Promise<AdminUserRow[]> {
  const cached = users.get(clientId);
  if (cached) return Promise.resolve(cached);
  const pending = userLoads.get(clientId);
  if (pending) return pending;
  const load = adminListUsers(supabase, { clientId }, signal)
    .then((rows) => {
      const list = (rows ?? []).filter((row) => row.type === "client_user" && row.user_id);
      users.set(clientId, list);
      return list;
    })
    .finally(() => {
      if (userLoads.get(clientId) === load) userLoads.delete(clientId);
    });
  userLoads.set(clientId, load);
  return load;
}

export function clearLeadPreviewCache(): void {
  previews.clear();
  previewLoads.clear();
  users.clear();
  userLoads.clear();
}
