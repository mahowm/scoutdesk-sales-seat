"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { FitGlance } from "@/components/contact-held";
import { CareerMark } from "@/components/linkedin-background";
import { LeadBoard } from "@/components/lead-board";
import { hasCareerHistory, listLeadGlance } from "@/lib/sales/list-glance";
import { contactState } from "@/lib/sales/fit";
import { useLeadFit } from "@/lib/sales/use-fit";
import { formatDay, stageLabel } from "@/lib/format";
import { pickerReasons, type FeedbackReasonLoad } from "@/lib/sales/feedback-reasons";
import { useFeedbackReasons } from "@/lib/sales/use-feedback-reasons";
import { REASON_OPTIONS } from "@/lib/sales/outcomes";
import {
  ALL_STAGES,
  allocationHint,
  allocationLabel,
  allocationTone,
  OPEN_STAGES,
} from "@/lib/sales/present";
import { allowedFromRefusal, localAllowedStages, stageMovePlan } from "@/lib/sales/stage-move";
import type { LeadSummary } from "@/lib/sales/types";
import { seatStore } from "@/lib/seat/store";
import { useDesk } from "@/components/desk-provider";
import { Button, cx, EmptyState, Field, Notice } from "@/components/ui";

const FILTER_KEY = "sd_stage_filter";
const VIEW_KEY = "sd_lead_view";

function toneClass(tone: ReturnType<typeof allocationTone>) {
  if (tone === "urgent" || tone === "closed") return "bg-danger-bg text-danger";
  if (tone === "watch") return "bg-warn-bg text-warn";
  return "bg-moss text-pine";
}

function AllocationBadge({ lead }: { lead: LeadSummary }) {
  const tone = allocationTone(lead.allocation_days_left, Boolean(lead.allocation_released_at));
  const hint = allocationHint(tone);
  return (
    <span className={cx("inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-xs font-semibold", toneClass(tone))}>
      {allocationLabel(lead.allocation_days_left, Boolean(lead.allocation_released_at))}
      {hint ? <span className="font-medium opacity-80">{hint}</span> : null}
    </span>
  );
}

type PendingMove = {
  lead: LeadSummary;
  to: string;
  details: "reason" | "when" | "deal";
};

export function LeadList() {
  const { sales, readOnly, profile, supabase, actAsSession } = useDesk();
  const reasonLoad = useFeedbackReasons(supabase);
  const [leads, setLeads] = useState<LeadSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [dragFrom, setDragFrom] = useState<string | null>(null);
  const [dragAllowed, setDragAllowed] = useState<string[] | null>(null);
  const [stages, setStages] = useState<string[]>([...OPEN_STAGES]);
  const [view, setView] = useState<"board" | "table">("board");

  useEffect(() => {
    const savedStages = sessionStorage.getItem(FILTER_KEY);
    const savedView = sessionStorage.getItem(VIEW_KEY);
    if (savedStages) {
      try {
        const parsed = JSON.parse(savedStages) as string[];
        if (Array.isArray(parsed) && parsed.length) setStages(parsed);
      } catch {
        /* keep the open-stage default */
      }
    }
    if (savedView === "table" || savedView === "board") setView(savedView);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void sales
      .listLeads()
      .then((rows) => {
        if (!cancelled) setLeads(rows ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load leads.");
      });
    return () => {
      cancelled = true;
    };
  }, [sales]);

  function toggleStage(stage: string) {
    setStages((current) => {
      const next = current.includes(stage) ? current.filter((item) => item !== stage) : [...current, stage];
      const safe = next.length ? next : [...OPEN_STAGES];
      sessionStorage.setItem(FILTER_KEY, JSON.stringify(safe));
      return safe;
    });
  }

  function showOpen() {
    const next = [...OPEN_STAGES];
    sessionStorage.setItem(FILTER_KEY, JSON.stringify(next));
    setStages(next);
  }

  function changeView(next: "board" | "table") {
    setView(next);
    sessionStorage.setItem(VIEW_KEY, next);
  }

  const fit = useLeadFit(supabase, (leads ?? []).map((lead) => lead.lead_id), actAsSession);

  const visible = useMemo(
    () => (leads ?? []).filter((lead) => stages.includes(lead.lead_state)),
    [leads, stages],
  );

  function beginDrag(lead: LeadSummary | null) {
    if (!lead) {
      setDragFrom(null);
      setDragAllowed(null);
      return;
    }
    setDragFrom(lead.lead_state);
    setDragAllowed(localAllowedStages(lead.lead_state));
    void sales
      .moveLeadStage({ publishedLeadId: lead.published_lead_id, toState: lead.lead_state })
      .then((result) => {
        const allowed = allowedFromRefusal(result.allowed_to_states);
        if (allowed) setDragAllowed(allowed);
      })
      .catch(() => undefined);
  }

  async function commitMove(lead: LeadSummary, to: string, extra?: { reasonCode?: string; occurredAt?: string; dealValueGbp?: number }) {
    const snapshot = leads;
    setMoveError(null);
    setLeads((current) => current?.map((item) => (item.published_lead_id === lead.published_lead_id ? { ...item, lead_state: to } : item)) ?? current);
    try {
      const result = await sales.moveLeadStage({
        publishedLeadId: lead.published_lead_id,
        toState: to,
        reasonCode: extra?.reasonCode,
        occurredAt: extra?.occurredAt,
        dealValueGbp: extra?.dealValueGbp,
      });
      if (!result.applied) throw new Error(result.message || result.error || "The stage was not changed.");
      const landed = result.to_state || result.lead_state;
      if (landed && landed !== to) throw new Error(result.message || `The lead stayed ${stageLabel(landed)}.`);
      if (profile) {
        try {
          seatStore.addOutcome({
            userId: profile.user_id,
            publishedLeadId: lead.published_lead_id,
            event: result.event || "stage_moved",
            at: new Date().toISOString(),
            note: null,
            personName: null,
            leadState: landed ?? to,
            fromState: result.from_state ?? lead.lead_state,
          });
        } catch {
          // The stage move is already stored.
        }
      }
    } catch (err) {
      setLeads(snapshot);
      setMoveError(err instanceof Error ? err.message : "The stage was not changed.");
    }
  }

  function dropLead(lead: LeadSummary, to: string) {
    if (readOnly) return;
    const plan = stageMovePlan(lead.lead_state, to, dragAllowed ?? localAllowedStages(lead.lead_state));
    if (plan.action === "ignore") return;
    if (plan.action === "refuse") {
      setMoveError(plan.message);
      return;
    }
    if (plan.details) {
      setPending({ lead, to, details: plan.details });
      return;
    }
    void commitMove(lead, to);
  }

  return (
    <div className="grid gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-4xl">Leads</h1>
          <p className="mt-1 text-muted">Companies we have found for you.</p>
        </div>
        <div className="flex rounded-full border border-line bg-card p-1">
          {(["board", "table"] as const).map((item) => (
            <button
              key={item}
              className={cx("rounded-full px-3 py-1.5 text-sm font-semibold capitalize", view === item && "bg-ink text-paper")}
              onClick={() => changeView(item)}
            >
              {item}
            </button>
          ))}
        </div>
      </header>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-secondary" onClick={showOpen}>
          Open
        </button>
        {ALL_STAGES.map((stage) => (
          <button
            key={stage}
            className={cx("btn", leads && leads.length > 0 && stages.includes(stage) ? "btn-primary" : "btn-secondary")}
            onClick={() => toggleStage(stage)}
            aria-pressed={Boolean(leads && leads.length > 0 && stages.includes(stage))}
          >
            {stageLabel(stage)}
          </button>
        ))}
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {moveError ? <Notice tone="danger">{moveError}</Notice> : null}
      {readOnly ? <Notice>This act-as session is read only, so leads stay in their columns.</Notice> : null}
      {leads === null && !error ? <p className="text-muted">Loading leads…</p> : null}
      {leads && visible.length === 0 ? (
        <EmptyState
          title={leads.length === 0 ? "No leads yet" : "Nothing in this view"}
          body={leads.length === 0
            ? "We'll email you when your first 10 leads are ready."
            : "Try another stage."}
          action={leads.length === 0 ? (
            <Link href="/lead-pipelines?scout=1" className="btn btn-primary">Tell Scout what you sell</Link>
          ) : undefined}
        />
      ) : null}
      {view === "board" && visible.length > 0 ? (
        <LeadBoard
          stages={stages}
          leads={visible}
          fit={fit}
          readOnly={readOnly}
          allowed={dragFrom ? dragAllowed : null}
          onDragLead={beginDrag}
          onDrop={dropLead}
        />
      ) : null}
      {pending ? (
        <StageDetails
          move={pending}
          reasonLoad={reasonLoad}
          onCancel={() => setPending(null)}
          onConfirm={(extra) => {
            const current = pending;
            setPending(null);
            void commitMove(current.lead, current.to, extra);
          }}
        />
      ) : null}
      {view === "table" && visible.length > 0 ? (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[46rem] text-left text-sm">
            <thead className="border-b border-line text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Company</th>
                <th className="px-3 py-2 font-medium">Stage</th>
                <th className="px-3 py-2 font-medium">Time left</th>
                <th className="px-3 py-2 font-medium">Contacts</th>
                <th className="px-3 py-2 font-medium">Published</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((lead) => (
                <tr key={lead.published_lead_id} className="border-b border-line last:border-0">
                  <td className="px-3 py-3">
                    <span className="inline-flex items-center gap-2">
                      <Link href={`/leads/${lead.published_lead_id}`} className="font-semibold underline-offset-2 hover:underline">
                        {lead.company_name || "Unnamed company"}
                      </Link>
                      <CareerMark show={contactState(fit, lead.lead_id) === "open" && hasCareerHistory(lead as unknown as Record<string, unknown>)} />
                    </span>
                    {lead.headline ? <p className="mt-1 max-w-md text-muted">{lead.headline}</p> : null}
                  </td>
                  <td className="px-3 py-3">{stageLabel(lead.lead_state)}</td>
                  <td className="px-3 py-3">
                    <AllocationBadge lead={lead} />
                  </td>
                  <td className="px-3 py-3">
                    <FitGlance state={contactState(fit, lead.lead_id)} counts={listLeadGlance(lead as unknown as Record<string, unknown>).counts} />
                  </td>
                  <td className="px-3 py-3">{formatDay(lead.published_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function StageDetails({
  move,
  reasonLoad,
  onCancel,
  onConfirm,
}: {
  move: PendingMove;
  reasonLoad: FeedbackReasonLoad | null;
  onCancel: () => void;
  onConfirm: (extra: { reasonCode?: string; occurredAt?: string; dealValueGbp?: number }) => void;
}) {
  const [reason, setReason] = useState("");
  const [when, setWhen] = useState("");
  const [deal, setDeal] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reasons = move.details === "reason" ? pickerReasons(reasonLoad, move.to, REASON_OPTIONS[move.to] ?? []) : [];

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (move.details === "reason" && !reason) {
      setError("Choose a reason.");
      return;
    }
    if (move.details === "when" && !when) {
      setError("Add the meeting date.");
      return;
    }
    if (deal.trim() && (Number.isNaN(Number(deal)) || Number(deal) < 0)) {
      setError("Deal value needs to be a number, zero or more.");
      return;
    }
    onConfirm({
      reasonCode: reason || undefined,
      occurredAt: when ? new Date(when).toISOString() : undefined,
      dealValueGbp: deal.trim() ? Number(deal) : undefined,
    });
  }

  return (
    <div className="fixed inset-0 z-30 grid place-items-end bg-ink/30 p-4 sm:place-items-center" role="presentation">
      <form role="dialog" aria-labelledby="stage-move-title" onSubmit={submit} className="card grid w-full max-w-md gap-3 p-4">
        <h2 id="stage-move-title" className="font-serif text-2xl">
          Move {move.lead.company_name || "this lead"} to {stageLabel(move.to)}
        </h2>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {move.details === "reason" ? (
          <Field label="Reason">
            <select className="select" value={reason} onChange={(event) => setReason(event.target.value)}>
              <option value="">Choose a reason</option>
              {reasons.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </Field>
        ) : null}
        {move.details === "when" ? (
          <Field label="Meeting date">
            <input className="input" type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} required />
          </Field>
        ) : null}
        {move.details === "deal" ? (
          <Field label="Deal value (GBP)" hint="Optional.">
            <input className="input" inputMode="decimal" value={deal} onChange={(event) => setDeal(event.target.value)} />
          </Field>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={move.details === "reason" && reasonLoad === null}>Record and move</Button>
          <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </div>
  );
}
