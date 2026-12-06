"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAdmin } from "@/components/admin/context";
import { ConnectorKeys } from "@/components/admin/connector-keys";
import { ConnectorQueue } from "@/components/admin/connector-queue";
import { StaffActionsPanel } from "@/components/admin/staff-actions";
import { AdminPage } from "@/components/admin/ui";
import { Button, Field, Notice } from "@/components/ui";
import { isMissingSequenceRpc } from "@/lib/sequences/model";
import { connectorKeysQuery } from "@/lib/admin/staff-actions";
import {
  connectorRegistryArgs,
  connectorStatusArgs,
  connectorStatusIssue,
  parseConnectorRegistry,
  parseSignalGaps,
  signalGapArgs,
  type ConnectorRow,
  type GapRow,
} from "@/lib/scout/v2/registry";

const TABS = ["Registry", "Keys", "Build requests", "Gaps"] as const;

export function ConnectorHome() {
  const params = useSearchParams();
  const query = connectorKeysQuery(params.get("tab"), params.get("connector"));
  const [tab, setTab] = useState<(typeof TABS)[number]>(query.tab ?? "Registry");
  useEffect(() => {
    if (query.tab) setTab(query.tab);
  }, [query.tab]);
  return (
    <AdminPage title="Connectors" description="The catalogue of connectors, their keys, the build queue, and the gaps Scout keeps asking for.">
      <div className="flex max-w-full min-w-0 flex-wrap gap-2">
        {TABS.map((item) => (
          <button key={item} type="button" className={item === tab ? "btn btn-primary min-h-11" : "btn btn-secondary min-h-11"} onClick={() => setTab(item)}>
            {item}
          </button>
        ))}
        <Link className="btn btn-ghost min-h-11" href="/admin/connections">Health</Link>
      </div>
      {tab === "Registry" ? <RegistryTab /> : null}
      {tab === "Keys" ? (
        <>
          {query.connector ? <StaffActionsPanel entityType="connector" entityId={query.connector} /> : null}
          <ConnectorKeys focusConnector={query.connector} />
        </>
      ) : null}
      {tab === "Build requests" ? <ConnectorQueue /> : null}
      {tab === "Gaps" ? <GapsTab /> : null}
    </AdminPage>
  );
}

function RegistryTab() {
  const { supabase } = useAdmin();
  const [rows, setRows] = useState<ConnectorRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [unregistered, setUnregistered] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const [owner, setOwner] = useState("");
  const [region, setRegion] = useState("");
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ConnectorRow | null>(null);

  useEffect(() => {
    let cancelled = false;
    void supabase.schema("sales").rpc("admin_connector_registry", connectorRegistryArgs()).then(({ data, error: rpcError }) => {
      if (cancelled) return;
      if (rpcError) {
        setMissing(isMissingSequenceRpc(rpcError.code, rpcError.message));
        setError(isMissingSequenceRpc(rpcError.code, rpcError.message) ? null : rpcError.message);
        setRows([]);
        return;
      }
      const parsed = parseConnectorRegistry(data);
      setMissing(false);
      setError(null);
      setRows(parsed.rows);
      setCounts(parsed.counts);
      setUnregistered(parsed.unregistered);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  const visible = rows.filter((item) => {
    if (status && item.status !== status) return false;
    if (owner.trim() && !item.owner.toLowerCase().includes(owner.trim().toLowerCase())) return false;
    if (region.trim() && !item.region.toLowerCase().includes(region.trim().toLowerCase())) return false;
    return true;
  });

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted">Every directory source is listed with its connection status. Compass approves a change to connected or retired. The list can be empty until the registry is seeded.</p>
      <div className="flex flex-wrap gap-2 text-sm">
        {Object.entries(counts).map(([name, count]) => <span key={name} className="rounded-full bg-moss px-2 py-1">{name}: {count}</span>)}
      </div>
      {unregistered.length > 0 ? <p className="text-sm">No connector yet: {unregistered.join(", ")}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Field label="Connection status">
          <select className="select" value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Connection status">
            <option value="">All</option>
            {["connected", "not_connected", "building", "broken", "retired"].map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
          </select>
        </Field>
        <Field label="Owner"><input className="input" value={owner} onChange={(event) => setOwner(event.target.value)} /></Field>
        <Field label="Region"><input className="input" value={region} onChange={(event) => setRegion(event.target.value)} /></Field>
      </div>
      {missing ? <Notice>The registry is not on this database yet.</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <ul className="grid gap-2">
        {visible.map((row) => (
          <li key={row.id}>
            <button type="button" className="card block w-full p-3 text-left" onClick={() => setSelected(row)}>
              <span className="font-semibold">{row.name}</span>
              <span className="ml-2 text-xs uppercase">{row.status}</span>
              <span className="mt-1 block text-sm text-muted">{[row.owner, row.region, row.cadence, row.cost, row.outcomes28d != null ? `${row.outcomes28d} in 28 days` : ""].filter(Boolean).join(" · ")}</span>
              {row.signals ? <span className="mt-1 block text-sm">{row.signals}</span> : null}
            </button>
          </li>
        ))}
      </ul>
      {selected ? <StatusEditor row={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}

function StatusEditor({ row, onClose }: { row: ConnectorRow; onClose: () => void }) {
  const { supabase } = useAdmin();
  const [status, setStatus] = useState(row.status);
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function save() {
    const issue = connectorStatusIssue({ status, note, confirmed });
    if (issue) {
      setMessage(issue);
      return;
    }
    const { error } = await supabase.schema("sales").rpc("admin_set_connector_status", connectorStatusArgs({ id: row.id, status, note }));
    setMessage(error ? (isMissingSequenceRpc(error.code, error.message) ? "Status changes are not on this database yet." : error.message) : "Saved. Compass still approves connected and retired.");
  }

  return (
    <div className="card grid gap-3 p-4">
      <h2 className="font-serif text-2xl">{row.name}</h2>
      <StaffActionsPanel entityType="connector" entityId={row.code} />
      <p className="text-sm text-muted">{row.notes || "No notes yet."} Last run {row.lastRun || "unknown"}.{row.health ? ` Health ${row.health}.` : ""}</p>
      <Field label="Status">
        <select className="select" value={status} onChange={(event) => { setStatus(event.target.value); setConfirmed(false); }}>
          {["connected", "not_connected", "building", "broken", "retired"].map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
        </select>
      </Field>
      <Field label="Note">
        <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      {status === "connected" || status === "retired" ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
          Compass has approved this change to {status.replaceAll("_", " ")}.
        </label>
      ) : null}
      {message ? <p className="text-sm">{message}</p> : null}
      <div className="flex gap-2">
        <Button type="button" onClick={() => void save()}>Save status</Button>
        <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}

function GapsTab() {
  const { supabase } = useAdmin();
  const [gaps, setGaps] = useState<GapRow[]>([]);
  const [missing, setMissing] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    let cancelled = false;
    void supabase.schema("sales").rpc("admin_signal_gaps", { p_status: null }).then(({ data, error }) => {
      if (cancelled) return;
      if (error) {
        setMissing(isMissingSequenceRpc(error.code, error.message));
        setGaps([]);
        return;
      }
      setMissing(false);
      setGaps(parseSignalGaps(data));
    });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  async function update(gap: GapRow, status: string) {
    const notes = note.trim();
    if (notes.length < 3) return;
    const { error } = await supabase.schema("sales").rpc("admin_update_signal_gap", signalGapArgs({ id: gap.id, status, notes }));
    if (!error) setGaps((current) => current.map((item) => item.id === gap.id ? { ...item, status } : item));
  }

  return (
    <div className="grid gap-3">
      {missing ? <Notice>The gap list is not on this database yet.</Notice> : null}
      {!missing && gaps.length === 0 ? <p className="text-sm text-muted">No gaps yet. Scout has not asked for a source that is missing.</p> : null}
      <Field label="Reason"><input className="input" value={note} onChange={(event) => setNote(event.target.value)} /></Field>
      <ul className="grid gap-2">
        {gaps.map((gap) => (
          <li key={gap.id} className="card p-3">
            <p className="font-semibold">{gap.need}</p>
            <p className="text-sm text-muted">Seen {gap.timesSeen}{gap.queueId ? ` · queue ${gap.queueId}` : ""} · {gap.status}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={() => void update(gap, "covered")}>Mark covered</Button>
              <Button type="button" variant="secondary" onClick={() => void update(gap, "wont_build")}>Won't build</Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
