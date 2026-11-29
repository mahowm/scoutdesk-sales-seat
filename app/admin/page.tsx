"use client";

import { useEffect, useState } from "react";
import { dashboardSummary } from "@/lib/admin/api";
import { AdminPage, ContractNote } from "@/components/admin/ui";

const CARDS = ["Leads in play", "Waiting for sign-off", "Credits today", "Spend today (£)"];

export default function AdminDashboardPage() {
  const [comingSoon, setComingSoon] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void dashboardSummary().then((summary) => {
      if (!cancelled) setComingSoon(summary.comingSoon);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AdminPage
      title="Dashboard"
      description="A snapshot of the engine for ScoutDesk staff: pipeline, sign-off, and spend. Figures appear when the admin contract is connected."
    >
      {comingSoon ? <ContractNote /> : null}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {CARDS.map((label) => (
          <li key={label} className="card p-4">
            <p className="text-sm text-muted">{label}</p>
            <p className="mt-2 font-serif text-3xl">—</p>
          </li>
        ))}
      </ul>
    </AdminPage>
  );
}
