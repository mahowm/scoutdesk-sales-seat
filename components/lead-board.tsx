"use client";

import Link from "next/link";
import { useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCorners,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { FitGlance } from "@/components/contact-held";
import { CareerMark } from "@/components/linkedin-background";
import { stageLabel } from "@/lib/format";
import { contactState, type FitStatus } from "@/lib/sales/fit";
import { hasCareerHistory, listLeadGlance } from "@/lib/sales/list-glance";
import { allocationHint, allocationLabel, allocationTone } from "@/lib/sales/present";
import type { LeadSummary } from "@/lib/sales/types";
import { cx } from "@/components/ui";

function columnId(stage: string) {
  return `column:${stage}`;
}

function stageOf(id: string | number, leads: LeadSummary[]): string | null {
  const value = String(id);
  if (value.startsWith("column:")) return value.slice("column:".length);
  return leads.find((lead) => lead.published_lead_id === value)?.lead_state ?? null;
}

function toneClass(tone: ReturnType<typeof allocationTone>) {
  if (tone === "urgent" || tone === "closed") return "bg-danger-bg text-danger";
  if (tone === "watch") return "bg-warn-bg text-warn";
  return "bg-moss text-pine";
}

export function LeadBoard({
  stages,
  leads,
  fit,
  readOnly,
  allowed,
  onDragLead,
  onDrop,
}: {
  stages: string[];
  leads: LeadSummary[];
  fit: Map<string, FitStatus> | null;
  readOnly: boolean;
  allowed: readonly string[] | null;
  onDragLead: (lead: LeadSummary | null) => void;
  onDrop: (lead: LeadSummary, to: string) => void;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  );
  const active = leads.find((lead) => lead.published_lead_id === activeId) ?? null;

  function finish(event: DragEndEvent) {
    setActiveId(null);
    const id = event.active?.id ? String(event.active.id) : "";
    const over = event.over?.id;
    if (!id || over == null) return;
    const lead = leads.find((item) => item.published_lead_id === id);
    const to = stageOf(over, leads);
    if (!lead || !to) return;
    onDrop(lead, to);
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={(event: DragStartEvent) => {
        const id = String(event.active.id);
        setActiveId(id);
        onDragLead(leads.find((lead) => lead.published_lead_id === id) ?? null);
      }}
      onDragCancel={() => {
        setActiveId(null);
        onDragLead(null);
      }}
      onDragEnd={(event) => {
        onDragLead(null);
        finish(event);
      }}
    >
      <p className="sr-only">Press space on Move to pick up a lead, arrow keys to choose a column, then space to drop it. On a touch screen, press and hold the card.</p>
      <div className="grid grid-flow-col auto-cols-[minmax(16rem,1fr)] gap-3 overflow-x-auto pb-2">
        {stages.map((stage) => (
          <StageColumn
            key={stage}
            stage={stage}
            leads={leads.filter((lead) => lead.lead_state === stage)}
            fit={fit}
            readOnly={readOnly}
            dimmed={active != null && stage !== active.lead_state && allowed != null && !allowed.includes(stage)}
          />
        ))}
      </div>
      <DragOverlay>
        {active ? (
          <article className="card p-3 shadow-lg">
            <p className="font-semibold">{active.company_name || "Unnamed company"}</p>
          </article>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function StageColumn({
  stage,
  leads,
  fit,
  readOnly,
  dimmed,
}: {
  stage: string;
  leads: LeadSummary[];
  fit: Map<string, FitStatus> | null;
  readOnly: boolean;
  dimmed: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: columnId(stage), disabled: readOnly || dimmed });
  return (
    <section
      ref={setNodeRef}
      className={cx("min-h-40 min-w-0 rounded-xl p-1", isOver && "bg-moss outline outline-2 outline-copper", dimmed && "opacity-40")}
      aria-label={stageLabel(stage)}
      aria-disabled={dimmed || undefined}
    >
      <h2 className="mb-2 flex items-center justify-between px-1 text-sm font-semibold text-muted">
        {stageLabel(stage)}
        <span>{leads.length}</span>
      </h2>
      <div className="grid gap-2">
        {leads.map((lead) => (
          <LeadCard key={lead.published_lead_id} lead={lead} fit={fit} readOnly={readOnly} />
        ))}
      </div>
    </section>
  );
}

function LeadCard({ lead, fit, readOnly }: { lead: LeadSummary; fit: Map<string, FitStatus> | null; readOnly: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: lead.published_lead_id,
    disabled: readOnly,
  });
  const glance = listLeadGlance(lead as unknown as Record<string, unknown>);
  const contacts = contactState(fit, lead.lead_id);
  const tone = allocationTone(lead.allocation_days_left, Boolean(lead.allocation_released_at));
  const hint = allocationHint(tone);
  return (
    <article
      ref={setNodeRef}
      className={cx("card p-3", isDragging && "opacity-40")}
      {...attributes}
      {...listeners}
      aria-label={`Move ${lead.company_name || "Unnamed company"}, ${stageLabel(lead.lead_state)}`}
    >
      <p className="flex items-center gap-2">
        <Link
          href={`/leads/${lead.published_lead_id}`}
          className="font-semibold hover:underline"
          onPointerDown={(event) => event.stopPropagation()}
        >
          {lead.company_name || "Unnamed company"}
        </Link>
        <CareerMark show={contacts === "open" && hasCareerHistory(lead as unknown as Record<string, unknown>)} />
      </p>
      {lead.headline ? <p className="mt-1 line-clamp-3 text-sm text-ink-soft">{lead.headline}</p> : null}
      <div className="mt-3">
        <span className={cx("inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-xs font-semibold", toneClass(tone))}>
          {allocationLabel(lead.allocation_days_left, Boolean(lead.allocation_released_at))}
          {hint ? <span className="font-medium opacity-80">{hint}</span> : null}
        </span>
      </div>
      <div className="mt-2">
        <FitGlance state={contacts} counts={glance.counts} />
      </div>
      {readOnly ? null : (
        <p className="mt-2 text-xs text-muted">Move · {stageLabel(lead.lead_state)}</p>
      )}
    </article>
  );
}
