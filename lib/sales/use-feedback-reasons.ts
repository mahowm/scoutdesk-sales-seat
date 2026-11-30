"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadFeedbackReasons, type FeedbackReasonLoad } from "@/lib/sales/feedback-reasons";

export function useFeedbackReasons(supabase: SupabaseClient): FeedbackReasonLoad | null {
  const [loaded, setLoaded] = useState<FeedbackReasonLoad | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadFeedbackReasons(supabase).then((result) => {
      if (!cancelled) setLoaded(result);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  return loaded;
}
