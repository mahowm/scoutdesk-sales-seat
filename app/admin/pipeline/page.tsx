"use client";

import { useEffect, useState } from "react";
import { adminPipelineStages } from "@/lib/admin/api";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Notice } from "@/components/ui";

export default function AdminPipelinePage() {
  const { supabase } = useAdmin();
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adminPipelineStages(supabase)
      .then((next) => {
        if (!cancelled) setData(next);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load pipeline stages.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  const states = Array.isArray(data?.lead_states) ? (data.lead_states as Record<string, unknown>[]) : [];
  const pathways = Array.isArray(data?.pathways) ? (data.pathways as Record<string, unknown>[]) : [];

  return (
    <AdminPage title="Pipeline" description="Lead states and pathway stages. This view is read-only so a wrong edit cannot stop the engine.">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div className="card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Lead states</caption>
          <thead className="border-b border-line text-muted">
            <tr>
              {["State", "Count", "Terminal", "Next"].map((column) => (
                <th key={column} scope="col" className="px-3 py-2 font-medium">{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {states.map((row) => (
              <tr key={String(row.state)} className="border-b border-line last:border-0">
                <td className="px-3 py-3">{String(row.state)}</td>
                <td className="px-3 py-3">{String(row.count ?? 0)}</td>
                <td className="px-3 py-3">{row.terminal ? "Yes" : "No"}</td>
                <td className="px-3 py-3">{Array.isArray(row.next_states) ? row.next_states.join(", ") : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pathways.map((pathway) => (
        <section key={String(pathway.pathway_id)} className="grid gap-2">
          <h2 className="font-serif text-2xl">{String(pathway.name || pathway.lead_type || "Pathway")}</h2>
          <p className="text-sm text-muted">{String(pathway.status || "")} · {String(pathway.leads ?? 0)} leads</p>
          <div className="card overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <caption className="sr-only">Stages</caption>
              <thead className="border-b border-line text-muted">
                <tr>
                  {["Stage", "Order", "Owner", "Queued", "Dispatch"].map((column) => (
                    <th key={column} scope="col" className="px-3 py-2 font-medium">{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(Array.isArray(pathway.stages) ? pathway.stages : []).map((stage) => {
                  const row = stage as Record<string, unknown>;
                  const work = (row.work ?? {}) as Record<string, unknown>;
                  const dispatch = (row.dispatch ?? {}) as Record<string, unknown>;
                  return (
                    <tr key={String(row.stage_id)} className="border-b border-line last:border-0">
                      <td className="px-3 py-3">{String(row.name || row.stage_key)}</td>
                      <td className="px-3 py-3">{String(row.position ?? "")}</td>
                      <td className="px-3 py-3">{String(row.owner_kind || "—")}</td>
                      <td className="px-3 py-3">{String(work.queued ?? 0)}</td>
                      <td className="px-3 py-3">{dispatch.enabled ? "On" : "Off"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </AdminPage>
  );
}
