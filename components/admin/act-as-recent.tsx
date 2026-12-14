"use client";

import { useEffect, useMemo, useState } from "react";
import { recentActAsView, sessionsAfterHistoryError, staffSkipsActAsHistory } from "@/lib/admin/act-as-recent";
import { readRecentActAs, type RecentActAs } from "@/lib/act-as";
import { ActAsNow } from "@/components/admin/act-as-now";
import { useAdmin } from "@/components/admin/context";
import { formatWhen } from "@/lib/format";
import { createSalesClient } from "@/lib/sales/rpc";
import type { ActAsSessionRow } from "@/lib/sales/types";

export function ActAsRecent() {
  const { supabase, whoami } = useAdmin();
  const sales = useMemo(() => createSalesClient(supabase, null), [supabase]);
  const [local, setLocal] = useState<RecentActAs[]>([]);
  const [sessions, setSessions] = useState<ActAsSessionRow[] | null>(null);

  useEffect(() => {
    setLocal(readRecentActAs());
  }, []);

  useEffect(() => {
    if (staffSkipsActAsHistory(whoami.role)) return;
    let cancelled = false;
    void sales
      .listActAsSessions()
      .then((rows) => {
        if (!cancelled) setSessions(rows ?? []);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "";
        const next = sessionsAfterHistoryError(message);
        if (next) setSessions(next);
      });
    return () => {
      cancelled = true;
    };
  }, [sales, whoami.role]);

  return <RecentActAsList sessions={sessions} local={local} />;
}

export function RecentActAsList({
  sessions,
  local,
}: {
  sessions: ActAsSessionRow[] | null;
  local: RecentActAs[];
}) {
  const view = recentActAsView(sessions, local);
  return (
    <section className="grid gap-2" aria-label="Recent">
      <h2 className="font-serif text-2xl">Recent</h2>
      {view.kind === "server" ? (
        <ul className="grid gap-2">
          {view.rows.map((row) => (
            <li key={row.session_id} className="card flex items-center justify-between gap-3 p-3 text-sm">
              <span>
                <span className="font-semibold [overflow-wrap:anywhere]">{row.target_email || "Client user"}</span>
                <span className="block text-muted">{formatWhen(row.started_at)} · {row.status}</span>
              </span>
              <ActAsNow userId={row.target_user_id} clientId={row.client_id} name={row.target_email || "this user"} />
            </li>
          ))}
        </ul>
      ) : null}
      {view.kind === "local" ? (
        <ul className="grid gap-2">
          {view.rows.map((row) => (
            <li key={row.userId} className="card flex items-center justify-between gap-3 p-3 text-sm">
              <span>
                <span className="font-semibold [overflow-wrap:anywhere]">{row.name}</span>
                <span className="block text-muted">{row.place} · {formatWhen(row.at)}</span>
              </span>
              <ActAsNow userId={row.userId} clientId={row.clientId} name={row.name} clientName={row.place} />
            </li>
          ))}
        </ul>
      ) : null}
      {view.kind === "empty" ? <p className="text-sm text-muted">People you open will be listed here.</p> : null}
    </section>
  );
}
