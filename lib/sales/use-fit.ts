"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchFitStatuses, type FitStatus } from "@/lib/sales/fit";

/** Null until the batch returns. A failed call comes back as an empty map, which stays closed. */
export function useLeadFit(supabase: SupabaseClient | null, leadIds: string[], actAs: string | null): Map<string, FitStatus> | null {
  const [map, setMap] = useState<Map<string, FitStatus> | null>(null);
  const key = [...new Set(leadIds.map((id) => id.trim()).filter(Boolean))].sort().join("\n");

  useEffect(() => {
    if (!supabase) return;
    let cancelled = false;
    setMap(null);
    const ids = key ? key.split("\n") : [];
    void fetchFitStatuses(supabase, ids, actAs).then((next) => {
      if (!cancelled) setMap(next);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, key, actAs]);

  return map;
}
