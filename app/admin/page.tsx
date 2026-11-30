"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminDashboard } from "@/lib/admin/api";
import { APPROVALS_LATER, listSignupRequests } from "@/lib/signup/api";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Notice } from "@/components/ui";
import { formatGbp } from "@/lib/format";

function num(value: unknown): string {
  return typeof value === "number" ? String(value) : "—";
}

function money(value: unknown): string {
  return typeof value === "number" ? formatGbp(value) : "—";
}

export default function AdminDashboardPage() {
  const { supabase } = useAdmin();
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signups, setSignups] = useState<{ available: boolean; count: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adminDashboard(supabase)
      .then((next) => {
        if (!cancelled) setData(next);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load the overview.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  useEffect(() => {
    let cancelled = false;
    void listSignupRequests(supabase)
      .then((result) => {
        if (!cancelled) setSignups({ available: result.available, count: result.rows.length });
      })
      .catch(() => {
        if (!cancelled) setSignups({ available: true, count: 0 });
      });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  const created = (data?.leads_created ?? {}) as Record<string, unknown>;
  const review = (data?.review ?? {}) as Record<string, unknown>;
  const spend = (data?.spend_gbp ?? {}) as Record<string, unknown>;
  const failures = (data?.failures_24h ?? {}) as Record<string, unknown>;
  const states = (data?.leads_by_state ?? {}) as Record<string, unknown>;
  const switches = (data?.switches ?? {}) as Record<string, unknown>;

  return (
    <AdminPage title="Overview" description="Pipeline, sign-off, spend and the last day of failures. Counted from London midnight.">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {!data && !error ? <p className="text-muted">Loading the overview…</p> : null}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Leads today" value={num(created.today)} />
        <Metric label="Leads this month" value={num(created.this_month)} />
        <Metric label="Awaiting sign-off" value={num(review.awaiting_signoff)} />
        <Metric label="Approved, not published" value={num(review.approved_awaiting_publish)} />
        <Metric label="Company checks open" value={num(review.company_reviews_open)} />
        <Metric label="Spend today" value={money(spend.today)} />
        <Metric label="Spend this month" value={money(spend.this_month)} />
        <Metric label="Clients" value={num(data?.clients)} />
        <li className="card p-4">
          <p className="text-sm text-muted">Pending requests</p>
          {signups && !signups.available ? (
            <p className="mt-2 text-sm text-muted">{APPROVALS_LATER}</p>
          ) : (
            <p className="mt-2 font-serif text-3xl">{signups ? String(signups.count) : "—"}</p>
          )}
          <Link href="/admin/users" className="mt-2 inline-block text-sm text-copper">Open users</Link>
        </li>
      </ul>
      <section className="grid gap-3 lg:grid-cols-2">
        <div className="card p-4">
          <h2 className="font-serif text-2xl">Leads by state</h2>
          <ul className="mt-3 grid gap-1 text-sm">
            {Object.entries(states).map(([state, count]) => (
              <li key={state} className="flex justify-between gap-3">
                <span>{state.replaceAll("_", " ")}</span>
                <span>{num(count)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="card p-4">
          <h2 className="font-serif text-2xl">Failures in 24 hours</h2>
          <ul className="mt-3 grid gap-1 text-sm">
            {Object.entries(failures).map(([key, count]) => (
              <li key={key} className="flex justify-between gap-3">
                <span>{key.replaceAll("_", " ")}</span>
                <span>{num(count)}</span>
              </li>
            ))}
          </ul>
          <h3 className="mt-4 text-sm font-semibold">Switches</h3>
          <ul className="mt-2 grid gap-1 text-sm">
            {Object.entries(switches).map(([key, value]) => (
              <li key={key}>
                {key.replaceAll("_", " ")}: {typeof value === "boolean" ? (value ? "on" : "off") : String(value)}
              </li>
            ))}
          </ul>
        </div>
      </section>
    </AdminPage>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <li className="card p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-2 font-serif text-3xl">{value}</p>
    </li>
  );
}
