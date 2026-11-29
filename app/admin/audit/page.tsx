"use client";

import { useEffect, useState } from "react";
import { adminAuditLog } from "@/lib/admin/api";
import { useAdmin } from "@/components/admin/context";
import { AdminFilters, AdminPage } from "@/components/admin/ui";
import { Field, Notice } from "@/components/ui";
import { formatWhen } from "@/lib/format";

export default function AdminAuditPage() {
  const { supabase } = useAdmin();
  const [action, setAction] = useState("admin_");
  const [entityType, setEntityType] = useState("");
  const [actorType, setActorType] = useState("");
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adminAuditLog(supabase, { action, entityType, actorType, limit: 100, offset: 0 })
      .then((next) => {
        if (!cancelled) setRows(next ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load the audit log.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, action, entityType, actorType]);

  return (
    <AdminPage title="Activity" description="Staff audit log. An action prefix such as admin_ lists every console change. Key hashes are not included.">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <AdminFilters label="Audit filters">
        <Field label="Action prefix"><input className="input" value={action} onChange={(event) => setAction(event.target.value)} /></Field>
        <Field label="Entity type"><input className="input" value={entityType} onChange={(event) => setEntityType(event.target.value)} /></Field>
        <Field label="Actor type"><input className="input" value={actorType} onChange={(event) => setActorType(event.target.value)} /></Field>
      </AdminFilters>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[48rem] text-left text-sm">
          <caption className="sr-only">Audit log</caption>
          <thead className="border-b border-line text-muted">
            <tr>
              {["When", "Who", "Action", "Entity"].map((column) => (
                <th key={column} scope="col" className="px-3 py-2 font-medium">{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(rows ?? []).length === 0 ? (
              <tr><td colSpan={4} className="px-3 py-6 text-muted">No audit rows.</td></tr>
            ) : (rows ?? []).map((row) => (
              <tr key={String(row.id)} className="border-b border-line last:border-0">
                <td className="px-3 py-3">{formatWhen(typeof row.at === "string" ? row.at : null)}</td>
                <td className="px-3 py-3">{String(row.actor_label || row.actor_type || "—")}</td>
                <td className="px-3 py-3">{String(row.action || "")}</td>
                <td className="px-3 py-3">{String(row.entity_type || "")} {String(row.entity_id || "")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AdminPage>
  );
}
