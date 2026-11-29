"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LinkedInQueue } from "@/components/linkedin-queue";
import { useDesk } from "@/components/desk-provider";
import { Button } from "@/components/ui";
import { londonDate } from "@/lib/format";
import { seatStore, type SeatTask } from "@/lib/seat/store";
import { classifyTask } from "@/lib/seat/tasks";

export default function TodayPage() {
  const { profile, readOnly } = useDesk();
  const [tasks, setTasks] = useState<SeatTask[]>([]);
  const today = londonDate();

  function reload() {
    if (!profile) return;
    setTasks(seatStore.listTasksForUser(profile.user_id));
  }

  useEffect(() => {
    reload();
  }, [profile]);

  if (!profile) return null;
  const overdue = tasks.filter((task) => classifyTask(task, today) === "overdue");
  const due = tasks.filter((task) => classifyTask(task, today) === "today");
  const snoozed = tasks.filter((task) => classifyTask(task, today) === "snoozed");

  function tomorrow(): string {
    const next = new Date();
    next.setDate(next.getDate() + 1);
    return londonDate(next);
  }

  return (
    <div className="grid gap-8">
      <header>
        <h1 className="font-serif text-4xl">Today</h1>
        <p className="mt-2 max-w-2xl text-muted">
          Tasks due today and overdue, today's LinkedIn queue, and follow-ups. Tasks are kept in this browser only.
        </p>
      </header>
      <section className="grid gap-3">
        <h2 className="font-serif text-2xl">Overdue</h2>
        <TaskList tasks={overdue} readOnly={readOnly} empty="Nothing overdue." onChange={reload} tomorrow={tomorrow()} />
        <h2 className="font-serif text-2xl">Due today</h2>
        <TaskList tasks={due} readOnly={readOnly} empty="Nothing due today." onChange={reload} tomorrow={tomorrow()} />
        {snoozed.length > 0 ? (
          <>
            <h2 className="font-serif text-2xl">Snoozed</h2>
            <TaskList tasks={snoozed} readOnly={readOnly} empty="" onChange={reload} tomorrow={tomorrow()} />
          </>
        ) : null}
      </section>
      <section className="grid gap-3">
        <h2 className="font-serif text-2xl">LinkedIn queue</h2>
        <LinkedInQueue />
      </section>
      <section className="card p-4">
        <h2 className="font-serif text-2xl">Follow-ups due</h2>
        <p className="mt-2 text-sm text-muted">
          The sales API does not return a follow-up date on a lead or an outcome. This list stays empty until that field exists. Tasks you set a date on are listed above.
        </p>
      </section>
    </div>
  );
}

function TaskList({
  tasks,
  readOnly,
  empty,
  onChange,
  tomorrow,
}: {
  tasks: SeatTask[];
  readOnly: boolean;
  empty: string;
  onChange: () => void;
  tomorrow: string;
}) {
  if (tasks.length === 0) return empty ? <p className="text-sm text-muted">{empty}</p> : null;
  return (
    <ul className="grid gap-2">
      {tasks.map((task) => (
        <li key={task.id} className="card flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
          <span>
            <span className="font-semibold">{task.title}</span>
            {task.dueOn ? <span className="text-muted"> · due {task.dueOn}</span> : null}
            {task.snoozedUntil ? <span className="text-muted"> · snoozed until {task.snoozedUntil}</span> : null}
          </span>
          <span className="flex flex-wrap gap-2">
            <Link className="btn btn-ghost" href={`/leads/${task.publishedLeadId}`}>Open lead</Link>
            <Button variant="secondary" disabled={readOnly} onClick={() => { seatStore.snoozeTask(task.id, tomorrow); onChange(); }}>
              Snooze
            </Button>
            <Button disabled={readOnly} onClick={() => { seatStore.setTaskDone(task.id, true); onChange(); }}>
              Done
            </Button>
          </span>
        </li>
      ))}
    </ul>
  );
}
