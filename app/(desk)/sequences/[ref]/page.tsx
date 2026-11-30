"use client";

import { useParams } from "next/navigation";
import { SequenceDetail } from "@/components/sequences/sequence-detail";

export default function SequencePage() {
  const params = useParams<{ ref: string }>();
  const ref = decodeURIComponent(params.ref || "");
  return <SequenceDetail sequenceRef={ref} />;
}
