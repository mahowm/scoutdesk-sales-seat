"use client";

import { useEffect, useState } from "react";
import { listAdminLeads, type AdminLeadFilters } from "@/lib/admin/api";
import { AdminFilters, AdminPage, AdminTable, ContractNote } from "@/components/admin/ui";
import { Field } from "@/components/ui";

const EMPTY: AdminLeadFilters = {
  clientId: null,
  branchId: null,
  stage: null,
  status: null,
  from: null,
  to: null,
  search: null,
};

export default function AdminLeadsPage() {
  const [filters, setFilters] = useState(EMPTY);
  const [comingSoon, setComingSoon] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void listAdminLeads(filters).then((result) => {
      if (!cancelled) setComingSoon(result.comingSoon);
    });
    return () => {
      cancelled = true;
    };
  }, [filters]);

  function set(key: keyof AdminLeadFilters, value: string) {
    setFilters((current) => ({ ...current, [key]: value || null }));
  }

  return (
    <AdminPage
      title="Leads"
      description="Every lead across clients. Filter by client, branch, stage, status, date, or search once the directory is connected."
    >
      {comingSoon ? <ContractNote /> : null}
      <AdminFilters label="Lead filters">
        <Field label="Client">
          <input className="input" value={filters.clientId ?? ""} onChange={(event) => set("clientId", event.target.value)} />
        </Field>
        <Field label="Branch">
          <input className="input" value={filters.branchId ?? ""} onChange={(event) => set("branchId", event.target.value)} />
        </Field>
        <Field label="Stage">
          <input className="input" value={filters.stage ?? ""} onChange={(event) => set("stage", event.target.value)} />
        </Field>
        <Field label="Status">
          <input className="input" value={filters.status ?? ""} onChange={(event) => set("status", event.target.value)} />
        </Field>
        <Field label="From">
          <input className="input" type="date" value={filters.from ?? ""} onChange={(event) => set("from", event.target.value)} />
        </Field>
        <Field label="To">
          <input className="input" type="date" value={filters.to ?? ""} onChange={(event) => set("to", event.target.value)} />
        </Field>
        <Field label="Search">
          <input className="input" value={filters.search ?? ""} onChange={(event) => set("search", event.target.value)} />
        </Field>
      </AdminFilters>
      <AdminTable
        caption="All leads"
        columns={["Company", "Client", "Branch", "Stage", "Status", "Updated"]}
      />
    </AdminPage>
  );
}
