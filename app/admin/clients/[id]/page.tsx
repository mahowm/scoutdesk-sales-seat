"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { canEditClient, canManageUsers } from "@/lib/admin/access";
import { adminGetClient, adminUpdateClient } from "@/lib/admin/api";
import { AddBranchButton, ClientReadinessPanel } from "@/components/admin/add-client";
import { SignupSuspension } from "@/components/admin/signup-suspension";
import { loadClientReadiness, type ClientReadiness } from "@/lib/admin/new-client";
import { ActAsNow } from "@/components/admin/act-as-now";
import { PreRegisterForm } from "@/components/admin/preregister-form";
import { useAdmin } from "@/components/admin/context";
import { StaffActionsPanel } from "@/components/admin/staff-actions";
import { CompanyFilterPanel } from "@/components/admin/company-filter";
import { AdminPage } from "@/components/admin/ui";
import { Button, Field, Notice } from "@/components/ui";
import { formatGbp } from "@/lib/format";

const STATUSES = ["onboarding", "active", "paused", "churned"];

export default function AdminClientPage() {
  const params = useParams<{ id: string }>();
  const { supabase, whoami } = useAdmin();
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("active");
  const [target, setTarget] = useState("");
  const [cap, setCap] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<ClientReadiness | null>(null);
  const [suspended, setSuspended] = useState(false);

  const load = useCallback(() => {
    void adminGetClient(supabase, params.id)
      .then((next) => {
        setData(next);
        const client = (next.client ?? {}) as Record<string, unknown>;
        if (typeof client.status === "string") setStatus(client.status);
        if (typeof client.monthly_lead_target === "number") setTarget(String(client.monthly_lead_target));
        if (typeof client.cost_cap_per_lead_gbp === "number") setCap(String(client.cost_cap_per_lead_gbp));
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load this client."));
    void loadClientReadiness(supabase, params.id).then(setReadiness);
  }, [supabase, params.id]);

  useEffect(() => {
    load();
  }, [load]);

  const client = (data?.client ?? {}) as Record<string, unknown>;
  const branches = Array.isArray(data?.branches) ? (data.branches as Record<string, unknown>[]) : [];
  const name = typeof client.name === "string" ? client.name : "Client";

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    const monthly = target === "" ? undefined : Number(target);
    const cost = cap === "" ? undefined : Number(cap);
    if (reason.trim().length < 3) {
      setError("A reason of at least 3 characters is required.");
      return;
    }
    if (monthly != null && (!Number.isInteger(monthly) || monthly < 0 || monthly > 10000)) {
      setError("The monthly target must be a whole number from 0 to 10,000.");
      return;
    }
    if (cost != null && (Number.isNaN(cost) || cost < 0 || cost > 50)) {
      setError("The per-lead cap must be from £0 to £50.");
      return;
    }
    try {
      await adminUpdateClient(supabase, {
        clientId: params.id,
        reason: reason.trim(),
        status,
        monthlyLeadTarget: monthly,
        costCapPerLeadGbp: cost,
      });
      setMessage("Client settings saved.");
      setReason("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The client was not updated.");
    }
  }

  return (
    <AdminPage title={name} description="Branches, users and the settings an admin can change.">
      <Link href="/admin/clients" className="text-sm text-muted hover:text-ink">All clients</Link>
      <StaffActionsPanel entityType="client" entityId={params.id} />
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {message ? <Notice tone="good">{message}</Notice> : null}
      <ClientReadinessPanel readiness={readiness} />
      <div className="card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Branches</caption>
          <thead className="border-b border-line text-muted">
            <tr>
              {["Branch", "Postcode", "Users", "Published"].map((column) => (
                <th key={column} scope="col" className="px-3 py-2 font-medium">{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {branches.length === 0 ? (
              <tr><td colSpan={4} className="px-3 py-6 text-muted">No branches yet.</td></tr>
            ) : branches.map((branch) => (
              <tr key={String(branch.branch_id)} className="border-b border-line last:border-0">
                <td className="px-3 py-3">{String(branch.name || "Branch")}</td>
                <td className="px-3 py-3">{String(branch.postcode || "—")}</td>
                <td className="px-3 py-3">{String(branch.users ?? "—")}</td>
                <td className="px-3 py-3">{String(branch.published_current ?? "—")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canManageUsers(whoami.can) ? <AddBranchButton clientId={params.id} onDone={load} /> : null}
      <CompanyFilterPanel supabase={supabase} scope={{ clientId: params.id }} title="Company filter for leads outside a lead pipeline" />
      <p className="text-sm">Spend this month {typeof data?.spend_this_month_gbp === "number" ? formatGbp(data.spend_this_month_gbp) : "—"}</p>
      <ClientUsers users={Array.isArray(data?.users) ? (data.users as Record<string, unknown>[]) : []} />
      {canManageUsers(whoami.can) ? <PreRegisterForm initialClientId={params.id} onDone={load} /> : null}
      {canManageUsers(whoami.can) ? (
        <SignupSuspension clientId={params.id} onChanged={load} onSuspended={setSuspended} />
      ) : null}
      {canEditClient(whoami.can) ? (
        <form onSubmit={(event) => void save(event)} className="card grid gap-3 p-4">
          <h2 className="font-serif text-2xl">Client settings</h2>
          {suspended ? (
            <p className="text-sm">Sign-up is disabled, so Change status stays hidden until it is re-enabled.</p>
          ) : (
            <Field label="Change status">
              <select className="select" value={status} onChange={(event) => setStatus(event.target.value)}>
                {STATUSES.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </Field>
          )}
          <Field label="Monthly lead target" hint="0 to 10,000">
            <input className="input" inputMode="numeric" value={target} onChange={(event) => setTarget(event.target.value)} />
          </Field>
          <Field label="Cost cap per lead (£)" hint="£0 to £50">
            <input className="input" inputMode="decimal" value={cap} onChange={(event) => setCap(event.target.value)} />
          </Field>
          <Field label="Reason" hint="Required. At least 3 characters.">
            <textarea className="textarea" value={reason} onChange={(event) => setReason(event.target.value)} required />
          </Field>
          <Button type="submit">Save settings</Button>
        </form>
      ) : (
        <p className="text-sm text-muted">Client settings are read-only for your role.</p>
      )}
    </AdminPage>
  );
}

function ClientUsers({ users }: { users: Record<string, unknown>[] }) {
  const people = users.filter((user) => user.type === "client_user" && typeof user.user_id === "string");
  return (
    <section className="grid gap-2">
      <h2 className="font-serif text-2xl">Users</h2>
      {people.length === 0 ? <p className="text-sm text-muted">No client users yet.</p> : null}
      <ul className="grid gap-2">
        {people.map((user) => (
          <li key={String(user.user_id)} className="card flex items-center justify-between gap-3 p-3 text-sm">
            <span>
              <span className="font-semibold">{String(user.name || user.email || "User")}</span>
              <span className="block text-muted">
                {String(user.email || "")}
                {user.branch_name ? ` · ${String(user.branch_name)}` : user.all_branches ? " · All branches" : ""}
              </span>
            </span>
            <ActAsNow
              userId={String(user.user_id)}
              clientId={typeof user.client_id === "string" ? user.client_id : null}
              name={String(user.name || user.email || "this user")}
              clientName={typeof user.client_name === "string" ? user.client_name : null}
              branchName={typeof user.branch_name === "string" ? user.branch_name : null}
              allBranches={user.all_branches === true}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
