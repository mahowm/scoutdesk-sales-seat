"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { heldLeadGeneration, loadHeldLead } from "@/lib/admin/held-lead-load";
import { heldResearchVisible, heldWhyDuplicatesSummary, parentBasisLabel, readHeldResearch, type HeldResearch } from "@/lib/admin/held-research";
import { useAdmin } from "@/components/admin/context";
import { Notice } from "@/components/ui";

/** Research already returned by sales.admin_get_lead for a held lead. */
export function HeldLeadPanel({
  leadId,
  payload,
  refreshKey = 1,
  afterSummary,
  onDecision,
}: {
  leadId: string;
  payload?: Record<string, unknown> | null;
  /** Changes when the review queue refreshes. A read from before that refresh is ignored. */
  refreshKey?: number;
  afterSummary?: ReactNode | ((research: HeldResearch) => ReactNode);
  /** The research decision, once the lead has loaded. The review sheet uses it for the footer. */
  onDecision?: (decision: string | null) => void;
}) {
  const { supabase } = useAdmin();
  const [loaded, setLoaded] = useState<Record<string, unknown> | null>(payload ?? null);
  const [error, setError] = useState<string | null>(null);
  const notify = useRef(onDecision);
  notify.current = onDecision;

  useEffect(() => {
    if (payload) {
      setLoaded(payload);
      return;
    }
    if (refreshKey === 0) {
      setLoaded(null);
      setError(null);
      return;
    }
    let cancelled = false;
    const started = heldLeadGeneration();
    setLoaded(null);
    setError(null);
    void loadHeldLead(supabase, leadId)
      .then((data) => {
        if (!cancelled && started === heldLeadGeneration()) setLoaded(data);
      })
      .catch((err: unknown) => {
        if (cancelled || started !== heldLeadGeneration()) return;
        setError(err instanceof Error ? err.message : "Could not load the research.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, leadId, payload, refreshKey]);

  useEffect(() => {
    if (!loaded) return;
    notify.current?.(readHeldResearch(loaded).decision);
  }, [loaded]);

  const research = readHeldResearch(loaded);
  if (loaded && !heldResearchVisible(research)) return null;
  const actions = loaded ? (typeof afterSummary === "function" ? afterSummary(research) : afterSummary) : null;

  return (
    <section className="mt-3 grid min-w-0 gap-3 border-t border-line pt-3" aria-label="Held lead research">
      {actions}
      <h3 className="font-serif text-xl">Research</h3>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {!loaded && !error ? <p className="text-sm text-muted">Loading research…</p> : null}
      {loaded ? <HeldFacts research={research} /> : null}
    </section>
  );
}

function HeldFacts({ research }: { research: HeldResearch }) {
  return (
    <div className="grid min-w-0 gap-3 text-sm">
      <Block label="Research summary" value={research.summary} />
      {research.fitBasis ? <Block label="Fit basis" value={research.fitBasis} /> : null}
      {research.fleetNotes ? <Block label="Fleet notes" value={research.fleetNotes} /> : null}
      <div>
        <p className="text-xs uppercase tracking-wide text-muted">Decision</p>
        <p className="break-words">{research.decisionLabel ?? "Not on this lead yet."}</p>
        {research.confidence ? <p className="text-muted">Confidence {research.confidence}</p> : null}
      </div>
      {(research.decision === "needs_human" || research.why) && !heldWhyDuplicatesSummary(research.why, research.summary) ? (
        <Block label="Why it needs a person" value={research.why} />
      ) : null}
      <div>
        <p className="text-xs uppercase tracking-wide text-muted">Contract</p>
        <dl className="mt-1 grid gap-2 sm:grid-cols-3">
          <Fact label="Value" value={research.contractValue} />
          <Fact label="Start date" value={research.startDate} />
          <Fact label="Duration" value={research.duration} />
        </dl>
        {!research.contractValue && !research.startDate && !research.duration ? (
          <p className="text-muted">Not on this lead yet.</p>
        ) : null}
        {!research.contractValue && research.summary ? (
          <p className="text-muted">The contract value is in the research summary.</p>
        ) : null}
      </div>
      {research.depots.length ? (
        <div>
          <p className="text-xs uppercase tracking-wide text-muted">Depots</p>
          <ul className="mt-1 grid gap-1">
            {research.depots.map((depot, index) => (
              <li key={`${depot.postcode ?? ""}-${index}`} className="break-words">
                {[depot.address, depot.postcode].filter(Boolean).join(", ")}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {research.parents.length ? (
        <div>
          <p className="text-xs uppercase tracking-wide text-muted">Parent company</p>
          <ul className="mt-1 grid gap-1">
            {research.parents.map((parent) => {
              const basis = parentBasisLabel(parent.basis);
              return (
                <li key={parent.name} className="break-words">
                  {parent.name}
                  {parent.number ? ` · ${parent.number}` : ""}
                  {basis ? <span className="block text-muted">{basis}</span> : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {research.nearestBranch ? <Block label="Nearest branch" value={research.nearestBranch} /> : null}
      {research.qaFailure ? <Block label="Last QA failure" value={research.qaFailure} /> : null}
    </div>
  );
}

function Block({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="min-w-0">
      <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
      <p className="whitespace-pre-wrap break-words">{value ?? "Not on this lead yet."}</p>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div className="min-w-0">
      <dt className="text-xs uppercase tracking-wide text-muted">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}
