"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { canManageUsers } from "@/lib/admin/access";
import { adminListClients } from "@/lib/admin/api";
import { AddClientButton } from "@/components/admin/add-client";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Notice } from "@/components/ui";
import { formatGbp } from "@/lib/format";

export default function AdminClientsPage() {
  const { supabase, whoami } = useAdmin();
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void adminListClients(supabase)
      .then((next) => {
        if (!cancelled) setRows(next ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load clients.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, tick]);

  return (
    <AdminPage title="Clients" description="Clients, their branches, open leads and spend this month.">
      {canManageUsers(whoami.can) ? <AddClientButton onDone={() => setTick((value) => value + 1)} /> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {rows && rows.length === 0 ? <p className="text-sm text-muted">No clients yet.</p> : null}
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[48rem] text-left text-sm">
          <caption className="sr-only">Clients</caption>
          <thead className="border-b border-line text-muted">
            <tr>
              {["Client", "Status", "Branches", "Users", "Open leads", "Spend this month"].map((column) => (
                <th key={column} scope="col" className="px-3 py-2 font-medium">{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(rows ?? []).map((row) => (
              <tr key={String(row.client_id)} className="border-b border-line last:border-0">
                <td className="px-3 py-3">
                  <Link className="font-semibold underline-offset-2 hover:underline" href={`/admin/clients/${row.client_id}`}>
                    {String(row.name || "Client")}
                  </Link>
                </td>
                <td className="px-3 py-3">{String(row.status || "—")}</td>
                <td className="px-3 py-3">{String(row.branches ?? "—")}</td>
                <td className="px-3 py-3">{String(row.users ?? "—")}</td>
                <td className="px-3 py-3">{String(row.leads_open ?? "—")}</td>
                <td className="px-3 py-3">{typeof row.spend_this_month_gbp === "number" ? formatGbp(row.spend_this_month_gbp) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AdminPage>
  );
}
