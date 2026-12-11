"use client";

import { Suspense } from "react";
import { SequenceQueue } from "@/components/admin/sequence-queue";

export default function AdminSequencesPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading lead pipelines…</p>}>
      <SequenceQueue />
    </Suspense>
  );
}
