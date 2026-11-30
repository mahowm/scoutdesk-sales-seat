"use client";

import { useParams } from "next/navigation";
import { SequenceReview } from "@/components/admin/sequence-review";

export default function AdminSequenceReviewPage() {
  const params = useParams<{ versionId: string }>();
  return <SequenceReview versionId={params.versionId} />;
}
