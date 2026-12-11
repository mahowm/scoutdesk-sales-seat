"use client";

import { Suspense } from "react";
import { ConnectorHome } from "@/components/admin/connector-home";

export default function AdminConnectorsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading connectors…</p>}>
      <ConnectorHome />
    </Suspense>
  );
}
