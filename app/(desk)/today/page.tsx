"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LinkedInQueue } from "@/components/linkedin-queue";
import { useDesk } from "@/components/desk-provider";
import { Button, Notice } from "@/components/ui";
import { londonDate } from "@/lib/format";
import { clearLegacyTasks, readLegacyTasks, type LegacyTask } from "@/lib/seat/legacy-tasks";
import { dateInputToTimestamp, notifyTasksChanged, taskBucket } from "@/lib/sales/task-due";
import type { BdmTask, LeadSummary } from "@/lib/sales/types";

export default function TodayPage() {
  const { sales, profile, readOnly } = useDesk();
  const [tasks, setTasks] = useState<BdmTask[]>([]);
  const [leads, setLeads] = useState<LeadSummary[]>([]);
  const [leadsLoaded, setLeadsLoaded] = useState(false);
  const [legacy, setLegacy] = useState<LegacyTask[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const today = londonDate();

  function reload() {
    if (!profile) return;
    setLegacy(readLegacyTasks(profile.user_id));
    void sales.listTasks().then((rows) => setTasks(rows ?? [])).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : "Could not load tasks.");
    });
    void sales.listLeads().then((rows) => {
      setLeads(rows ?? []);
      setLeadsLoaded(true);
    }).catch(() => {
      setLeads([]);
      setLeadsLoaded(true);
    });
  }

  useEffect(() => {
    reload();
  }, [profile, sales]);

  if (!profile) return null;
  const overdue = tasks.filter((task) => taskBucket(task, today) === "overdue");
  const due = tasks.filter((task) => taskBucket(task, today) === "today");
  const snoozed = tasks.filter((task) => taskBucket(task, today) === "snoozed");
  const followUps = tasks.filter((task) => task.type === "follow_up" && (taskBucket(task, today) === "today" || taskBucket(task, today) === "overdue"));
  const followLeads = leads.filter((lead) => {
    if (!lead.next_follow_up_at) return false;
    const day = lead.next_follow_up_at.slice(0, 10);
    return day <= today && !followUps.some((task) => task.published_lead_id === lead.published_lead_id);
  });

  function tomorrow(): string {
    const next = new Date();
    next.setUTCDate(next.getUTCDate() + 1);
    return next.toISOString().slice(0, 10);
  }

  async function moveLegacy() {
    setMoving(true);
    setError(null);
    try {
      for (const task of legacy) {
        const created = await sales.createTask({
          leadId: task.publishedLeadId,
          title: task.title,
          dueAt: task.dueOn ? dateInputToTimestamp(task.dueOn) : null,
        });
        if (!created.applied || !created.task) throw new Error(created.error || "A saved task could not be moved.");
        if (task.doneAt) {
          const done = await sales.updateTask({ taskId: created.task.task_id, status: "done" });
          if (!done.applied) throw new Error(done.error || "A completed task could not be moved.");
        } else if (task.snoozedUntil) {
          const snoozed = await sales.updateTask({ taskId: created.task.task_id, snoozedUntil: dateInputToTimestamp(task.snoozedUntil) });
          if (!snoozed.applied) throw new Error(snoozed.error || "A snoozed task could not be moved.");
        }
      }
      clearLegacyTasks();
      notifyTasksChanged();
      setLegacy([]);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The tasks were not moved.");
    } finally {
      setMoving(false);
    }
  }

  async function snooze(taskId: string) {
    const result = await sales.updateTask({ taskId, snoozedUntil: dateInputToTimestamp(tomorrow()) });
    if (!result.applied) throw new Error(result.error || "The task was not snoozed.");
    notifyTasksChanged();
    reload();
  }

  async function done(taskId: string) {
    const result = await sales.updateTask({ taskId, status: "done" });
    if (!result.applied) throw new Error(result.error || "The task was not updated.");
    notifyTasksChanged();
    reload();
  }

  return (
    <div className="grid gap-8">
      <header>
        <h1 className="font-serif text-4xl">Today</h1>
        <p className="mt-2 max-w-2xl text-muted">What needs you today.</p>
      </header>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {legacy.length > 0 ? (
        <div className="card p-4">
          <p className="font-semibold">Move {legacy.length} task{legacy.length === 1 ? "" : "s"} to your account</p>
          <p className="mt-1 text-sm text-muted">These were saved in this browser before tasks moved to your account. Moving them clears that browser copy.</p>
          <Button className="mt-3" disabled={readOnly || moving} onClick={() => void moveLegacy()}>
            {moving ? "Moving…" : `Move ${legacy.length} task${legacy.length === 1 ? "" : "s"} to your account`}
          </Button>
        </div>
      ) : null}
      {leadsLoaded && leads.length === 0 ? (
        <section className="card grid gap-3 p-4">
          <h2 className="font-serif text-2xl">Get started</h2>
          <ol className="grid list-decimal gap-2 pl-5 text-sm">
            <li><Link className="font-semibold underline-offset-2 hover:underline" href="/profile">Complete your profile</Link></li>
            <li>
              <Link className="font-semibold underline-offset-2 hover:underline" href="/sequences">Tell us what you sell</Link>
              <span className="text-muted"> Scout is your ScoutDesk assistant. Tell it what you sell and it drafts how we find your leads.</span>
            </li>
            <li>Your first 10 leads. We'll email you when they're ready.</li>
          </ol>
        </section>
      ) : (
      <section className="grid gap-3">
        <h2 className="font-serif text-2xl">Overdue</h2>
        <TaskList tasks={overdue} readOnly={readOnly} empty="Nothing overdue." onSnooze={snooze} onDone={done} />
        <h2 className="font-serif text-2xl">Due today</h2>
        <TaskList tasks={due} readOnly={readOnly} empty="Nothing due today." onSnooze={snooze} onDone={done} />
        {snoozed.length > 0 ? (
          <>
            <h2 className="font-serif text-2xl">Snoozed</h2>
            <TaskList tasks={snoozed} readOnly={readOnly} empty="" onSnooze={snooze} onDone={done} />
          </>
        ) : null}
        {leadsLoaded ? <LinkedInQueue embedded /> : null}
      </section>
      )}
      {leadsLoaded && leads.length === 0 ? null : (
      <section className="grid gap-3">
        <h2 className="font-serif text-2xl">Follow-ups due</h2>
        {followUps.length === 0 && followLeads.length === 0 ? <p className="text-sm text-muted">No follow-ups due.</p> : null}
        <TaskList tasks={followUps} readOnly={readOnly} empty="" onSnooze={snooze} onDone={done} />
        <ul className="grid gap-2">
          {followLeads.map((lead) => (
            <li key={lead.published_lead_id} className="card p-3 text-sm">
              <Link className="font-semibold" href={`/leads/${lead.published_lead_id}`}>{lead.company_name || "Lead"}</Link>
              <span className="text-muted"> · follow up {lead.next_follow_up_at?.slice(0, 10)}</span>
            </li>
          ))}
        </ul>
      </section>
      )}
    </div>
  );
}

function TaskList({
  tasks,
  readOnly,
  empty,
  onSnooze,
  onDone,
}: {
  tasks: BdmTask[];
  readOnly: boolean;
  empty: string;
  onSnooze: (taskId: string) => Promise<void>;
  onDone: (taskId: string) => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  if (tasks.length === 0) return empty ? <p className="text-sm text-muted">{empty}</p> : null;
  return (
    <ul className="grid gap-2">
      {error ? <li className="text-sm text-danger">{error}</li> : null}
      {tasks.map((task) => (
        <li key={task.task_id} className="card flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
          <span>
            <span className="font-semibold">{task.title}</span>
            {task.company_name ? <span className="text-muted"> · {task.company_name}</span> : null}
            {task.effective_due_at ? <span className="text-muted"> · due {task.effective_due_at.slice(0, 10)}</span> : null}
          </span>
          <span className="flex flex-wrap gap-2">
            {task.published_lead_id ? <Link className="btn btn-ghost" href={`/leads/${task.published_lead_id}`}>Open lead</Link> : null}
            <Button variant="secondary" disabled={readOnly || !task.can_edit} onClick={() => void onSnooze(task.task_id).catch((err: unknown) => setError(err instanceof Error ? err.message : "Not snoozed."))}>
              Snooze
            </Button>
            <Button disabled={readOnly || !task.can_edit} onClick={() => void onDone(task.task_id).catch((err: unknown) => setError(err instanceof Error ? err.message : "Not updated."))}>
              Done
            </Button>
          </span>
        </li>
      ))}
    </ul>
  );
}
