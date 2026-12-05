import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BotsScreen } from "@/components/admin/bots-page";
import { readBotsGate } from "@/lib/admin/bots-gate";

export default async function BotsPage() {
  const gate = await readBotsGate();
  if (gate === "deny") notFound();
  return (
    <Suspense fallback={<p className="text-muted">Loading bots…</p>}>
      <BotsScreen unavailable={gate === "missing"} />
    </Suspense>
  );
}
