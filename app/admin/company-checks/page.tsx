import { Suspense } from "react";
import { CompanyChecksScreen } from "@/components/admin/company-checks";

export default function CompanyChecksPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading company checks…</p>}>
      <CompanyChecksScreen />
    </Suspense>
  );
}
