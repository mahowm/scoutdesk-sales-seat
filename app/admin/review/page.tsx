"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { adminReviewQueue } from "@/lib/admin/api";
import { LeadActions } from "@/components/admin/lead-actions";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Notice } from "@/components/ui";
import { formatWhen, stageLabel } from "@/lib/format";

export default function AdminReviewPage() {
  const { supabase } = useAdmin();
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void adminReviewQueue(supabase)
      .then((next) => {
        if (!cancelled) setRows(next ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load the queue.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, tick]);

  return (
    <AdminPage
      title="Review queue"
      description="Leads waiting for sign-off, already approved and not yet published, or on hold. Approving does not publish."
    >
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {rows && rows.length === 0 ? <p className="text-sm text-muted">Nothing is waiting.</p> : null}
      <div className="grid gap-3">
        {(rows ?? []).map((row) => {
          const leadId = String(row.lead_id ?? "");
          return (
            <article key={leadId} className="card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-semibold">
                    <Link className="underline-offset-2 hover:underline" href={`/admin/leads/${leadId}`}>
                      {String(row.company_name || "Unnamed company")}
                    </Link>
                  </h2>
                  <p className="text-sm text-muted">
                    {String(row.client_name || "Client")} · {String(row.queue || "").replaceAll("_", " ")} · {stageLabel(String(row.state || ""))}
                  </p>
                  {row.headline ? <p className="mt-1 text-sm">{String(row.headline)}</p> : null}
                  <p className="text-xs text-muted">Ready since {formatWhen(typeof row.ready_since === "string" ? row.ready_since : null)}</p>
                </div>
                <button type="button" className="btn btn-secondary" onClick={() => setOpenId(openId === leadId ? null : leadId)}>
                  {openId === leadId ? "Hide actions" : "Actions"}
                </button>
              </div>
              {openId === leadId ? <div className="mt-3"><LeadActions leadId={leadId} onDone={() => setTick((value) => value + 1)} /></div> : null}
            </article>
          );
        })}
      </div>
    </AdminPage>
  );
}
