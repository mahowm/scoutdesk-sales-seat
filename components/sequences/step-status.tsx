"use client";

import { useEffect, useState } from "react";
import { useDesk } from "@/components/desk-provider";
import { cx } from "@/components/ui";
import {
  STEP_STATUS_COPY,
  atStepLine,
  heldLine,
  intakeTodayLine,
  loadPipelineStepStatus,
  passedLine,
  type PipelineStatusView,
  type PipelineStepView,
  type StepStatusColour,
  type StepStatusLoad,
} from "@/lib/sequences/step-status";

const LIGHT: Record<StepStatusColour, { dot: string; halo: string; text: string }> = {
  green: { dot: "bg-pine", halo: "bg-moss", text: "text-pine" },
  amber: { dot: "bg-warn", halo: "bg-warn-bg", text: "text-warn" },
  red: { dot: "bg-danger", halo: "bg-danger-bg", text: "text-danger" },
  grey: { dot: "bg-muted", halo: "bg-line", text: "text-muted" },
};

export function StatusLight({ colour }: { colour: StepStatusColour }) {
  const tone = LIGHT[colour];
  const copy = STEP_STATUS_COPY[colour];
  return (
    <span className="inline-flex items-center gap-2">
      <span className={cx("inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full", tone.halo)} aria-hidden="true">
        <span className={cx("h-3 w-3 rounded-full", tone.dot)} />
      </span>
      <span className={cx("text-sm font-semibold", tone.text)}>{copy.label}</span>
    </span>
  );
}

export function StepStatusRow({ step, position }: { step: PipelineStepView; position?: number }) {
  const detail = [atStepLine(step.counts.atStep), heldLine(step.counts.held)].filter(Boolean).join(" · ");
  return (
    <li className="grid gap-2 border-t border-line pt-3 first:border-t-0 first:pt-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:gap-4">
      <div className="flex min-w-0 items-start gap-2">
        {position ? <span className="mt-0.5 w-5 shrink-0 text-sm text-muted">{position}</span> : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
            <StatusLight colour={step.colour} />
            <p className="font-semibold">{step.name}</p>
          </div>
          <p className="mt-1 text-sm text-ink-soft break-words">{step.statusText}</p>
        </div>
      </div>
      <p className="text-sm sm:text-right">
        <span className="font-semibold">{passedLine(step.counts.passed)}</span>
        {detail ? <span className="mt-0.5 block text-xs text-muted">{detail}</span> : null}
      </p>
    </li>
  );
}

export function PipelineStepStatusPanel({ view }: { view: PipelineStatusView }) {
  const intake = intakeTodayLine(view.intakeToday, view.dailyLimit);
  return (
    <section className="card grid gap-4 p-4" aria-labelledby="where-leads-are">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <h2 id="where-leads-are" className="font-serif text-2xl">Where leads are</h2>
        <div className="flex flex-col gap-1 sm:items-end" data-overall={view.colour}>
          <StatusLight colour={view.colour} />
          {intake ? <p className="text-sm font-semibold">{intake}</p> : null}
        </div>
      </div>
      {view.steps.length === 0 ? (
        <p className="text-sm text-muted">No steps to show yet.</p>
      ) : (
        <ol className="grid gap-3" aria-label="Steps in this lead pipeline">
          {view.steps.map((step, index) => (
            <StepStatusRow key={`${index}-${step.name}`} step={step} position={index + 1} />
          ))}
        </ol>
      )}
    </section>
  );
}

export const STEP_STATUS_UNAVAILABLE = "Step status could not be loaded.";

export function StepStatusSection({ load }: { load: StepStatusLoad }) {
  if (load.state === "hidden") return null;
  if (load.state === "unavailable") return <p className="text-sm text-muted" role="status">{STEP_STATUS_UNAVAILABLE}</p>;
  return <PipelineStepStatusPanel view={load.view} />;
}

export function PipelineStepStatus({ sequenceId }: { sequenceId: string }) {
  const { supabase, actAsSession } = useDesk();
  const [load, setLoad] = useState<StepStatusLoad | null>(null);

  useEffect(() => {
    let current = true;
    setLoad(null);
    void loadPipelineStepStatus(supabase, actAsSession, sequenceId).then((result) => {
      if (current) setLoad(result);
    });
    return () => {
      current = false;
    };
  }, [actAsSession, sequenceId, supabase]);

  if (!load) return null;
  return <StepStatusSection load={load} />;
}
