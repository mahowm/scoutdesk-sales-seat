"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { adminListLeads, type AdminLeadListRow } from "@/lib/admin/api";
import { useAdmin } from "@/components/admin/context";
import { AdminFilters, AdminPage } from "@/components/admin/ui";
import { Button, Field, Notice } from "@/components/ui";
import { formatGbp, formatWhen, stageLabel } from "@/lib/format";

const LIMIT = 50;

export default function AdminLeadsPage() {
  const { supabase } = useAdmin();
  const [states, setStates] = useState("");
  const [clientId, setClientId] = useState("");
  const [source, setSource] = useState("");
  const [leadType, setLeadType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<AdminLeadListRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adminListLeads(supabase, {
      states: states.split(",").map((item) => item.trim()).filter(Boolean),
      clientId,
      source,
      leadType,
      from: from ? new Date(from).toISOString() : null,
      to: to ? new Date(`${to}T23:59:59`).toISOString() : null,
      search,
      limit: LIMIT,
      offset,
    })
      .then((next) => {
        if (!cancelled) setRows(next ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load leads.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, states, clientId, source, leadType, from, to, search, offset]);

  const total = rows?.[0]?.total_count ?? 0;

  return (
    <AdminPage title="Leads" description="Every lead, newest state change first. Open a row for research, contacts, drafts and actions.">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <AdminFilters label="Lead filters">
        <Field label="States" hint="Comma-separated, for example ready_to_publish, on_hold">
          <input className="input" value={states} onChange={(event) => { setOffset(0); setStates(event.target.value); }} />
        </Field>
        <Field label="Client id">
          <input className="input" value={clientId} onChange={(event) => { setOffset(0); setClientId(event.target.value); }} />
        </Field>
        <Field label="Source">
          <select className="select" value={source} onChange={(event) => { setOffset(0); setSource(event.target.value); }}>
            <option value="">Any</option>
            <option value="fts">fts</option>
            <option value="contracts_finder">contracts_finder</option>
          </select>
        </Field>
        <Field label="Lead type">
          <input className="input" value={leadType} onChange={(event) => { setOffset(0); setLeadType(event.target.value); }} />
        </Field>
        <Field label="From">
          <input className="input" type="date" value={from} onChange={(event) => { setOffset(0); setFrom(event.target.value); }} />
        </Field>
        <Field label="To">
          <input className="input" type="date" value={to} onChange={(event) => { setOffset(0); setTo(event.target.value); }} />
        </Field>
        <Field label="Search" hint="Company, Companies House number, or lead id">
          <input className="input" value={search} onChange={(event) => { setOffset(0); setSearch(event.target.value); }} />
        </Field>
      </AdminFilters>
      {rows && rows.length === 0 ? <p className="text-sm text-muted">No leads match these filters.</p> : null}
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[52rem] text-left text-sm">
          <caption className="sr-only">All leads</caption>
          <thead className="border-b border-line text-muted">
            <tr>
              {["Company", "Client", "State", "Type", "Changed", "Cost"].map((column) => (
                <th key={column} scope="col" className="px-3 py-2 font-medium">{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(rows ?? []).map((row) => (
              <tr key={row.lead_id} className="border-b border-line last:border-0">
                <td className="px-3 py-3">
                  <Link className="font-semibold underline-offset-2 hover:underline" href={`/admin/leads/${row.lead_id}`}>
                    {row.company_name || "Unnamed company"}
                  </Link>
                  {row.headline ? <p className="text-muted">{row.headline}</p> : null}
                </td>
                <td className="px-3 py-3">{row.client_name || "—"}</td>
                <td className="px-3 py-3">{stageLabel(row.state)}</td>
                <td className="px-3 py-3">{row.lead_type || "—"}</td>
                <td className="px-3 py-3">{formatWhen(row.state_changed_at)}</td>
                <td className="px-3 py-3">{typeof row.cost_to_date_gbp === "number" ? formatGbp(row.cost_to_date_gbp) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3 text-sm">
        <Button variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - LIMIT))}>
          Previous
        </Button>
        <span>
          {rows ? `${offset + 1}–${offset + rows.length} of ${total}` : "Loading…"}
        </span>
        <Button variant="secondary" disabled={!rows || offset + rows.length >= total} onClick={() => setOffset(offset + LIMIT)}>
          Next
        </Button>
      </div>
    </AdminPage>
  );
}
