import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BotsScreen } from "@/components/admin/bots-page";
import { staffBotsPageEnabled } from "@/lib/admin/bots";

export default function BotsPage() {
  if (!staffBotsPageEnabled()) notFound();
  return (
    <Suspense fallback={<p className="text-muted">Loading bots…</p>}>
      <BotsScreen />
    </Suspense>
  );
}
