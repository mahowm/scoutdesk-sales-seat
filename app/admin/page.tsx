"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminDashboard } from "@/lib/admin/api";
import { adminSequenceCounts } from "@/lib/admin/sequence-staff";
import { approvalBadge } from "@/lib/sequences/model";
import { useAdmin } from "@/components/admin/context";
import { ProvisioningAlerts } from "@/components/admin/provisioning-alerts";
import { AdminPage } from "@/components/admin/ui";
import { Button, Notice } from "@/components/ui";
import { failureHref, leadStateHref, overviewMetricHref } from "@/lib/admin/overview-links";
import { isOverviewTimeout, overviewErrorMessage, overviewNullableCount, OVERVIEW_TIMEOUT_MESSAGE } from "@/lib/admin/overview-load";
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
  const [timedOut, setTimedOut] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sequenceQueue, setSequenceQueue] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setTimedOut(false);
    void adminDashboard(supabase)
      .then((next) => {
        if (!cancelled) setData(next);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (isOverviewTimeout(err)) {
          setTimedOut(true);
          setError(OVERVIEW_TIMEOUT_MESSAGE);
          return;
        }
        setError(overviewErrorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, attempt]);

  useEffect(() => {
    let cancelled = false;
    void adminSequenceCounts(supabase)
      .then((counts) => {
        if (!cancelled) setSequenceQueue(approvalBadge(counts));
      })
      .catch(() => {
        if (!cancelled) setSequenceQueue(null);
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
      {timedOut ? (
        <div className="grid gap-3">
          <Notice tone="danger">{OVERVIEW_TIMEOUT_MESSAGE}</Notice>
          <div>
            <Button className="min-h-11" onClick={() => setAttempt((value) => value + 1)}>Try again</Button>
          </div>
        </div>
      ) : error ? <Notice tone="danger">{error}</Notice> : null}
      <ProvisioningAlerts />
      {!data && !error ? <p className="text-muted">Loading the overview…</p> : null}
      {timedOut && !data ? null : <ul className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Leads today" value={num(created.today)} href={overviewMetricHref("leads_today")} />
        <Metric label="Leads this month" value={num(created.this_month)} href={overviewMetricHref("leads_month")} />
        <Metric label="Awaiting sign-off" value={num(review.awaiting_signoff)} href={overviewMetricHref("awaiting_signoff")} />
        <Metric label="Approved, not published" value={num(review.approved_awaiting_publish)} href={overviewMetricHref("approved_unpublished")} />
        <Metric label="Company checks open" value={overviewNullableCount(review.company_reviews_open)} href={overviewMetricHref("company_checks")} />
        <Metric label="Spend today" value={money(spend.today)} href={overviewMetricHref("spend_today")} />
        <Metric label="Spend this month" value={money(spend.this_month)} href={overviewMetricHref("spend_month")} />
        <Metric label="Clients" value={num(data?.clients)} href={overviewMetricHref("clients")} />
        <Metric label="Lead pipelines awaiting approval" value={sequenceQueue === null ? "—" : String(sequenceQueue)} href={overviewMetricHref("sequences")} />
      </ul>}
      {timedOut && !data ? null : <section className="grid min-w-0 gap-3 lg:grid-cols-2">
        <div className="card min-w-0 p-4">
          <h2 className="font-serif text-2xl">Leads by state</h2>
          <ul className="mt-3 grid gap-1 text-sm">
            {Object.entries(states).map(([state, count]) => (
              <CountRow key={state} label={state.replaceAll("_", " ")} value={num(count)} href={leadStateHref(state)} />
            ))}
          </ul>
        </div>
        <div className="card min-w-0 p-4">
          <h2 className="font-serif text-2xl">Failures in 24 hours</h2>
          <ul className="mt-3 grid gap-1 text-sm">
            {Object.entries(failures).map(([key, count]) => (
              <CountRow
                key={key}
                label={key.replaceAll("_", " ")}
                value={key === "cron_runs_failed" ? overviewNullableCount(count) : num(count)}
                href={failureHref(key)}
              />
            ))}
          </ul>
          <h3 className="mt-4 text-sm font-semibold">Switches</h3>
          <ul className="mt-2 grid gap-1 text-sm">
            {Object.entries(switches).map(([key, value]) => (
              <li key={key} className="min-w-0 [overflow-wrap:anywhere]">
                {key.replaceAll("_", " ")}: {typeof value === "boolean" ? (value ? "on" : "off") : String(value)}
              </li>
            ))}
          </ul>
        </div>
      </section>}
    </AdminPage>
  );
}

function Metric({ label, value, href }: { label: string; value: string; href: string | null }) {
  return (
    <li className="min-w-0">
      <OverviewTarget href={href} className="card flex min-h-28 min-w-0 flex-col p-4 transition hover:border-copper">
        <span className="flex min-w-0 items-start justify-between gap-2">
          <span className="min-w-0 text-sm text-muted [overflow-wrap:anywhere]">{label}</span>
          {href ? <Chevron /> : null}
        </span>
        <span className="mt-2 font-serif text-3xl">{value}</span>
      </OverviewTarget>
    </li>
  );
}

function CountRow({ label, value, href }: { label: string; value: string; href: string | null }) {
  return (
    <li className="min-w-0">
      <OverviewTarget
        href={href}
        className="flex min-h-11 min-w-0 items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-paper"
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
        <span className="flex items-center gap-2">
          {value}
          {href ? <Chevron /> : null}
        </span>
      </OverviewTarget>
    </li>
  );
}

function OverviewTarget({ href, className, children }: { href: string | null; className: string; children: React.ReactNode }) {
  if (!href) return <div className={className}>{children}</div>;
  return <Link href={href} className={className}>{children}</Link>;
}

function Chevron() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-copper" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M7 4l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
