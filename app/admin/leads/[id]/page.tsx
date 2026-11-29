"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { adminPhoneDisplay } from "@/lib/admin/access";
import { adminGetLead } from "@/lib/admin/api";
import { LeadActions } from "@/components/admin/lead-actions";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Notice } from "@/components/ui";
import { formatGbp, formatWhen, stageLabel } from "@/lib/format";

export default function AdminLeadPage() {
  const params = useParams<{ id: string }>();
  const { supabase } = useAdmin();
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    void adminGetLead(supabase, params.id)
      .then(setData)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load this lead."));
  }, [supabase, params.id]);

  useEffect(() => {
    load();
  }, [load]);

  const lead = (data?.lead ?? {}) as Record<string, unknown>;
  const company = (data?.company ?? {}) as Record<string, unknown>;
  const contacts = Array.isArray(data?.contacts) ? (data.contacts as Record<string, unknown>[]) : [];
  const history = Array.isArray(data?.state_history) ? (data.state_history as Record<string, unknown>[]) : [];
  const costs = (data?.costs ?? {}) as Record<string, unknown>;
  const name = text(company.name) || text(lead.company_name) || "Lead";

  return (
    <AdminPage title={name} description="Research, contacts, costs and the actions your role allows. Approving a lead does not publish it.">
      <Link href="/admin/leads" className="text-sm text-muted hover:text-ink">All leads</Link>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {!data && !error ? <p className="text-muted">Loading the lead…</p> : null}
      {data ? (
        <>
          <p className="text-sm text-muted">
            {stageLabel(text(lead.state))} · {text(data.client && typeof data.client === "object" ? (data.client as Record<string, unknown>).name : null) || "Client"}
          </p>
          <section className="grid gap-3">
            <h2 className="font-serif text-2xl">Contacts</h2>
            {contacts.length === 0 ? <p className="text-sm text-muted">No contacts on this lead.</p> : null}
            {contacts.map((contact) => (
              <article key={text(contact.person_id) || text(contact.name)} className="card p-4 text-sm">
                <h3 className="font-semibold">{text(contact.name) || "Unnamed contact"}</h3>
                <p className="text-muted">{[text(contact.job_title), text(contact.persona)].filter(Boolean).join(" · ")}</p>
                <ul className="mt-2 grid gap-1">
                  {(Array.isArray(contact.contact_points) ? contact.contact_points : []).map((point, index) => {
                    const row = point as Record<string, unknown>;
                    if (row.kind !== "phone") {
                      return <li key={index}>{text(row.kind) || "Contact"}: {row.value_withheld ? "Withheld" : text(row.value) || "—"}</li>;
                    }
                    const shown = adminPhoneDisplay({
                      value: text(row.value),
                      value_withheld: row.value_withheld === true,
                      is_switchboard: row.is_switchboard === true,
                    });
                    return (
                      <li key={index}>
                        {shown.label}
                        {shown.number ? ` · ${shown.number}` : ""}
                        {text(row.tps_ctps_status) ? ` · ${text(row.tps_ctps_status)}` : ""}
                      </li>
                    );
                  })}
                </ul>
              </article>
            ))}
          </section>
          <section>
            <h2 className="font-serif text-2xl">Timeline</h2>
            <ol className="mt-2 grid gap-2 text-sm">
              {history.map((item, index) => (
                <li key={index}>
                  {stageLabel(text(item.to_state) || text(item.state))} · {formatWhen(text(item.at) || text(item.changed_at))}
                </li>
              ))}
            </ol>
          </section>
          <p className="text-sm">Cost to date {typeof costs.total_gbp === "number" ? formatGbp(costs.total_gbp) : "—"}</p>
          <LeadActions leadId={params.id} onDone={load} />
        </>
      ) : null}
    </AdminPage>
  );
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}
