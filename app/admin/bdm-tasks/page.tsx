"use client";

import { useEffect, useState } from "react";
import { adminListClients, adminListTasks, adminListUsers, type AdminUserRow } from "@/lib/admin/api";
import { clientChoices, type NamedId } from "@/lib/admin/preregister";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Button, Field, Notice } from "@/components/ui";
import { formatWhen } from "@/lib/format";

export default function AdminBdmTasksPage() {
  const { supabase } = useAdmin();
  const [clients, setClients] = useState<NamedId[]>([]);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [clientId, setClientId] = useState("");
  const [userId, setUserId] = useState("");
  const [leadId, setLeadId] = useState("");
  const [status, setStatus] = useState("");
  const [dueBefore, setDueBefore] = useState("");
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void adminListClients(supabase).then((next) => setClients(clientChoices(next ?? []))).catch(() => setClients([]));
  }, [supabase]);

  useEffect(() => {
    if (!clientId) {
      setUsers([]);
      return;
    }
    void adminListUsers(supabase, { clientId })
      .then((next) => setUsers((next ?? []).filter((row) => row.type === "client_user" && row.user_id)))
      .catch(() => setUsers([]));
  }, [supabase, clientId]);

  function load() {
    setError(null);
    void adminListTasks(supabase, {
      clientId,
      userId,
      leadId,
      status,
      dueBefore: dueBefore ? `${dueBefore}T23:59:59.000Z` : null,
    })
      .then((next) => setRows(next ?? []))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load tasks."));
  }

  useEffect(() => {
    load();
    // The first view is every task. Filters apply when Search is pressed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);

  return (
    <AdminPage title="BDM tasks" description="Every BDM's tasks. This list is read-only.">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <form
        className="card grid gap-3 p-4 md:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          load();
        }}
      >
        <Field label="Client">
          <select className="select" value={clientId} onChange={(event) => { setClientId(event.target.value); setUserId(""); }}>
            <option value="">All clients</option>
            {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
          </select>
        </Field>
        <Field label="User">
          <select className="select" value={userId} onChange={(event) => setUserId(event.target.value)}>
            <option value="">All users</option>
            {users.map((user) => <option key={user.user_id} value={user.user_id ?? ""}>{user.name || user.email}</option>)}
          </select>
        </Field>
        <Field label="Lead id" hint="A lead id or a published lead id.">
          <input className="input" value={leadId} onChange={(event) => setLeadId(event.target.value)} />
        </Field>
        <Field label="Status">
          <select className="select" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">Any</option>
            <option value="open">Open</option>
            <option value="snoozed">Snoozed</option>
            <option value="done">Done</option>
          </select>
        </Field>
        <Field label="Due before">
          <input className="input" type="date" value={dueBefore} onChange={(event) => setDueBefore(event.target.value)} />
        </Field>
        <div className="flex items-end"><Button type="submit">Search</Button></div>
      </form>
      <p className="text-sm text-muted">{rows ? `${rows.length} shown` : "Loading tasks…"}</p>
      <div className="grid gap-2">
        {(rows ?? []).map((row) => (
          <article key={String(row.task_id)} className="card p-3 text-sm">
            <p className="font-semibold">{String(row.title || "Task")}</p>
            <p className="text-muted">
              {[row.owner_name, row.client_name, row.company_name, row.status].filter(Boolean).join(" · ")}
            </p>
            <p className="text-xs text-muted">
              Due {formatWhen(typeof row.effective_due_at === "string" ? row.effective_due_at : null)}
              {row.type ? ` · ${String(row.type)}` : ""}
            </p>
          </article>
        ))}
        {rows && rows.length === 0 ? <p className="text-sm text-muted">No tasks match these filters.</p> : null}
      </div>
    </AdminPage>
  );
}
