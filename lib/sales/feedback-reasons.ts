import type { SupabaseClient } from "@supabase/supabase-js";

export type ReasonOption = { value: string; label: string };

export type FeedbackReasonLoad = { ok: true; rows: Record<string, unknown>[] } | { ok: false };

type ParsedReason = ReasonOption & { order: number; appliesTo: string[] | null };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Null when this row cannot be filtered: the column is missing, null, or not a list. */
function appliesTo(row: Record<string, unknown>): string[] | null {
  if (!("applies_to" in row) || row.applies_to == null) return null;
  if (!Array.isArray(row.applies_to)) return null;
  return row.applies_to.filter((item): item is string => typeof item === "string");
}

/**
 * Reasons for one picker.
 * When every row carries `applies_to`, keep those whose list contains `event`.
 * When any row has no list, show every active reason (live, before migration 0067).
 * The option value is the stored code, so an existing code such as `bad_timing` still saves.
 */
export function reasonOptionsFor(rows: readonly Record<string, unknown>[] | null | undefined, event: string): ReasonOption[] {
  const parsed: ParsedReason[] = [];
  for (const row of rows ?? []) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    if (row.is_active === false) continue;
    const value = text(row.code);
    const label = text(row.label);
    if (!value || !label) continue;
    const order = typeof row.sort_order === "number" ? row.sort_order : Number(row.sort_order);
    parsed.push({
      value,
      label,
      order: Number.isFinite(order) ? order : 0,
      appliesTo: appliesTo(row),
    });
  }
  parsed.sort((a, b) => a.order - b.order || a.value.localeCompare(b.value));
  const visible = parsed.some((row) => row.appliesTo === null)
    ? parsed
    : parsed.filter((row) => row.appliesTo?.includes(event));
  return visible.map(({ value, label }) => ({ value, label }));
}

/** While the read is in flight, the picker stays empty. A failed read uses the previous unfiltered list. */
export function pickerReasons(
  loaded: FeedbackReasonLoad | null,
  event: string,
  fallback: readonly ReasonOption[],
): ReasonOption[] {
  if (!loaded) return [];
  if (!loaded.ok) return fallback.map((option) => ({ value: option.value, label: option.label }));
  return reasonOptionsFor(loaded.rows, event);
}

/**
 * Read `public.feedback_reasons` with `select *`.
 * Asking for `applies_to` by name fails on live, where that column does not exist yet.
 */
export async function loadFeedbackReasons(supabase: SupabaseClient): Promise<FeedbackReasonLoad> {
  try {
    const { data, error } = await supabase.from("feedback_reasons").select("*");
    if (error || !Array.isArray(data)) return { ok: false };
    const rows = data.filter(
      (row): row is Record<string, unknown> => Boolean(row) && typeof row === "object" && !Array.isArray(row),
    );
    return { ok: true, rows };
  } catch {
    return { ok: false };
  }
}
