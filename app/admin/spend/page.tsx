"use client";

import { useEffect, useState } from "react";
import { listSpend, type SpendFilters } from "@/lib/admin/api";
import { AdminFilters, AdminPage, AdminTable, ContractNote } from "@/components/admin/ui";
import { Field } from "@/components/ui";

const EMPTY: SpendFilters = { providerId: null, clientId: null, leadId: null };

export default function AdminSpendPage() {
  const [filters, setFilters] = useState(EMPTY);
  const [comingSoon, setComingSoon] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void listSpend(filters).then((result) => {
      if (!cancelled) setComingSoon(result.comingSoon);
    });
    return () => {
      cancelled = true;
    };
  }, [filters]);

  function set(key: keyof SpendFilters, value: string) {
    setFilters((current) => ({ ...current, [key]: value || null }));
  }

  return (
    <AdminPage
      title="Spend"
      description="Credits and pounds, broken down by provider, client, and lead."
    >
      {comingSoon ? <ContractNote /> : null}
      <AdminFilters label="Spend filters">
        <Field label="Provider">
          <input className="input" value={filters.providerId ?? ""} onChange={(event) => set("providerId", event.target.value)} />
        </Field>
        <Field label="Client">
          <input className="input" value={filters.clientId ?? ""} onChange={(event) => set("clientId", event.target.value)} />
        </Field>
        <Field label="Lead">
          <input className="input" value={filters.leadId ?? ""} onChange={(event) => set("leadId", event.target.value)} />
        </Field>
      </AdminFilters>
      <AdminTable caption="Spend" columns={["Provider", "Client", "Lead", "Credits", "£", "Period"]} />
    </AdminPage>
  );
}
