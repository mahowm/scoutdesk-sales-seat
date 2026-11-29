"use client";

import { useEffect, useState } from "react";
import { adminSequences } from "@/lib/admin/api";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { EmptyState, Notice } from "@/components/ui";

export default function AdminSequencesPage() {
  const { supabase } = useAdmin();
  const [note, setNote] = useState<string | null>(null);
  const [count, setCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adminSequences(supabase)
      .then((result) => {
        if (cancelled) return;
        setNote(result.note || "There are no outreach sequences yet.");
        setCount(result.sequences?.length ?? 0);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load sequences.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  return (
    <AdminPage title="Sequences" description="Outreach sequences. Today the seat uses the drafted opener on each lead and the outcomes a client records.">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {count === 0 ? <EmptyState title="No sequences" body={note || "There are no outreach sequences yet."} /> : null}
    </AdminPage>
  );
}
