import type { SupabaseClient } from "@supabase/supabase-js";
import type { GlanceCounts, GlanceKey } from "@/lib/admin/bdm-lead";
import type { DraftView } from "@/lib/sales/present";

/** Shown wherever a lead's personal contact details stay hidden. */
export const CONTACT_HELD_LINE = "Contact details appear once this company is confirmed as a good fit.";

export type FitStatus = "fit" | "not_fit" | "unassessed";
export type ContactState = "pending" | "open" | "held";

const FIT_BATCH = 1000;
const PERSONAL_GLANCE: GlanceKey[] = ["decisionMakers", "linkedin", "verifiedEmails", "callableMobiles", "withheldPhones"];

export function parseFitStatus(value: unknown): FitStatus | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "fit" || text === "not_fit" || text === "unassessed") return text;
  return null;
}

export function contactsOpen(status: FitStatus | null | undefined): boolean {
  return status === "fit";
}

/** Missing ids and a missing map stay closed. Pending is only before the call returns. */
export function contactState(map: Map<string, FitStatus> | null, leadId: string): ContactState {
  if (!map) return "pending";
  return contactsOpen(map.get(leadId)) ? "open" : "held";
}

export function glanceForFit(counts: GlanceCounts, open: boolean): GlanceCounts {
  if (open) return counts;
  const next = { ...counts };
  for (const key of PERSONAL_GLANCE) next[key] = null;
  return next;
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const LINKEDIN = /linkedin\.com\//i;
const PHONE = /(?:\+?\d[\d\s().-]{7,}\d)/;

export function textRevealsContact(value: string): boolean {
  return EMAIL.test(value) || LINKEDIN.test(value) || PHONE.test(value);
}

/** A draft that names a person, or shows an email, a profile link, or a number. */
export function draftRevealsContact(draft: DraftView): boolean {
  if (draft.personId || draft.personName) return true;
  if (draft.asset === "phone_card" || draft.channel === "call" || draft.channel === "linkedin") return true;
  const text = `${draft.subject ?? ""}\n${draft.body}`;
  return textRevealsContact(text);
}

function fitRows(data: unknown): Array<{ lead_id?: unknown; fit_status?: unknown }> {
  if (Array.isArray(data)) return data as Array<{ lead_id?: unknown; fit_status?: unknown }>;
  return [];
}

/**
 * Batch fit for list pages. At most 1000 ids per call.
 * A failed call returns an empty map, so every lead stays closed.
 */
export async function fetchFitStatuses(
  supabase: SupabaseClient,
  leadIds: string[],
  actAs: string | null = null,
): Promise<Map<string, FitStatus>> {
  const ids = [...new Set(leadIds.map((id) => id.trim()).filter(Boolean))];
  const map = new Map<string, FitStatus>();
  try {
    for (let index = 0; index < ids.length; index += FIT_BATCH) {
      const chunk = ids.slice(index, index + FIT_BATCH);
      const { data, error } = await supabase.schema("sales").rpc("lead_fit_statuses", {
        p_lead_ids: chunk,
        p_act_as_session: actAs,
      });
      if (error) return new Map();
      for (const row of fitRows(data)) {
        const leadId = typeof row.lead_id === "string" ? row.lead_id : "";
        const status = parseFitStatus(row.fit_status);
        if (leadId && status) map.set(leadId, status);
      }
    }
  } catch {
    return new Map();
  }
  return map;
}

/** One lead. Anything other than fit, including a failed call, stays closed. */
export async function fetchFitStatus(
  supabase: SupabaseClient,
  leadId: string,
  actAs: string | null = null,
): Promise<FitStatus> {
  try {
    const { data, error } = await supabase.schema("sales").rpc("lead_fit_status", {
      p_lead_id: leadId,
      p_act_as_session: actAs,
    });
    if (error) return "unassessed";
    return parseFitStatus(data) ?? "unassessed";
  } catch {
    return "unassessed";
  }
}
