"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { adminListUsers, type AdminUserRow } from "@/lib/admin/api";
import { actAsPickerMessage } from "@/lib/admin/act-as-picker";
import { useAdmin } from "@/components/admin/context";
import { BRAND_NAME } from "@/lib/brand";
import { ActAsNow, beginActAs } from "@/components/admin/act-as-now";
import { SearchBox } from "@/components/admin/search-box";
import { readRecentActAs, type RecentActAs } from "@/lib/act-as";
import { formatWhen } from "@/lib/format";
import { isActAsHistoryRefused } from "@/lib/sales/routing";
import { createSalesClient } from "@/lib/sales/rpc";
import type { ActAsAuditRow, ActAsSessionRow } from "@/lib/sales/types";
import { useDesk } from "@/components/desk-provider";
import { Button, Field, Notice } from "@/components/ui";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function ActAsStart() {
  const { supabase } = useAdmin();
  const sales = useMemo(() => createSalesClient(supabase, null), [supabase]);
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState("");
  const [rows, setRows] = useState<AdminUserRow[] | null>(null);
  const [directoryHasClients, setDirectoryHasClients] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [showId, setShowId] = useState(false);
  const [target, setTarget] = useState("");
  const [idError, setIdError] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentActAs[]>([]);
  const [sessions, setSessions] = useState<ActAsSessionRow[] | null>(null);

  useEffect(() => {
    setRecent(readRecentActAs());
  }, []);

  useEffect(() => {
    let cancelled = false;
    void sales
      .listActAsSessions()
      .then((rows) => {
        if (!cancelled) setSessions(rows ?? []);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "";
        if (isActAsHistoryRefused(message)) setSessions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [sales]);

  useEffect(() => {
    const timer = setTimeout(() => setApplied(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    void adminListUsers(supabase, { search: applied || null })
      .then((next) => {
        if (cancelled) return;
        setPickerError(null);
        setRows(next ?? []);
        if (!applied) setDirectoryHasClients((next ?? []).some((row) => row.type === "client_user" && row.user_id));
      })
      .catch((err: unknown) => {
        if (!cancelled) setPickerError(err instanceof Error ? err.message : "Could not search users.");
      });
    return () => {
      cancelled = true;
    };
  }, [applied, supabase]);

  async function openById(event: React.FormEvent) {
    event.preventDefault();
    if (!UUID.test(target.trim())) {
      setIdError("That needs to be a user id.");
      return;
    }
    setIdError(null);
    try {
      await beginActAs(supabase, {
        userId: target.trim(),
        clientId: null,
        name: "this user",
        place: "",
        returnPath: "/admin/act-as",
      });
    } catch (err) {
      setIdError(err instanceof Error ? err.message : "Could not open that seat.");
    }
  }

  const serverRecent = sessions ?? [];
  const picker = actAsPickerMessage({
    search: applied,
    rows: rows ?? [],
    directoryHasClientUsers: directoryHasClients,
  });
  const clientMatches = (rows ?? []).filter((row) => row.type === "client_user" && row.user_id);

  return (
    <div className="grid max-w-2xl gap-5">
      <header>
        <h1 className="font-serif text-4xl">Act as</h1>
        <p className="mt-2 text-muted">Open a client seat in one click. Exit on the banner brings you back here.</p>
      </header>
      <div className="card grid gap-3 p-4">
        <SearchBox
          label="Find a user"
          hint="Name, email, client, or branch. Results update as you type."
          value={search}
          onChange={setSearch}
          onSearch={() => setApplied(search.trim())}
          onClear={() => {
            setSearch("");
            setApplied("");
          }}
        />
        {pickerError ? <p className="text-sm text-danger">{pickerError}</p> : null}
        {rows === null ? <p className="text-sm text-muted">Loading users…</p> : null}
        {rows !== null && picker.message ? <p className="text-sm">{picker.message}</p> : null}
        {rows !== null && picker.offerPreregister ? (
          <Link href="/admin/users#preregister" className="btn btn-primary w-fit">Pre-register</Link>
        ) : null}
        <ul id="act-as-user-list" aria-label="Matching users" className="grid max-h-80 gap-2 overflow-auto">
          {clientMatches.map((user) => (
            <li key={user.user_id} className="flex items-center justify-between gap-3 rounded-lg px-2 py-1">
              <span>
                <span className="font-semibold">{user.name || user.email}</span>
                <span className="block text-sm text-muted">
                  {user.email} · {user.client_name || "Client"}
                  {user.branch_name ? ` · ${user.branch_name}` : user.all_branches ? " · All branches" : ""}
                </span>
              </span>
              <ActAsNow
                userId={user.user_id ?? ""}
                clientId={user.client_id}
                name={user.name || user.email || "this user"}
                clientName={user.client_name}
                branchName={user.branch_name}
                allBranches={Boolean(user.all_branches)}
              />
            </li>
          ))}
        </ul>
        <button type="button" className="text-left text-sm text-copper" onClick={() => setShowId((open) => !open)}>
          Use a user id
        </button>
        {showId ? (
          <form onSubmit={(event) => void openById(event)} className="grid gap-2">
            <Field label="User id">
              <input className="input" value={target} onChange={(event) => setTarget(event.target.value)} />
            </Field>
            {idError ? <p className="text-sm text-danger">{idError}</p> : null}
            <Button type="submit">Act as</Button>
          </form>
        ) : null}
      </div>
      <section className="grid gap-2">
        <h2 className="font-serif text-2xl">Recent</h2>
        {serverRecent.length > 0 ? (
          <ul className="grid gap-2">
            {serverRecent.slice(0, 8).map((row) => (
              <li key={row.session_id} className="card flex items-center justify-between gap-3 p-3 text-sm">
                <span>
                  <span className="font-semibold">{row.target_email || "Client user"}</span>
                  <span className="block text-muted">{formatWhen(row.started_at)} · {row.status}</span>
                </span>
                <ActAsNow userId={row.target_user_id} clientId={row.client_id} name={row.target_email || "this user"} />
              </li>
            ))}
          </ul>
        ) : recent.length > 0 ? (
          <ul className="grid gap-2">
            {recent.map((row) => (
              <li key={row.userId} className="card flex items-center justify-between gap-3 p-3 text-sm">
                <span>
                  <span className="font-semibold">{row.name}</span>
                  <span className="block text-muted">{row.place} · {formatWhen(row.at)}</span>
                </span>
                <ActAsNow userId={row.userId} clientId={row.clientId} name={row.name} clientName={row.place} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">People you open will be listed here.</p>
        )}
      </section>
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
        <h1 className="font-serif text-4xl">Support access log</h1>
        <p className="mt-2 text-muted">Times our support team opened your account to help you.</p>
      </header>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {rows === null && !error ? <p className="text-muted">Loading sessions…</p> : null}
      {rows && rows.length === 0 ? <p className="text-muted">No one from support has opened your account yet.</p> : null}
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
                  <td className="px-3 py-3">{row.staff_label || `${BRAND_NAME} staff`}</td>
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
