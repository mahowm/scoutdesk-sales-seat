"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BRAND_NAME } from "@/lib/brand";
import { formatWhen } from "@/lib/format";
import { isActAsHistoryRefused } from "@/lib/sales/routing";
import type { ActAsAuditRow, ActAsSessionRow } from "@/lib/sales/types";
import { useDesk } from "@/components/desk-provider";
import { Notice } from "@/components/ui";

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
