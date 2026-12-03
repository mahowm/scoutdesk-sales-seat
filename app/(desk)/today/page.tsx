"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LinkedInQueue } from "@/components/linkedin-queue";
import { useDesk } from "@/components/desk-provider";
import { Button, Notice } from "@/components/ui";
import { londonDate } from "@/lib/format";
import { PROFILE_BANNER } from "@/lib/sales/profile-gate";
import { openGettingStartedCards, profileStartDone, stillNeededLabels } from "@/lib/sales/getting-started";
import { clearLegacyTasks, readLegacyTasks, type LegacyTask } from "@/lib/seat/legacy-tasks";
import { dateInputToTimestamp, notifyTasksChanged, taskBucket } from "@/lib/sales/task-due";
import { listSequences } from "@/lib/sequences/api";
import { parseCards } from "@/lib/sequences/model";
import type { BdmTask, LeadSummary } from "@/lib/sales/types";

const PROFILE_REMINDER_KEY = "sd-today-profile-reminder";

export default function TodayPage() {
  const { sales, profile, readOnly, supabase, actAsSession } = useDesk();
  const [tasks, setTasks] = useState<BdmTask[]>([]);
  const [leads, setLeads] = useState<LeadSummary[]>([]);
  const [leadsLoaded, setLeadsLoaded] = useState(false);
  const [toldScout, setToldScout] = useState(false);
  const [scoutChecked, setScoutChecked] = useState(false);
  const [remindProfile, setRemindProfile] = useState(false);
  const [legacy, setLegacy] = useState<LegacyTask[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const today = londonDate();
  const loadGeneration = useRef(0);

  function reload() {
    if (!profile) return;
    const generation = loadGeneration.current + 1;
    loadGeneration.current = generation;
    const current = () => generation === loadGeneration.current;
    setLegacy(readLegacyTasks(profile.user_id));
    void sales.listTasks().then((rows) => {
      if (current()) setTasks(rows ?? []);
    }).catch((err: unknown) => {
      if (current()) setError(err instanceof Error ? err.message : "Could not load tasks.");
    });
    void sales.listLeads().then((rows) => {
      if (!current()) return;
      setLeads(rows ?? []);
      setLeadsLoaded(true);
    }).catch(() => {
      if (!current()) return;
      setLeads([]);
      setLeadsLoaded(true);
    });
    void listSequences(supabase, actAsSession)
      .then((result) => {
        if (current()) setToldScout(parseCards(result).length > 0);
      })
      .catch(() => {
        if (current()) setToldScout(false);
      })
      .finally(() => {
        if (current()) setScoutChecked(true);
      });
  }

  useEffect(() => {
    setLeadsLoaded(false);
    setScoutChecked(false);
    reload();
  }, [profile, sales, supabase, actAsSession]);

  useEffect(() => {
    const needed = Boolean(profile && (profile.onboarding_required || stillNeededLabels(profile.missing_required).length > 0));
    if (!needed) {
      setRemindProfile(false);
      return;
    }
    setRemindProfile(window.sessionStorage.getItem(PROFILE_REMINDER_KEY) !== "1");
  }, [profile]);

  if (!profile) return null;
  const startReady = leadsLoaded && scoutChecked;
  const startCards = openGettingStartedCards({
    profileDone: profileStartDone({ onboardingRequired: profile.onboarding_required, missingRequired: profile.missing_required }),
    toldScout,
    hasLeads: leads.length > 0,
  });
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
      {remindProfile && leadsLoaded && leads.length > 0 ? (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl bg-warn-bg px-3 py-2 text-sm text-warn">
          <div>
            <p>{PROFILE_BANNER}</p>
            <Link href="/profile" className="mt-1 inline-block font-semibold underline-offset-2 hover:underline">Complete your profile</Link>
          </div>
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => {
              window.sessionStorage.setItem(PROFILE_REMINDER_KEY, "1");
              setRemindProfile(false);
            }}
          >
            Dismiss
          </button>
        </div>
      ) : null}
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
      {!startReady ? <div className="h-28 rounded-xl bg-line/80" aria-busy="true" /> : null}
      {startReady && startCards.length > 0 ? (
        <section className="grid gap-3">
          <h2 className="font-serif text-2xl">Get started</h2>
          {startCards.map((card) => (
            <article key={card.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <h3 className="font-semibold">{card.title}</h3>
                <p className="mt-1 text-sm text-muted">{card.detail}</p>
              </div>
              <Link href={card.href} className="btn btn-primary">{card.action}</Link>
            </article>
          ))}
        </section>
      ) : null}
      {startReady && leads.length > 0 ? (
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
        <LinkedInQueue embedded />
      </section>
      ) : null}
      {startReady && leads.length > 0 ? (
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
      ) : null}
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
