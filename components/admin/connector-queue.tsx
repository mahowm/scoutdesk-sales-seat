"use client";

import { useEffect, useState } from "react";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Button, EmptyState, Field, Notice } from "@/components/ui";
import { formatWhen } from "@/lib/format";
import { adminConnectorQueue, adminUpdateConnector } from "@/lib/admin/sequence-staff";

const STATUSES = [
  { id: "", label: "All" },
  { id: "queued", label: "Queued" },
  { id: "in_progress", label: "In progress" },
  { id: "built", label: "Built" },
  { id: "wont_build", label: "Won't build" },
] as const;

const NEXT_STATUS = [
  { id: "queued", label: "Queued" },
  { id: "in_progress", label: "In progress" },
  { id: "built", label: "Built" },
  { id: "wont_build", label: "Won't build" },
] as const;

export type ConnectorItem = {
  id: string;
  label: string;
  kind: string;
  status: string;
  waiting: number;
  clients: string;
  sequences: string;
  requested: string | null;
  notes: string;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function parseConnectorItems(value: unknown): { items: ConnectorItem[]; counts: Record<string, number>; canUpdate: boolean } {
  const row = asRecord(value);
  const counts = asRecord(row.counts);
  const items = (Array.isArray(row.items) ? row.items : []).map((item) => {
    const entry = asRecord(item);
    const provider = asRecord(entry.provider);
    const custom = asRecord(entry.custom_source);
    const directory = asRecord(entry.directory_source);
    const sequences = Array.isArray(entry.sequences) ? entry.sequences : [];
    const clients = Array.isArray(entry.requested_by_clients) ? entry.requested_by_clients.map((client) => text(client) || text(asRecord(client).name)).filter(Boolean) : [];
    return {
      id: text(entry.id),
      label: text(entry.label) || text(directory.name) || text(provider.name) || text(custom.name) || text(entry.source_key) || "Source",
      kind: text(entry.source_kind).replaceAll("_", " "),
      status: text(entry.status),
      waiting: typeof entry.sequences_waiting === "number" ? entry.sequences_waiting : sequences.length,
      clients: clients.join(", "),
      sequences: sequences.map((sequence) => text(asRecord(sequence).ref)).filter(Boolean).join(", "),
      requested: text(entry.first_requested_at) || null,
      notes: text(entry.notes),
    };
  }).filter((item) => item.id);
  return {
    items,
    counts: Object.fromEntries(Object.entries(counts).filter((entry): entry is [string, number] => typeof entry[1] === "number")),
    canUpdate: row.can_update === true,
  };
}

export function ConnectorQueue() {
  const { supabase } = useAdmin();
  const [status, setStatus] = useState("");
  const [items, setItems] = useState<ConnectorItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [canUpdate, setCanUpdate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  function load(nextStatus = status) {
    setLoading(true);
    void adminConnectorQueue(supabase, nextStatus || null)
      .then((result) => {
        const parsed = parseConnectorItems(result);
        setItems(parsed.items);
        setCounts(parsed.counts);
        setCanUpdate(parsed.canUpdate);
        setError(null);
      })
      .catch((err: unknown) => {
        setItems([]);
        setError(err instanceof Error ? err.message : "The connector queue could not be loaded.");
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load(status);
    // load closes over supabase; status is the dependency that should refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, supabase]);

  return (
    <AdminPage title="Connector queue" description="Sources waiting for a connector. Names here are for staff.">
      <ConnectorQueueView
        status={status}
        counts={counts}
        items={items}
        canUpdate={canUpdate}
        loading={loading}
        error={error}
        onStatus={setStatus}
        onUpdate={async (id, next, note) => {
          await adminUpdateConnector(supabase, { id, status: next, note });
          load(status);
        }}
      />
    </AdminPage>
  );
}

export function ConnectorQueueView({
  status,
  counts,
  items,
  canUpdate,
  loading,
  error,
  onStatus,
  onUpdate,
}: {
  status: string;
  counts: Record<string, number>;
  items: ConnectorItem[];
  canUpdate: boolean;
  loading?: boolean;
  error: string | null;
  onStatus: (status: string) => void;
  onUpdate?: (id: string, status: string, note: string) => Promise<void>;
}) {
  return (
    <div className="grid gap-4">
      <div className="flex gap-2 overflow-x-auto" role="tablist" aria-label="Connector status">
        {STATUSES.map((item) => (
          <button
            key={item.id || "all"}
            type="button"
            role="tab"
            aria-selected={status === item.id}
            className={status === item.id ? "btn btn-primary" : "btn btn-secondary"}
            onClick={() => onStatus(item.id)}
          >
            {item.label}{item.id && typeof counts[item.id] === "number" ? ` ${counts[item.id]}` : ""}
          </button>
        ))}
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {loading ? <p className="text-sm text-muted">Loading the queue…</p> : null}
      {!loading && !error && items.length === 0 ? <EmptyState title="Nothing in this tab" body="No connectors have this status." /> : null}
      <ul className="grid gap-3">
        {items.map((item) => (
          <ConnectorRow key={item.id} item={item} canUpdate={canUpdate} onUpdate={onUpdate} />
        ))}
      </ul>
    </div>
  );
}

function ConnectorRow({
  item,
  canUpdate,
  onUpdate,
}: {
  item: ConnectorItem;
  canUpdate: boolean;
  onUpdate?: (id: string, status: string, note: string) => Promise<void>;
}) {
  const [next, setNext] = useState(item.status || "queued");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const statusLabel = STATUSES.find((entry) => entry.id === item.status)?.label || item.status.replaceAll("_", " ");

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (next === "wont_build" && note.trim().length < 3) {
      setError("A note is required when this will not be built.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onUpdate?.(item.id, next, note.trim());
      setNote("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The connector was not updated.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="card grid gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="font-serif text-2xl">{item.label}</h2>
        <span className="rounded-full bg-moss px-2 py-1 text-xs text-pine">{statusLabel}</span>
      </div>
      <p className="text-sm text-muted">
        {item.kind || "source"}
        {item.waiting ? ` · ${item.waiting} ${item.waiting === 1 ? "lead pipeline" : "lead pipelines"} waiting` : ""}
        {item.requested ? ` · Requested ${formatWhen(item.requested)}` : ""}
      </p>
      {item.clients ? <p className="text-sm">Asked for by {item.clients}</p> : null}
      {item.sequences ? <p className="text-sm">Lead pipelines {item.sequences}</p> : null}
      {item.notes ? <p className="text-sm text-muted">{item.notes}</p> : null}
      {canUpdate && onUpdate ? (
        <form onSubmit={(event) => void save(event)} className="grid gap-2">
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <div className="flex flex-wrap gap-2">
            <select className="select" aria-label={`Status for ${item.label}`} value={next} onChange={(event) => setNext(event.target.value)}>
              {NEXT_STATUS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
            </select>
            <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Update"}</Button>
          </div>
          <Field label="Note" hint={next === "wont_build" ? "Required when this will not be built." : "Optional."}>
            <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
        </form>
      ) : null}
    </li>
  );
}
