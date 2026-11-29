"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { listActAsUsers, type ActAsUserOption } from "@/lib/admin/api";
import { writeActAsCookie } from "@/lib/act-as";
import { formatWhen } from "@/lib/format";
import { isActAsHistoryRefused } from "@/lib/sales/routing";
import { createSalesClient } from "@/lib/sales/rpc";
import type { ActAsAuditRow, ActAsSessionRow } from "@/lib/sales/types";
import { createClient } from "@/lib/supabase/client";
import { useDesk } from "@/components/desk-provider";
import { Button, Field, Notice } from "@/components/ui";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function ActAsStart() {
  const supabase = useMemo(() => createClient(), []);
  const sales = useMemo(() => (supabase ? createSalesClient(supabase, null) : null), [supabase]);
  const [target, setTarget] = useState("");
  const [search, setSearch] = useState("");
  const [matches, setMatches] = useState<ActAsUserOption[]>([]);
  const [pickerComingSoon, setPickerComingSoon] = useState(true);
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState<"full" | "read_only">("full");
  const [clientId, setClientId] = useState("");
  const [expires, setExpires] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void listActAsUsers(search).then((result) => {
      if (cancelled) return;
      setMatches(result.rows);
      setPickerComingSoon(result.comingSoon);
    });
    return () => {
      cancelled = true;
    };
  }, [search]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!sales) {
      setError("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY, then rebuild.");
      return;
    }
    if (!UUID.test(target.trim())) {
      setError("The target needs to be the user's id.");
      return;
    }
    if (reason.trim().length < 3) {
      setError("A reason is required.");
      return;
    }
    if (clientId.trim() && !UUID.test(clientId.trim())) {
      setError("Client id needs to be a UUID, or left blank.");
      return;
    }
    setBusy(true);
    try {
      const result = await sales.startActAs({
        targetUserId: target.trim(),
        reason: reason.trim(),
        mode,
        clientId: clientId.trim() || null,
        expiresAt: expires ? new Date(expires).toISOString() : null,
      });
      writeActAsCookie(result.session_id);
      window.location.href = "/leads";
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not start the session.";
      setError(
        /staff admin/i.test(message)
          ? "Act-as is for active ScoutDesk staff admins. Client admins can review history instead."
          : message,
      );
      setBusy(false);
    }
  }

  return (
    <div className="grid max-w-xl gap-4">
      <header>
        <h1 className="font-serif text-4xl">Act as user</h1>
        <p className="mt-2 text-muted">
          Staff admins can open the seat as a client user. A reason is required. The banner stays up until you end the session, and every sales call carries that session.
        </p>
      </header>
      <form onSubmit={(event) => void submit(event)} className="card grid gap-3 p-4">
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Field label="Find a user" hint="Search by name, email, client, or branch.">
          <input
            className="input"
            role="combobox"
            aria-expanded={matches.length > 0}
            aria-controls="act-as-user-list"
            aria-autocomplete="list"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </Field>
        {pickerComingSoon ? (
          <p className="text-sm text-muted">User search is not connected yet. Enter the user id below until the directory is available.</p>
        ) : (
          <ul id="act-as-user-list" role="listbox" aria-label="Matching users" className="grid gap-1">
            {matches.length === 0 ? <li className="text-sm text-muted">No matching users.</li> : null}
            {matches.map((user) => (
              <li key={user.userId}>
                <button
                  type="button"
                  role="option"
                  aria-selected={target === user.userId}
                  className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-paper"
                  onClick={() => setTarget(user.userId)}
                >
                  <span className="font-semibold">{user.name}</span>
                  <span className="block text-muted">
                    {user.email} · {user.clientName}
                    {user.branchName ? ` · ${user.branchName}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <Field label="User id" hint="Fallback until search is connected. Paste the user's id.">
          <input className="input" value={target} onChange={(event) => setTarget(event.target.value)} required />
        </Field>
        <Field label="Reason" hint="Required. This is stored on the session.">
          <textarea className="textarea" value={reason} onChange={(event) => setReason(event.target.value)} required />
        </Field>
        <Field label="Mode">
          <select className="select" value={mode} onChange={(event) => setMode(event.target.value as "full" | "read_only")}>
            <option value="full">Full</option>
            <option value="read_only">Read only</option>
          </select>
        </Field>
        <Field label="Client id" hint="Leave blank when the person belongs to one client.">
          <input className="input" value={clientId} onChange={(event) => setClientId(event.target.value)} />
        </Field>
        <Field label="Expires" hint="Optional. Leave blank for no extra expiry.">
          <input className="input" type="datetime-local" value={expires} onChange={(event) => setExpires(event.target.value)} />
        </Field>
        <Button type="submit" disabled={busy}>
          {busy ? "Starting…" : "Start acting as"}
        </Button>
      </form>
    </div>
  );
}

export function ActAsHistory() {
  const { sales } = useDesk();
  const [rows, setRows] = useState<ActAsSessionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void sales
      .listActAsSessions()
      .then((next) => {
        if (!cancelled) setRows(next ?? []);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Could not load history.";
        if (isActAsHistoryRefused(message)) {
          setHidden(true);
          return;
        }
        setError(message);
      });
    return () => {
      cancelled = true;
    };
  }, [sales]);

  if (hidden) return null;

  return (
    <div className="grid gap-4">
      <header>
        <h1 className="font-serif text-4xl">Act-as history</h1>
        <p className="mt-2 text-muted">Sessions where staff opened your client. Open a row for the audit of each call.</p>
      </header>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {rows === null && !error ? <p className="text-muted">Loading sessions…</p> : null}
      {rows && rows.length === 0 ? <p className="text-muted">No act-as sessions on your client.</p> : null}
      {rows && rows.length > 0 ? (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[52rem] text-left text-sm">
            <thead className="border-b border-line text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">Staff</th>
                <th className="px-3 py-2 font-medium">As</th>
                <th className="px-3 py-2 font-medium">Mode</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Calls</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.session_id} className="border-b border-line last:border-0">
                  <td className="px-3 py-3">
                    <Link className="font-semibold underline-offset-2 hover:underline" href={`/act-as/history/${row.session_id}`}>
                      {formatWhen(row.started_at)}
                    </Link>
                    <p className="text-xs text-muted">{row.reason}</p>
                  </td>
                  <td className="px-3 py-3">{row.staff_label || "ScoutDesk staff"}</td>
                  <td className="px-3 py-3">
                    {row.target_email || row.target_user_id}
                    {row.target_role ? <span className="block text-xs text-muted">{row.target_role}</span> : null}
                  </td>
                  <td className="px-3 py-3">{row.mode}</td>
                  <td className="px-3 py-3">{row.status}</td>
                  <td className="px-3 py-3">{row.call_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

export function ActAsAudit({ sessionId }: { sessionId: string }) {
  const { sales } = useDesk();
  const [rows, setRows] = useState<ActAsAuditRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void sales
      .getActAsAudit(sessionId)
      .then((next) => {
        if (!cancelled) setRows(next ?? []);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Could not load the audit.";
        if (isActAsHistoryRefused(message)) {
          setHidden(true);
          return;
        }
        setError(message);
      });
    return () => {
      cancelled = true;
    };
  }, [sales, sessionId]);

  if (hidden) return null;

  return (
    <div className="grid gap-4">
      <header>
        <Link href="/act-as/history" className="text-sm text-muted hover:text-ink">
          Back to history
        </Link>
        <h1 className="mt-2 font-serif text-4xl">Session audit</h1>
      </header>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {rows === null && !error ? <p className="text-muted">Loading the audit…</p> : null}
      <ol className="grid gap-2">
        {(rows ?? []).map((row, index) => (
          <li key={`${row.at}-${index}`} className="card p-3 text-sm">
            <p className="font-semibold">
              {row.function_name}
              <span className={row.applied ? "text-pine" : "text-danger"}>{row.applied ? " · applied" : " · refused"}</span>
            </p>
            <p className="text-muted">{formatWhen(row.at)}</p>
            {row.result ? <p className="mt-1">{row.result}</p> : null}
            {row.args ? (
              <pre className="mt-2 overflow-x-auto rounded-lg bg-paper p-2 text-xs">{JSON.stringify(row.args, null, 2)}</pre>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
