"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useDesk } from "@/components/desk-provider";
import { cx } from "@/components/ui";
import { formatWhen } from "@/lib/format";
import {
  STEP_STATUS_COPY,
  STEP_STATUS_REFRESH_MS,
  intakeTodayLine,
  loadPipelineStepStatus,
  passedLine,
  stepDetail,
  summaryLine,
  waitingLine,
  type PipelineStatusView,
  type PipelineStepView,
  type StepStatusColour,
  type StepStatusLoad,
} from "@/lib/sequences/step-status";

const LIGHT: Record<StepStatusColour, { dot: string; halo: string; text: string }> = {
  green: { dot: "bg-pine", halo: "bg-moss", text: "text-pine" },
  amber: { dot: "bg-warn", halo: "bg-warn-bg", text: "text-warn" },
  red: { dot: "bg-danger", halo: "bg-danger-bg", text: "text-danger" },
  grey: { dot: "border-2 border-muted bg-card", halo: "bg-line", text: "text-muted" },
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
  const waiting = waitingLine(step.counts?.held ?? null);
  const passed = passedLine(step.counts ? step.counts.passed : null);
  const detail = stepDetail(step);
  return (
    <li className="flex min-w-0 flex-col rounded-xl bg-paper p-3" title={detail || undefined}>
      <div className="flex items-start gap-2">
        {position ? <span className="mt-0.5 w-5 shrink-0 text-sm text-muted">{position}</span> : null}
        <div className="min-w-0 flex-1">
          <StatusLight colour={step.colour} />
          <p className="mt-1 font-semibold">{step.label}</p>
          {step.statusText ? <p className="mt-1 text-sm text-ink-soft break-words">{step.statusText}</p> : null}
        </div>
      </div>
      <p className="mt-auto pt-2 text-sm">
        <span className="font-semibold">{passed}</span>
        {waiting ? <span className="mt-0.5 block text-xs text-muted">{waiting}</span> : null}
      </p>
      {detail ? <p className="sr-only">{detail}</p> : null}
    </li>
  );
}

export function PipelineStepStatusPanel({ view }: { view: PipelineStatusView }) {
  const intake = intakeTodayLine(view.intakeToday, view.dailyLimit);
  const updated = view.checkedAt ? formatWhen(view.checkedAt) : "";
  return (
    <section className="card grid gap-4 p-4" aria-labelledby="where-leads-are">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 id="where-leads-are" className="font-serif text-2xl">Where leads are</h2>
          {view.headline ? <p className="mt-1 text-sm text-ink-soft">{view.headline}</p> : null}
        </div>
        <div className="flex flex-col gap-1 sm:items-end" data-overall={view.colour}>
          <StatusLight colour={view.colour} />
          {intake ? <p className="text-sm font-semibold">{intake}</p> : null}
          {view.enrolmentText ? <p className="text-sm text-muted">{view.enrolmentText}</p> : null}
        </div>
      </div>
      <p className="text-sm text-muted">{summaryLine(view.summary)}</p>
      {view.steps.length === 0 ? (
        <p className="text-sm text-muted">No steps to show yet.</p>
      ) : (
        <ol className="flex flex-col gap-3 md:grid md:grid-cols-2 xl:grid-cols-3" aria-label="Steps in this lead pipeline">
          {view.steps.map((step, index) => (
            <StepStatusRow key={`${step.order}-${index}`} step={step} position={index + 1} />
          ))}
        </ol>
      )}
      {updated && updated !== "—" ? <p className="text-xs text-muted">Updated {updated}</p> : null}
    </section>
  );
}

export const STEP_STATUS_UNAVAILABLE = "Status unavailable.";

export function StepStatusSection({ load }: { load: StepStatusLoad }) {
  if (load.state === "hidden" || load.state === "signed_out") return null;
  if (load.state === "unavailable") return <p className="text-sm text-muted" role="status">{STEP_STATUS_UNAVAILABLE}</p>;
  return <PipelineStepStatusPanel view={load.view} />;
}

export function PipelineStepStatus({ sequenceId }: { sequenceId: string }) {
  const { supabase, actAsSession } = useDesk();
  const router = useRouter();
  const [load, setLoad] = useState<StepStatusLoad | null>(null);

  useEffect(() => {
    let current = true;
    const pull = () => {
      void loadPipelineStepStatus(supabase, actAsSession, sequenceId).then((result) => {
        if (!current) return;
        if (result.state === "signed_out") {
          router.replace("/login");
          return;
        }
        setLoad(result);
      });
    };
    pull();
    const timer = window.setInterval(pull, STEP_STATUS_REFRESH_MS);
    return () => {
      current = false;
      window.clearInterval(timer);
    };
  }, [actAsSession, sequenceId, supabase, router]);

  if (!load) return null;
  return <StepStatusSection load={load} />;
}
