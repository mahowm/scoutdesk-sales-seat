"use client";

import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchFitStatuses, type FitStatus } from "@/lib/sales/fit";

/** Null until the first batch returns. A filter reuses statuses already loaded and does not ask again. */
export function useLeadFit(supabase: SupabaseClient | null, leadIds: string[], actAs: string | null): Map<string, FitStatus> | null {
  const [map, setMap] = useState<Map<string, FitStatus> | null>(null);
  const known = useRef(new Map<string, FitStatus>());
  const key = [...new Set(leadIds.map((id) => id.trim()).filter(Boolean))].sort().join("\n");

  useEffect(() => {
    if (!supabase) return;
    let cancelled = false;
    const ids = key ? key.split("\n") : [];
    const missing = ids.filter((id) => !known.current.has(id));
    if (missing.length === 0) {
      setMap(new Map(known.current));
      return;
    }
    void fetchFitStatuses(supabase, missing, actAs).then((next) => {
      if (cancelled) return;
      for (const [id, status] of next) known.current.set(id, status);
      for (const id of missing) if (!known.current.has(id)) known.current.set(id, "unassessed");
      setMap(new Map(known.current));
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, key, actAs]);

  return map;
}
