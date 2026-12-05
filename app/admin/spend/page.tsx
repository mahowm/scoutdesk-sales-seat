"use client";

import { useEffect, useState } from "react";
import { adminSpend } from "@/lib/admin/api";
import { useAdmin } from "@/components/admin/context";
import { AdminFilters, AdminPage } from "@/components/admin/ui";
import { Field, Notice } from "@/components/ui";
import { formatGbp } from "@/lib/format";

export default function AdminSpendPage() {
  const { supabase } = useAdmin();
  const [clientId, setClientId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [filtersReady, setFiltersReady] = useState(false);
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setFrom(params.get("from") || "");
    setTo(params.get("to") || "");
    setFiltersReady(true);
  }, []);

  useEffect(() => {
    if (!filtersReady) return;
    let cancelled = false;
    void adminSpend(supabase, {
      clientId,
      from: from ? new Date(from).toISOString() : null,
      to: to ? new Date(`${to}T23:59:59`).toISOString() : null,
    })
      .then((next) => {
        if (!cancelled) setData(next);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load spend.");
      });
    return () => {
      cancelled = true;
    };
  }, [filtersReady, supabase, clientId, from, to]);

  const providers = Array.isArray(data?.by_provider) ? (data.by_provider as Record<string, unknown>[]) : [];
  const days = Array.isArray(data?.by_day) ? (data.by_day as Record<string, unknown>[]) : [];
  const clients = Array.isArray(data?.by_client) ? (data.by_client as Record<string, unknown>[]) : [];
  const leads = Array.isArray(data?.by_lead_top100) ? (data.by_lead_top100 as Record<string, unknown>[]) : [];
  const maxDay = Math.max(1, ...days.map((day) => (typeof day.gbp === "number" ? day.gbp : 0)));

  return (
    <AdminPage title="Spend" description="Credits and pounds from the provider ledger, by provider, day, client and lead.">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <AdminFilters label="Spend filters">
        <Field label="Client id"><input className="input" value={clientId} onChange={(event) => setClientId(event.target.value)} /></Field>
        <Field label="From"><input className="input" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
        <Field label="To"><input className="input" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></Field>
      </AdminFilters>
      <p className="font-serif text-3xl">{typeof data?.total_gbp === "number" ? formatGbp(data.total_gbp) : "—"}</p>
      <section className="grid gap-2">
        <h2 className="font-serif text-2xl">By day</h2>
        <ul className="grid gap-2">
          {days.map((day) => (
            <li key={String(day.day)} className="grid grid-cols-[7rem_1fr_5rem] items-center gap-2 text-sm">
              <span>{String(day.day)}</span>
              <span className="h-2 rounded-full bg-line">
                <span className="block h-2 rounded-full bg-copper" style={{ width: `${Math.max(2, ((typeof day.gbp === "number" ? day.gbp : 0) / maxDay) * 100)}%` }} />
              </span>
              <span>{typeof day.gbp === "number" ? formatGbp(day.gbp) : "—"}</span>
            </li>
          ))}
        </ul>
      </section>
      <MoneyTable title="By provider" columns={["Provider", "Units", "£", "Events"]} rows={providers.map((row) => [String(row.provider || ""), String(row.units ?? ""), typeof row.gbp === "number" ? formatGbp(row.gbp) : "—", String(row.events ?? "")])} />
      <MoneyTable title="By client" columns={["Client", "£"]} rows={clients.map((row) => [String(row.client_name || ""), typeof row.gbp === "number" ? formatGbp(row.gbp) : "—"])} />
      <MoneyTable title="Top leads" columns={["Company", "Client", "State", "£"]} rows={leads.map((row) => [String(row.company_name || ""), String(row.client_name || ""), String(row.state || ""), typeof row.gbp === "number" ? formatGbp(row.gbp) : "—"])} />
    </AdminPage>
  );
}

function MoneyTable({ title, columns, rows }: { title: string; columns: string[]; rows: string[][] }) {
  return (
    <section className="grid gap-2">
      <h2 className="font-serif text-2xl">{title}</h2>
      <div className="card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line text-muted">
            <tr>{columns.map((column) => <th key={column} scope="col" className="px-3 py-2 font-medium">{column}</th>)}</tr>
          </thead>
          <tbody>
            {rows.length === 0 ? <tr><td colSpan={columns.length} className="px-3 py-6 text-muted">No rows yet.</td></tr> : rows.map((row, index) => (
              <tr key={index} className="border-b border-line last:border-0">{row.map((cell, cellIndex) => <td key={cellIndex} className="px-3 py-3">{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
