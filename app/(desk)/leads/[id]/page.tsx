"use client";

import { useParams } from "next/navigation";
import { LeadWorkspace } from "@/components/lead-workspace";

export default function LeadPage() {
  const params = useParams<{ id: string }>();
  return <LeadWorkspace publishedLeadId={params.id} />;
}
