"use client";

import { useEffect, useState } from "react";
import { canSignoff } from "@/lib/admin/access";
import { adminCompanyReviews, adminResolveCompanyReview } from "@/lib/admin/api";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Button, Field, Notice } from "@/components/ui";
import { formatWhen } from "@/lib/format";

export default function CompanyChecksPage() {
  const { supabase, whoami } = useAdmin();
  const [status, setStatus] = useState<"open" | "all">("open");
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void adminCompanyReviews(supabase, status)
      .then((next) => {
        if (!cancelled) setRows(next ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load company checks.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, status, tick]);

  async function resolve(reviewId: string, decision: "match" | "not_found" | "not_a_company", chNumber: string, note: string) {
    setError(null);
    setMessage(null);
    if (decision === "match" && !chNumber.trim()) {
      setError("A Companies House number is required for a match.");
      return;
    }
    try {
      await adminResolveCompanyReview(supabase, { reviewId, decision, chNumber, note });
      setMessage("Review resolved.");
      setTick((value) => value + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The review was not resolved.");
    }
  }

  return (
    <AdminPage title="Company checks" description="Companies House match reviews. Resolving one records you as the reviewer.">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {message ? <Notice tone="good">{message}</Notice> : null}
      <Field label="Status">
        <select className="select max-w-xs" value={status} onChange={(event) => setStatus(event.target.value as "open" | "all")}>
          <option value="open">Open</option>
          <option value="all">All</option>
        </select>
      </Field>
      {rows && rows.length === 0 ? <p className="text-sm text-muted">No reviews in this view.</p> : null}
      <div className="grid gap-3">
        {(rows ?? []).map((row) => (
          <ReviewCard key={String(row.review_id)} row={row} canResolve={canSignoff(whoami.can)} onResolve={resolve} />
        ))}
      </div>
    </AdminPage>
  );
}

function ReviewCard({
  row,
  canResolve,
  onResolve,
}: {
  row: Record<string, unknown>;
  canResolve: boolean;
  onResolve: (reviewId: string, decision: "match" | "not_found" | "not_a_company", chNumber: string, note: string) => Promise<void>;
}) {
  const [decision, setDecision] = useState<"match" | "not_found" | "not_a_company">("not_found");
  const [chNumber, setChNumber] = useState("");
  const [note, setNote] = useState("");
  return (
    <article className="card p-4 text-sm">
      <h2 className="font-semibold">{String(row.company_name || "Company")}</h2>
      <p className="text-muted">
        {String(row.postcode || "No postcode")} · {String(row.reason || "")} · {String(row.status || "")} · opened {formatWhen(typeof row.created_at === "string" ? row.created_at : null)}
      </p>
      <p className="mt-1">{String(row.candidate_count ?? 0)} candidates</p>
      {canResolve && row.status === "open" ? (
        <form
          className="mt-3 grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void onResolve(String(row.review_id), decision, chNumber, note);
          }}
        >
          <Field label="Decision">
            <select className="select" value={decision} onChange={(event) => setDecision(event.target.value as typeof decision)}>
              <option value="match">Match</option>
              <option value="not_found">Not found</option>
              <option value="not_a_company">Not a company</option>
            </select>
          </Field>
          {decision === "match" ? (
            <Field label="Companies House number">
              <input className="input" value={chNumber} onChange={(event) => setChNumber(event.target.value)} required />
            </Field>
          ) : null}
          <Field label="Note">
            <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
          <Button type="submit">Resolve</Button>
        </form>
      ) : null}
    </article>
  );
}
