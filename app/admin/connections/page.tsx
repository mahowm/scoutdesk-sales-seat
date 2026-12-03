"use client";

import { useEffect, useState } from "react";
import { vaultPresence } from "@/lib/admin/access";
import { adminConnections } from "@/lib/admin/api";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Notice } from "@/components/ui";
import { formatWhen } from "@/lib/format";

export default function AdminConnectionsPage() {
  const { supabase } = useAdmin();
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adminConnections(supabase)
      .then((next) => {
        if (!cancelled) setData(next);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load connections.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  const agents = asRows(data?.agents);
  const sources = asRows(data?.sources);
  const providers = asRows(data?.providers);
  const vault = asRows(data?.vault_keys).map((row) => vaultPresence(row as { name?: string; present?: boolean; value?: unknown }));
  const cron = asRows(data?.cron_jobs);
  const authNote = data?.auth_email && typeof data.auth_email === "object" ? String((data.auth_email as { note?: string }).note || "") : "";

  return (
    <AdminPage title="Connections" description="Agents, sources, providers, cron jobs, and whether each vault key is present. Key values are not shown.">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Section title="Scouts and sources">
        <SimpleTable
          columns={["Code", "Name", "Active", "Signals", "Last signal"]}
          rows={sources.map((row) => [String(row.code || ""), String(row.name || ""), row.is_active ? "Yes" : "No", String(row.signals_total ?? 0), formatWhen(typeof row.last_signal_at === "string" ? row.last_signal_at : null)])}
        />
      </Section>
      <Section id="providers" title="Providers">
        <SimpleTable
          columns={["Provider", "OK", "HTTP", "Checked"]}
          rows={providers.map((row) => [String(row.provider || ""), row.ok ? "Yes" : "No", String(row.http_status ?? "—"), formatWhen(typeof row.checked_at === "string" ? row.checked_at : null)])}
        />
      </Section>
      <Section id="agents" title="Agents">
        <SimpleTable
          columns={["Name", "Kind", "Active", "Runs 24h", "Failed"]}
          rows={agents.map((row) => {
            const runs = (row.runs_24h ?? {}) as Record<string, unknown>;
            return [String(row.name || ""), String(row.kind || ""), row.is_active ? "Yes" : "No", String(runs.total ?? 0), String(runs.failed ?? 0)];
          })}
        />
      </Section>
      <Section title="Vault keys">
        <SimpleTable columns={["Name", "Present"]} rows={vault.map((row) => [row.name, row.present])} />
      </Section>
      <Section id="cron" title="Cron jobs">
        <SimpleTable
          columns={["Name", "Schedule", "Active", "Failed 24h"]}
          rows={cron.map((row) => [String(row.name || ""), String(row.schedule || ""), row.active ? "Yes" : "No", String(row.failed_24h ?? 0)])}
        />
      </Section>
      {authNote ? <p className="text-sm text-muted">{authNote}</p> : null}
    </AdminPage>
  );
}

function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="grid scroll-mt-6 gap-2">
      <h2 className="font-serif text-2xl">{title}</h2>
      {children}
    </section>
  );
}

function SimpleTable({ columns, rows }: { columns: string[]; rows: string[][] }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[36rem] text-left text-sm">
        <thead className="border-b border-line text-muted">
          <tr>{columns.map((column) => <th key={column} scope="col" className="px-3 py-2 font-medium">{column}</th>)}</tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={columns.length} className="px-3 py-6 text-muted">No rows yet.</td></tr>
          ) : rows.map((row, index) => (
            <tr key={index} className="border-b border-line last:border-0">
              {row.map((cell, cellIndex) => <td key={cellIndex} className="px-3 py-3">{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function asRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
}
