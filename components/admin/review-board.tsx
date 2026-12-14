"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { canPublish, canSignoff } from "@/lib/admin/access";
import { isHeldLead } from "@/lib/admin/held-research";
import {
  emptyReviewFilters,
  reviewClientOptions,
  reviewPipelineOptions,
  reviewFiltersActive,
  reviewFiltersFromSearch,
  reviewRowVisible,
  reviewSearchFromFilters,
  reviewVerdictOptions,
  sortReviewRows,
  type ReviewFilters,
} from "@/lib/admin/review-filter";
import { adminPublishLead, adminReviewQueue, adminSignoffLead } from "@/lib/admin/api";
import { cardContract, glanceFromRow } from "@/lib/admin/bdm-lead";
import { signoffNoteError, signoffResultLabel, type ReworkStage, type SignoffDecision } from "@/lib/admin/signoff";
import { useAdmin } from "@/components/admin/context";
import { FitGlance } from "@/components/contact-held";
import { CareerMark } from "@/components/linkedin-background";
import { contactState, type ContactState } from "@/lib/sales/fit";
import { hasCareerHistory } from "@/lib/sales/list-glance";
import { useLeadFit } from "@/lib/sales/use-fit";
import { BdmPreview } from "@/components/admin/bdm-preview";
import { HeldLeadPanel } from "@/components/admin/held-research";
import { HeldDrawerActions } from "@/components/admin/held-decisions";
import { LeadActions } from "@/components/admin/lead-actions";
import { ReworkStageChoice } from "@/components/admin/rework-stage";
import { PageScrollLock } from "@/components/admin/scroll-lock";
import { useActionConfirm } from "@/components/admin/confirm";
import { Button, Field, Notice } from "@/components/ui";
import { asText } from "@/lib/sales/present";

type Result = { id: string; company: string; ok: boolean; message: string };

const REVIEW_FILTERS = [
  { id: "", label: "All" },
  { id: "awaiting_signoff", label: "Awaiting sign-off" },
  { id: "approved_unpublished", label: "Approved, not published" },
  { id: "on_hold", label: "On hold" },
];

export function ReviewBoard() {
  const router = useRouter();
  const pathname = usePathname();
  const { supabase, whoami } = useAdmin();
  const signoff = canSignoff(whoami.can);
  const publish = canPublish(whoami.can);
  const { ask, dialog } = useActionConfirm();
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [actionsId, setActionsId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [prompt, setPrompt] = useState<{ decision: "reject" | "revise"; ids: string[] } | null>(null);
  const [reworkStage, setReworkStage] = useState<ReworkStage>("draft_card");
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [toast, setToast] = useState<{ tone: "good" | "danger"; text: string } | null>(null);
  const [heldRpcMissing, setHeldRpcMissing] = useState(false);
  const [filters, setFilters] = useState<ReviewFilters>(emptyReviewFilters);
  const [filtersReady, setFiltersReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void adminReviewQueue(supabase)
      .then((next) => {
        if (!cancelled) setRows(next ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load the queue.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, tick]);

  useEffect(() => {
    const read = () => setFilters(reviewFiltersFromSearch(new URLSearchParams(window.location.search)));
    read();
    setFiltersReady(true);
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  function applyFilters(next: ReviewFilters) {
    setFilters(next);
    setSelected([]);
    const query = reviewSearchFromFilters(next);
    router.replace(query ? `${pathname}?${query}` : pathname);
  }

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!openId || !rows) return;
    if (!rows.some((row) => String(row.lead_id ?? "") === openId)) setOpenId(null);
  }, [openId, rows]);

  const visible = useMemo(
    () => sortReviewRows((rows ?? []).filter((row) => reviewRowVisible(row, filters)), filters.sort),
    [rows, filters],
  );
  const ids = useMemo(() => visible.map((row) => String(row.lead_id ?? "")).filter(Boolean), [visible]);
  const fit = useLeadFit(supabase, ids, null);
  const openIndex = openId ? ids.indexOf(openId) : -1;
  const allSelected = ids.length > 0 && ids.every((id) => selected.includes(id));

  function companyOf(id: string): string {
    const row = rows?.find((item) => String(item.lead_id) === id);
    return asText(row?.company_name) ?? "Lead";
  }

  function toggle(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function runSignoff(decision: SignoffDecision, leadIds: string[], note: string) {
    const problem = signoffNoteError(decision, note);
    if (problem) {
      setReasonError(problem);
      return;
    }
    setPrompt(null);
    setReason("");
    setReasonError(null);
    setToast(null);
    setBusy(true);
    setResults([]);
    const next: Result[] = [];
    for (const id of leadIds) {
      try {
        await adminSignoffLead(supabase, {
          leadId: id,
          decision,
          note: note.trim() || undefined,
          reworkStage: decision === "revise" ? reworkStage : undefined,
        });
        next.push({ id, company: companyOf(id), ok: true, message: signoffResultLabel(decision) });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Not saved.";
        next.push({ id, company: companyOf(id), ok: false, message });
        setToast({ tone: "danger", text: message });
      }
    }
    setResults(next);
    setBusy(false);
    setSelected([]);
    if (openId && leadIds.includes(openId)) setOpenId(null);
    setTick((value) => value + 1);
  }

  function askSignoff(decision: SignoffDecision, leadIds: string[]) {
    if (!leadIds.length) return;
    if (decision === "approve") {
      void runSignoff("approve", leadIds, "");
      return;
    }
    setReason("");
    setReasonError(null);
    setReworkStage("draft_card");
    setPrompt({ decision, ids: leadIds });
  }

  function clientNameFor(leadIds: string[]): string | null {
    const names = [...new Set(leadIds.flatMap((id) => {
      const row = rows?.find((item) => String(item.lead_id) === id);
      const name = asText(row?.client_name);
      return name ? [name] : [];
    }))];
    return names.length === 1 ? names[0] : null;
  }

  function askPublish(leadIds: string[]) {
    if (!leadIds.length) return;
    ask("publish", () => {
      void (async () => {
        setBusy(true);
        setResults([]);
        const next: Result[] = [];
        for (const id of leadIds) {
          try {
            await adminPublishLead(supabase, id);
            next.push({ id, company: companyOf(id), ok: true, message: "Published." });
          } catch (err) {
            next.push({ id, company: companyOf(id), ok: false, message: err instanceof Error ? err.message : "Not published." });
          }
        }
        setResults(next);
        setBusy(false);
        setSelected([]);
        setTick((value) => value + 1);
      })();
    }, clientNameFor(leadIds));
  }

  const openRow = rows?.find((row) => String(row.lead_id) === openId) ?? null;

  return (
    <div className="grid gap-4">
      {dialog}
      {toast ? (
        <div className="fixed inset-x-4 top-4 z-[60] mx-auto max-w-md">
          <Notice tone={toast.tone === "good" ? "good" : "danger"}>{toast.text}</Notice>
        </div>
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {results.length > 0 ? (
        <ul className="card grid gap-1 p-3 text-sm">
          {results.map((result) => (
            <li key={`${result.id}-${result.message}`}>
              <span className={result.ok ? "text-pine" : "text-danger"}>{result.ok ? "Done" : "Failed"}</span>
              {" · "}
              {result.company}: {result.message}
            </li>
          ))}
        </ul>
      ) : null}
      <ReviewFiltersBar
        rows={rows ?? []}
        filters={filters}
        shown={visible.length}
        onChange={applyFilters}
        clearHref={pathname}
      />
      {filtersReady && rows && visible.length === 0 ? <p className="text-sm text-muted">Nothing is waiting.</p> : null}
      {filtersReady && visible.length > 0 ? (
        <div className="sticky top-0 z-10 -mx-4 border-b border-line bg-paper px-4 py-2 touch-pan-y md:-mx-8 md:px-8" aria-label="Bulk actions">
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="flex h-9 items-center gap-2 pr-1 text-sm font-semibold">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={allSelected}
                onChange={() => setSelected(allSelected ? [] : ids)}
              />
              Select all
            </label>
            {signoff ? (
              <>
                {isHeldLead({ queue: filters.state }) ? null : (
                  <Button className="min-h-9 px-2.5 py-1 text-xs" disabled={busy || selected.length === 0} onClick={() => askSignoff("approve", selected)}>Approve ({selected.length})</Button>
                )}
                <Button className="min-h-9 px-2.5 py-1 text-xs" variant="secondary" disabled={busy || selected.length === 0} onClick={() => askSignoff("revise", selected)}>Send back ({selected.length})</Button>
                <Button className="min-h-9 px-2.5 py-1 text-xs" variant="danger" disabled={busy || selected.length === 0} onClick={() => askSignoff("reject", selected)}>Reject ({selected.length})</Button>
              </>
            ) : null}
            {publish && !isHeldLead({ queue: filters.state }) ? (
              <Button className="min-h-9 px-2.5 py-1 text-xs" variant="secondary" disabled={busy || selected.length === 0} onClick={() => askPublish(selected)}>Publish ({selected.length})</Button>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="grid gap-3">
        {(filtersReady ? visible : []).map((row) => {
          const leadId = String(row.lead_id ?? "");
          const held = isHeldLead({ queue: asText(row.queue), state: asText(row.state) });
          const counts = glanceFromRow(row).counts;
          const contract = cardContract(row, null);
          return (
            <article
              key={leadId}
              className="card p-4"
              onClick={(event) => {
                const target = event.target as HTMLElement;
                if (target.closest("button, a, input, textarea, select, label")) return;
                setOpenId(leadId);
              }}
            >
              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1 h-5 w-5 shrink-0"
                  checked={selected.includes(leadId)}
                  aria-label={`Select ${asText(row.company_name) ?? "lead"}`}
                  onChange={() => toggle(leadId)}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h2 className="flex items-center gap-2 font-semibold">
                    {asText(row.company_name) ?? "Unnamed company"}
                    <CareerMark show={contactState(fit, leadId) === "open" && hasCareerHistory(row)} />
                  </h2>
                    <Button variant="secondary" onClick={() => setOpenId(leadId)}>Open</Button>
                  </div>
                  <p className="text-sm text-muted">
                    {asText(row.client_name) ?? "Client"} · {queueLabel(asText(row.queue))}
                  </p>
                  {asText(row.sequence_name) ? (
                    <p className="text-sm">
                      {asText(row.sequence_name)}
                      {asText(row.sequence_ref) ? <span className="text-muted"> · {asText(row.sequence_ref)}</span> : null}
                    </p>
                  ) : null}
                  {held && asText(row.hold_reason) ? <p className="mt-3 text-sm">{asText(row.hold_reason)}</p> : null}
                  <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                    <Fact label="Buyer" value={contract.buyer} />
                    <Fact label="Contract" value={contract.contract} />
                    <Fact label="Value" value={contract.value} />
                    <Fact label="Start date" value={contract.startDate} />
                    <Fact label="Duration" value={contract.duration} />
                    <Fact label="Location" value={contract.location} />
                    <Fact label="Matched" value={matched(row)} />
                  </dl>
                  <div className="mt-3">
                    <FitGlance state={contactState(fit, leadId)} counts={counts} />
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {signoff ? (
                      <>
                        {held ? null : (
                          <Button disabled={busy} onClick={() => askSignoff("approve", [leadId])}>Approve</Button>
                        )}
                        <Button variant="secondary" disabled={busy} onClick={() => askSignoff("revise", [leadId])}>Send back</Button>
                        <Button variant="danger" disabled={busy} onClick={() => askSignoff("reject", [leadId])}>Reject</Button>
                      </>
                    ) : null}
                  </div>
                  {publish && !held ? (
                    <Button className="mt-2" variant="secondary" disabled={busy} onClick={() => askPublish([leadId])}>Publish</Button>
                  ) : null}
                  <button type="button" className="btn btn-ghost mt-2 px-0" onClick={() => setActionsId(actionsId === leadId ? null : leadId)}>
                    {actionsId === leadId ? "Hide actions" : "Actions"}
                  </button>
                  {actionsId === leadId ? (
                    <div className="mt-2">
                      <LeadActions
                        leadId={leadId}
                        includeSignoff={false}
                        includePublish={false}
                        onDone={() => setTick((value) => value + 1)}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}
      </div>
      {openId && openRow ? (
        <BdmSheet
          leadId={openId}
          clientId={asText(openRow.client_id)}
          title={asText(openRow.company_name) ?? "Lead"}
          index={openIndex}
          total={ids.length}
          busy={busy}
          signoff={signoff}
          publish={publish}
          onClose={() => setOpenId(null)}
          onPrevious={() => openIndex > 0 && setOpenId(ids[openIndex - 1])}
          onNext={() => openIndex >= 0 && openIndex < ids.length - 1 && setOpenId(ids[openIndex + 1])}
          onApprove={() => askSignoff("approve", [openId])}
          onRevise={() => askSignoff("revise", [openId])}
          onReject={() => askSignoff("reject", [openId])}
          onPublish={() => askPublish([openId])}
          headline={asText(openRow.headline)}
          prefetchIds={[ids[openIndex - 1] ?? "", ids[openIndex + 1] ?? ""].filter(Boolean)}
          contacts={contactState(fit, openId)}
          held={isHeldLead({ queue: asText(openRow.queue), state: asText(openRow.state) })}
          heldRpcMissing={heldRpcMissing}
          onHeldRpcMissing={() => setHeldRpcMissing(true)}
          onDecided={() => {
            setOpenId(null);
            setTick((value) => value + 1);
          }}
          onToast={(tone, text) => setToast({ tone, text })}
        />
      ) : null}
      {prompt ? (
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto overscroll-none bg-ink/40 p-4 touch-pan-y" role="presentation">
          <PageScrollLock />
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="signoff-reason-title"
            className="card w-full max-w-md p-5"
            onSubmit={(event) => {
              event.preventDefault();
              void runSignoff(prompt.decision, prompt.ids, reason);
            }}
          >
            <h2 id="signoff-reason-title" className="font-serif text-2xl">{prompt.decision === "reject" ? "Reject" : "Send back"}</h2>
            <p className="mt-2 text-sm text-muted">
              This reason is saved on {prompt.ids.length === 1 ? "this lead" : `all ${prompt.ids.length} leads`}.
            </p>
            {prompt.decision === "revise" ? (
              <div className="mt-3">
                <ReworkStageChoice value={reworkStage} onChange={setReworkStage} />
              </div>
            ) : null}
            <div className="mt-3">
              <Field label="Reason" hint="At least 5 characters." error={reasonError}>
                <textarea className="textarea" value={reason} onChange={(event) => setReason(event.target.value)} />
              </Field>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="submit" disabled={busy}>{prompt.decision === "reject" ? "Reject" : "Send back"}</Button>
              <Button type="button" variant="secondary" onClick={() => setPrompt(null)}>Cancel</Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function BdmSheet({
  leadId,
  clientId,
  title,
  index,
  total,
  busy,
  signoff,
  publish,
  onClose,
  onPrevious,
  onNext,
  onApprove,
  onRevise,
  onReject,
  onPublish,
  headline,
  prefetchIds,
  contacts,
  held,
  heldRpcMissing,
  onHeldRpcMissing,
  onDecided,
  onToast,
}: {
  leadId: string;
  clientId: string | null;
  title: string;
  index: number;
  total: number;
  busy: boolean;
  signoff: boolean;
  publish: boolean;
  onClose: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onApprove: () => void;
  onRevise: () => void;
  onReject: () => void;
  onPublish: () => void;
  headline: string | null;
  prefetchIds: string[];
  contacts: ContactState;
  held: boolean;
  heldRpcMissing: boolean;
  onHeldRpcMissing: () => void;
  onDecided: () => void;
  onToast: (tone: "good" | "danger", text: string) => void;
}) {
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-paper">
      <PageScrollLock />
      <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
        <p className="min-w-0 truncate font-semibold">{title}</p>
        <p className="text-sm text-muted">{index >= 0 ? `${index + 1} / ${total}` : ""}</p>
      </header>
      <div className="flex gap-2 border-b border-line px-4 py-2">
        <Button variant="secondary" disabled={index <= 0} onClick={onPrevious}>Previous</Button>
        <Button variant="secondary" disabled={index < 0 || index >= total - 1} onClick={onNext}>Next</Button>
      </div>
      <div className={`min-h-0 flex-1 overflow-y-auto px-4 py-4 ${held ? "pb-8" : "pb-40"}`}>
        {held ? (
          <HeldLeadPanel
            leadId={leadId}
            afterSummary={(research) => (
              <HeldDrawerActions
                leadId={leadId}
                company={title}
                decision={research.decision}
                signoff={signoff}
                busy={busy}
                rpcMissing={heldRpcMissing}
                onRpcMissing={onHeldRpcMissing}
                onSendBack={onRevise}
                onReject={onReject}
                onDecided={onDecided}
                onToast={onToast}
              />
            )}
          />
        ) : null}
        <BdmPreview
          key={leadId}
          leadId={leadId}
          clientId={clientId}
          seed={{ company: title, headline }}
          prefetchIds={prefetchIds}
          contacts={contacts}
        />
      </div>
      {held ? null : (
      <footer className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-card px-4 py-3">
        <div className="mx-auto grid max-w-3xl grid-cols-2 gap-2">
          {signoff ? (
            <>
              <Button disabled={busy} onClick={onApprove}>Approve</Button>
              <Button variant="secondary" disabled={busy} onClick={onRevise}>Send back</Button>
              <Button variant="danger" disabled={busy} onClick={onReject}>Reject</Button>
            </>
          ) : null}
          {publish ? <Button variant="secondary" disabled={busy} onClick={onPublish}>Publish</Button> : null}
        </div>
      </footer>
      )}
    </div>
  );
}

function ReviewFiltersBar({
  rows,
  filters,
  shown,
  onChange,
  clearHref,
}: {
  rows: Record<string, unknown>[];
  filters: ReviewFilters;
  shown: number;
  onChange: (next: ReviewFilters) => void;
  clearHref: string;
}) {
  const clients = reviewClientOptions(rows);
  const forClient = rows.filter((row) => !filters.client || String(row.client_id ?? "") === filters.client);
  const pipelines = reviewPipelineOptions(forClient);
  const verdicts = reviewVerdictOptions(forClient);
  const statusCounts = REVIEW_FILTERS.map((item) => ({
    ...item,
    count: rows.filter((row) => reviewRowVisible(row, { ...emptyReviewFilters(), state: item.id })).length,
  }));
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Field label="Client">
          <select className="select" aria-label="Client" value={filters.client} onChange={(event) => onChange({ ...filters, client: event.target.value })}>
            <option value="">All clients ({rows.length})</option>
            {clients.map((client) => <option key={client.id} value={client.id}>{client.name} ({client.count})</option>)}
          </select>
        </Field>
        <Field label="Lead pipeline">
          <select className="select" aria-label="Lead pipeline" value={filters.pipeline} onChange={(event) => onChange({ ...filters, pipeline: event.target.value })}>
            <option value="">All lead pipelines ({forClient.length})</option>
            {pipelines.map((pipeline) => (
              <option key={pipeline.id} value={pipeline.id}>
                {pipeline.name}{pipeline.ref ? ` · ${pipeline.ref}` : ""} ({pipeline.count})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select className="select" aria-label="Status" value={filters.state} onChange={(event) => onChange({ ...filters, state: event.target.value })}>
            {statusCounts.map((item) => <option key={item.id || "all"} value={item.id}>{item.label} ({item.count})</option>)}
          </select>
        </Field>
        {verdicts.length > 0 ? (
          <Field label="Match">
            <select className="select" aria-label="Match" value={filters.verdict} onChange={(event) => onChange({ ...filters, verdict: event.target.value })}>
              <option value="">Any match</option>
              {verdicts.map((item) => <option key={item.verdict} value={item.verdict}>{item.verdict} ({item.count})</option>)}
            </select>
          </Field>
        ) : null}
        <Field label="Company">
          <input className="input" aria-label="Company" value={filters.search} placeholder="Search by company name" onChange={(event) => onChange({ ...filters, search: event.target.value })} />
        </Field>
        <Field label="Older than" hint="Days since the lead entered this status. Leave blank for any age.">
          <input
            className="input"
            type="number"
            min={1}
            aria-label="Older than"
            value={filters.olderThan ?? ""}
            onChange={(event) => onChange({ ...filters, olderThan: event.target.value ? Number(event.target.value) : null })}
          />
        </Field>
        <Field label="Age">
          <select className="select" aria-label="Age" value={filters.sort} onChange={(event) => onChange({ ...filters, sort: event.target.value === "newest" ? "newest" : "oldest" })}>
            <option value="oldest">Oldest first</option>
            <option value="newest">Newest first</option>
          </select>
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
        <p>Showing {shown} of {rows.length}.</p>
        {reviewFiltersActive(filters) ? <Link className="text-copper underline" href={clearHref}>Clear filters</Link> : null}
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function queueLabel(queue: string | null): string {
  if (queue === "awaiting_signoff") return "Awaiting sign-off";
  if (queue === "approved_awaiting_publish") return "Approved, not published";
  if (queue === "on_hold") return "On hold";
  return queue?.replaceAll("_", " ") || "In review";
}

function matched(row: Record<string, unknown>): string | null {
  const reason = asText(row.qa_verdict) ?? asText(row.match_reason);
  const score = row.qa_confidence ?? row.match_score ?? row.score;
  const scoreText = typeof score === "number" ? (score >= 0 && score <= 1 ? `${Math.round(score * 100)}%` : String(score)) : asText(score);
  return [reason, scoreText].filter(Boolean).join(" · ") || null;
}
