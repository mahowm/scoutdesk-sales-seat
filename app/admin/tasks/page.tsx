"use client";

import { Suspense } from "react";
import { StaffActionsPage } from "@/components/admin/staff-actions";

export default function AdminTasksPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading tasks…</p>}>
      <StaffActionsPage />
    </Suspense>
  );
}
