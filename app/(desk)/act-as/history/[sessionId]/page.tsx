"use client";

import { useParams } from "next/navigation";
import { ActAsAudit } from "@/components/act-as-admin";

export default function ActAsAuditPage() {
  const params = useParams<{ sessionId: string }>();
  return <ActAsAudit sessionId={params.sessionId} />;
}
