"use client";

import { useEffect, useState } from "react";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Button, Field, Notice } from "@/components/ui";
import { formatWhen } from "@/lib/format";

type CallRow = {
  id: string;
  clientId: string | null;
  clientName: string;
  phone: string;
  preferredTime: string;
  note: string;
  status: string;
  at: string | null;
};

const STATUSES = ["open", "contacted", "done", "cancelled"] as const;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function parseRows(value: unknown): CallRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const id = text(row.request_id) || text(row.id);
    if (!id) return [];
    return [{
      id,
      clientId: text(row.client_id) || null,
      clientName: text(row.client_name) || "Client",
      phone: text(row.phone),
      preferredTime: text(row.preferred_time),
      note: text(row.note),
      status: text(row.status) || "open",
      at: text(row.created_at) || null,
    }];
  });
}

export default function CallRequestsPage() {
  const { supabase } = useAdmin();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [status, setStatus] = useState("open");
  const [rows, setRows] = useState<CallRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/scout/call-request")
      .then((response) => response.json())
      .then((body: { enabled?: boolean }) => {
        if (!cancelled) setEnabled(body?.enabled === true);
      })
      .catch(() => {
        if (!cancelled) setEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function load(nextStatus = status) {
    setError(null);
    const { data, error: rpcError } = await supabase.schema("sales").rpc("list_call_requests", {
      p_client_id: null,
      p_status: nextStatus || null,
      p_limit: 50,
    });
    if (rpcError) {
      setError(rpcError.message);
      setRows([]);
      return;
    }
    setRows(parseRows(data));
  }

  useEffect(() => {
    if (!enabled) return;
    void load("open");
    // The first open list is enough until the filter changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, supabase]);

  async function setRequestStatus(id: string, next: string) {
    setBusy(id);
    setError(null);
    const { error: rpcError } = await supabase.schema("sales").rpc("admin_set_call_request_status", {
      p_request_id: id,
      p_status: next,
      p_note: null,
    });
    setBusy(null);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    await load();
  }

  return (
    <AdminPage title="Call requests" description="People who asked for a call from Scout.">
      {enabled === false ? <p className="text-sm text-muted">Call requests are not switched on.</p> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {enabled ? (
        <>
          <Field label="Status">
            <select className="input" value={status} onChange={(event) => { setStatus(event.target.value); void load(event.target.value); }}>
              {STATUSES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </Field>
          <ul className="grid gap-3">
            {rows.map((row) => (
              <li key={row.id} className="card grid gap-2 p-4 text-sm">
                <p className="font-semibold">{row.clientName}</p>
                <p>{row.phone}</p>
                <p>{row.preferredTime}</p>
                {row.note ? <p className="text-muted">{row.note}</p> : null}
                {row.at ? <p className="text-xs text-muted">{formatWhen(row.at)}</p> : null}
                <div className="flex flex-wrap gap-2">
                  {STATUSES.filter((item) => item !== row.status).map((item) => (
                    <Button key={item} type="button" variant="secondary" disabled={busy === row.id} onClick={() => void setRequestStatus(row.id, item)}>
                      Mark {item}
                    </Button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          {rows.length === 0 && !error ? <p className="text-sm text-muted">No call requests in this list.</p> : null}
        </>
      ) : null}
    </AdminPage>
  );
}
