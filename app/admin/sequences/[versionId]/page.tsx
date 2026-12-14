"use client";

import { Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { SequenceReview } from "@/components/admin/sequence-review";
import { pipelineListFilters, pipelineListHref } from "@/lib/admin/pipeline-list";

function ReviewScreen() {
  const params = useParams<{ versionId: string }>();
  const search = useSearchParams();
  return <SequenceReview versionId={params.versionId} listHref={pipelineListHref(pipelineListFilters(search))} />;
}

export default function AdminSequenceReviewPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading this lead pipeline…</p>}>
      <ReviewScreen />
    </Suspense>
  );
}
