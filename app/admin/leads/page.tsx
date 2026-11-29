"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { adminGetLead, adminListLeads, type AdminLeadListRow } from "@/lib/admin/api";
import { glanceFromRow, mergeGlance, projectAdminLead, type BdmProjection } from "@/lib/admin/bdm-lead";
import { GlanceIcons } from "@/components/admin/glance-icons";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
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
  const [details, setDetails] = useState<Record<string, BdmProjection | null>>({});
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

  useEffect(() => {
    if (!rows?.length) return;
    let cancelled = false;
    const ids = rows.map((row) => row.lead_id).filter(Boolean);
    void (async () => {
      for (let index = 0; index < ids.length; index += 4) {
        const slice = ids.slice(index, index + 4);
        const pairs = await Promise.all(
          slice.map(async (id) => {
            try {
              return [id, projectAdminLead(await adminGetLead(supabase, id))] as const;
            } catch {
              return [id, null] as const;
            }
          }),
        );
        if (cancelled) return;
        setDetails((current) => {
          const next = { ...current };
          for (const [id, projection] of pairs) next[id] = projection;
          return next;
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rows, supabase]);

  const total = rows?.[0]?.total_count ?? 0;

  return (
    <AdminPage title="Leads" description="Every lead, newest state change first. Open a row for research, contacts, drafts and actions.">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <form className="card grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-3" aria-label="Lead filters" onSubmit={(event) => event.preventDefault()}>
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
      </form>
      {rows && rows.length === 0 ? <p className="text-sm text-muted">No leads match these filters.</p> : null}
      <div className="grid gap-3">
        {(rows ?? []).map((row) => {
          const projection = details[row.lead_id];
          const counts = mergeGlance(glanceFromRow(row as unknown as Record<string, unknown>).counts, projection?.glance ?? null);
          return (
            <article key={row.lead_id} className="card p-4">
              <Link className="font-semibold underline-offset-2 hover:underline" href={`/admin/leads/${row.lead_id}`}>
                {row.company_name || "Unnamed company"}
              </Link>
              <p className="text-sm text-muted">
                {row.client_name || "Client"} · {stageLabel(row.state)} · {row.lead_type || "Lead"}
              </p>
              {row.headline ? <p className="mt-1 text-sm">{row.headline}</p> : null}
              <div className="mt-3">
                <GlanceIcons counts={counts} profiles={projection?.profiles ?? []} />
              </div>
              <p className="mt-2 text-xs text-muted">
                {formatWhen(row.state_changed_at)}
                {typeof row.cost_to_date_gbp === "number" ? ` · ${formatGbp(row.cost_to_date_gbp)}` : ""}
              </p>
            </article>
          );
        })}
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
