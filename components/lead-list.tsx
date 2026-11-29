"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { GlanceIcons } from "@/components/admin/glance-icons";
import { CareerMark } from "@/components/linkedin-background";
import { hasCareerHistory, listLeadGlance } from "@/lib/sales/list-glance";
import { formatDay, stageLabel } from "@/lib/format";
import {
  ALL_STAGES,
  allocationHint,
  allocationLabel,
  allocationTone,
  OPEN_STAGES,
} from "@/lib/sales/present";
import type { LeadSummary } from "@/lib/sales/types";
import { useDesk } from "@/components/desk-provider";
import { cx, EmptyState, Notice } from "@/components/ui";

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

export function LeadList() {
  const { sales } = useDesk();
  const [leads, setLeads] = useState<LeadSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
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

  const visible = useMemo(
    () => (leads ?? []).filter((lead) => stages.includes(lead.lead_state)),
    [leads, stages],
  );

  return (
    <div className="grid gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-4xl">Leads</h1>
          <p className="mt-1 text-muted">Pipeline for the companies allocated to you.</p>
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
            className={cx("btn", stages.includes(stage) ? "btn-primary" : "btn-secondary")}
            onClick={() => toggleStage(stage)}
            aria-pressed={stages.includes(stage)}
          >
            {stageLabel(stage)}
          </button>
        ))}
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {leads === null && !error ? <p className="text-muted">Loading leads…</p> : null}
      {leads && visible.length === 0 ? (
        <EmptyState title="Nothing in this view" body="Try another stage, or check back when the next allocation lands." />
      ) : null}
      {view === "board" && visible.length > 0 ? (
        <div className="grid grid-flow-col auto-cols-[minmax(16rem,1fr)] gap-3 overflow-x-auto pb-2">
          {stages.map((stage) => {
            const column = visible.filter((lead) => lead.lead_state === stage);
            return (
              <section key={stage} className="min-w-0">
                <h2 className="mb-2 flex items-center justify-between text-sm font-semibold text-muted">
                  {stageLabel(stage)}
                  <span>{column.length}</span>
                </h2>
                <div className="grid gap-2">
                  {column.map((lead) => {
                    const glance = listLeadGlance(lead as unknown as Record<string, unknown>);
                    return (
                      <article key={lead.published_lead_id} className="card p-3">
                        <p className="flex items-center gap-2">
                          <Link href={`/leads/${lead.published_lead_id}`} className="font-semibold hover:underline">
                            {lead.company_name || "Unnamed company"}
                          </Link>
                          <CareerMark show={hasCareerHistory(lead as unknown as Record<string, unknown>)} />
                        </p>
                        {lead.headline ? <p className="mt-1 line-clamp-3 text-sm text-ink-soft">{lead.headline}</p> : null}
                        <div className="mt-3">
                          <AllocationBadge lead={lead} />
                        </div>
                        <div className="mt-2">
                          <GlanceIcons counts={glance.counts} profiles={[]} />
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      ) : null}
      {view === "table" && visible.length > 0 ? (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[46rem] text-left text-sm">
            <thead className="border-b border-line text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Company</th>
                <th className="px-3 py-2 font-medium">Stage</th>
                <th className="px-3 py-2 font-medium">Allocation</th>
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
                      <CareerMark show={hasCareerHistory(lead as unknown as Record<string, unknown>)} />
                    </span>
                    {lead.headline ? <p className="mt-1 max-w-md text-muted">{lead.headline}</p> : null}
                  </td>
                  <td className="px-3 py-3">{stageLabel(lead.lead_state)}</td>
                  <td className="px-3 py-3">
                    <AllocationBadge lead={lead} />
                  </td>
                  <td className="px-3 py-3">
                    <GlanceIcons counts={listLeadGlance(lead as unknown as Record<string, unknown>).counts} profiles={[]} />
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
