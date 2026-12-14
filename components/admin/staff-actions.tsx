"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Button, Field, Notice, cx } from "@/components/ui";
import { adminListUsers } from "@/lib/admin/api";
import {
  adminAssignStaffAction,
  adminCompleteStaffAction,
  adminCreateStaffAction,
  adminDismissStaffAction,
  adminListStaffActionTemplates,
  adminListStaffActions,
  adminMyStaffPermissions,
  adminRescheduleStaffAction,
  adminSaveStaffActionTemplate,
  adminSnoozeStaffAction,
  adminUnsnoozeStaffAction,
  adminUpdateStaffAction,
} from "@/lib/admin/staff-actions-api";
import {
  actionKeySourceView,
  blankTemplate,
  connectionKeyList,
  createActionIssue,
  defaultStaffActionQuery,
  dismissIssue,
  editActionArgs,
  gatherStaffActions,
  heldLeadsDetail,
  linkIssue,
  londonCivilTimestamp,
  londonDateInput,
  notifyStaffActionsChanged,
  permissionAllowed,
  plainLabel,
  rescheduleArgs,
  resolutionSentence,
  safeAppPath,
  scheduleSentence,
  showComplete,
  showDismiss,
  showEdit,
  showKeySourceMissing,
  showSnooze,
  snoozeFor,
  snoozeUntilIssue,
  staffOptions,
  templateFromRow,
  tasksPageHref,
  templateIssue,
  StaffActionsError,
  type StaffAction,
  type StaffActionDraft,
  type StaffActionEdit,
  type StaffActionList,
  type StaffActionQuery,
  type StaffActionSource,
  type StaffActionTemplate,
  type StaffActionTemplateInput,
  type StaffOption,
  type StaffPermissions,
} from "@/lib/admin/staff-actions";
import { formatDay, formatWhen } from "@/lib/format";
import { noChReasonLabel } from "@/lib/admin/staff-wording";

const ENTITY_TYPES = ["client", "lead", "pipeline", "connector"];

type Handlers = {
  onSnooze: (actionId: string, choice: { for?: string; until?: string }) => Promise<void>;
  onUnsnooze: (actionId: string) => Promise<void>;
  onReschedule: (actionId: string, date: string) => Promise<void>;
  onAssign: (actionId: string, userId: string | null) => Promise<void>;
  onComplete: (actionId: string) => Promise<void>;
  onDismiss: (actionId: string, reason: string) => Promise<void>;
  onEdit: (action: StaffAction, edit: StaffActionEdit) => Promise<void>;
};

export function StaffActionsPage() {
  const search = useSearchParams();
  return <StaffActionBoard mode="page" keysOnly={search.get("type") === "keys"} search={search.toString()} />;
}

export function StaffActionsPanel({ entityType, entityId }: { entityType: string; entityId: string }) {
  if (!entityType || !entityId) return null;
  return <StaffActionBoard mode="panel" entityType={entityType} entityId={entityId} />;
}

function StaffActionBoard({
  mode,
  entityType = null,
  entityId = null,
  keysOnly = false,
  search = "",
}: {
  mode: "page" | "panel";
  entityType?: string | null;
  entityId?: string | null;
  keysOnly?: boolean;
  search?: string;
}) {
  const { supabase, whoami } = useAdmin();
  const router = useRouter();
  const [query, setQuery] = useState<StaffActionQuery>(defaultStaffActionQuery());
  const [list, setList] = useState<StaffActionList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [staffNote, setStaffNote] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<StaffPermissions | null>(null);
  const [templates, setTemplates] = useState<StaffActionTemplate[]>([]);
  const [templateNote, setTemplateNote] = useState<string | null>(null);
  const [limit, setLimit] = useState(100);

  const request = useMemo<StaffActionQuery>(() => {
    if (mode === "panel") {
      return { scope: "visible", status: "open", source: "", entityType, entityId, limit: 20, offset: 0 };
    }
    return { ...query, limit, offset: 0 };
  }, [mode, entityType, entityId, query, limit]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = keysOnly
        ? connectionKeyList(await gatherStaffActions((offset, limit) => adminListStaffActions(supabase, { ...request, limit, offset })))
        : await adminListStaffActions(supabase, request);
      setList(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Tasks could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [supabase, request, keysOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    void adminListUsers(supabase)
      .then((rows) => {
        if (!cancelled) setStaff(staffOptions(rows ?? [], whoami.user_id));
      })
      .catch(() => {
        if (!cancelled) setStaffNote("The staff list could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, whoami.user_id]);

  useEffect(() => {
    if (mode !== "page") return;
    let cancelled = false;
    void adminMyStaffPermissions(supabase)
      .then((next) => {
        if (!cancelled) setPermissions(next);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setPermissions(null);
        if (err instanceof StaffActionsError && err.message !== "You don't have permission to do that.") setTemplateNote(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, mode]);

  const people = useMemo(() => {
    if (!whoami.user_id || staff.some((person) => person.id === whoami.user_id)) return staff;
    const name = whoami.display_name?.trim() || "You";
    return [{ id: whoami.user_id, label: `${name} (you)` }, ...staff];
  }, [staff, whoami.display_name, whoami.user_id]);

  const manage = mode === "page" && permissionAllowed(permissions, "staff_actions.manage");

  const loadTemplates = useCallback(async () => {
    if (!manage) return;
    try {
      const next = await adminListStaffActionTemplates(supabase);
      setTemplates(next);
      setTemplateNote(null);
    } catch (err) {
      setTemplateNote(err instanceof Error ? err.message : "Recurring tasks could not be loaded.");
    }
  }, [supabase, manage]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  async function afterChange(work: () => Promise<unknown>) {
    try {
      await work();
      notifyStaffActionsChanged();
      await load();
      if (manage) await loadTemplates();
    } catch (err) {
      if (err instanceof StaffActionsError && (err.code === "P0002" || err.code === "55000")) {
        notifyStaffActionsChanged();
        await load();
      }
      throw err;
    }
  }

  const handlers: Handlers = {
    onSnooze: (actionId, choice) => afterChange(() => adminSnoozeStaffAction(supabase, actionId, choice)),
    onUnsnooze: (actionId) => afterChange(() => adminUnsnoozeStaffAction(supabase, actionId)),
    onReschedule: async (actionId, date) => {
      const built = rescheduleArgs(actionId, date);
      if ("error" in built) throw new StaffActionsError(built.error);
      await afterChange(() => adminRescheduleStaffAction(supabase, built.args));
    },
    onAssign: (actionId, userId) => afterChange(() => adminAssignStaffAction(supabase, actionId, userId)),
    onComplete: (actionId) => afterChange(() => adminCompleteStaffAction(supabase, actionId)),
    onDismiss: (actionId, reason) => afterChange(() => adminDismissStaffAction(supabase, actionId, reason)),
    onEdit: async (action, edit) => {
      const built = editActionArgs(action, edit);
      if ("error" in built) throw new StaffActionsError(built.error);
      await afterChange(() => adminUpdateStaffAction(supabase, built.args));
    },
  };

  const items = list?.items ?? [];
  const body = (
    <div className="grid min-w-0 gap-4">
      {mode === "page" ? (
        <StaffActionFilters
          query={query}
          keysOnly={keysOnly}
          onKeys={(on) => {
            setLimit(100);
            router.replace(tasksPageHref(search, on), { scroll: false });
          }}
          onChange={(next) => {
            setLimit(100);
            setQuery(next);
          }}
        />
      ) : (
        <p className="text-sm text-muted">
          Open tasks for this record. <Link className="text-copper underline" href="/admin/tasks">All tasks</Link>
        </p>
      )}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {staffNote ? <Notice>{staffNote}</Notice> : null}
      {loading && !list ? <p className="text-sm text-muted">Loading tasks…</p> : null}
      {!loading && items.length === 0 && !error ? (
        <p className="text-sm text-muted">{mode === "panel" ? "No open tasks." : keysOnly ? "No connection key tasks." : "No tasks to show."}</p>
      ) : null}
      <ul className="grid min-w-0 gap-3">
        {items.map((action) => (
          <li key={`${action.action_id}:${action.updated_at ?? ""}`}>
            <StaffActionCard action={action} staff={people} handlers={handlers} />
          </li>
        ))}
      </ul>
      {mode === "page" && keysOnly && list && items.length > 0 ? (
        <p className="text-sm text-muted">{items.length === 1 ? "1 connection key task." : `${items.length} connection key tasks.`}</p>
      ) : null}
      {mode === "page" && !keysOnly && list && list.total > items.length && limit < 500 ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted">Showing {items.length} of {list.total}.</p>
          <Button type="button" variant="secondary" onClick={() => setLimit(500)}>Show more</Button>
        </div>
      ) : null}
      {mode === "page" ? (
        <CreateActionForm
          staff={people}
          selfId={whoami.user_id}
          onCreate={async (draft) => {
            const issue = createActionIssue(draft);
            if (issue) throw new StaffActionsError(issue);
            await afterChange(() => adminCreateStaffAction(supabase, draft));
          }}
        />
      ) : null}
      {manage ? (
        <RecurringSection
          templates={templates}
          note={templateNote}
          staff={people}
          permissions={permissions}
          onSave={async (input) => {
            const issue = templateIssue(input, input.id == null);
            if (issue) throw new StaffActionsError(issue);
            await afterChange(() => adminSaveStaffActionTemplate(supabase, input));
          }}
        />
      ) : templateNote && mode === "page" ? <Notice>{templateNote}</Notice> : null}
    </div>
  );

  if (mode === "panel") {
    return (
      <section className="card grid min-w-0 gap-3 p-4" aria-label="Tasks">
        <h2 className="font-serif text-2xl">Tasks</h2>
        {body}
      </section>
    );
  }

  return (
    <AdminPage title="Tasks" description="Open tasks for ScoutDesk staff.">
      {body}
    </AdminPage>
  );
}

export function StaffActionFilters({
  query,
  onChange,
  keysOnly = false,
  onKeys = () => undefined,
}: {
  query: StaffActionQuery;
  onChange: (next: StaffActionQuery) => void;
  keysOnly?: boolean;
  onKeys?: (on: boolean) => void;
}) {
  function setScope(scope: StaffActionQuery["scope"]) {
    onChange({ ...query, scope });
  }
  function setStatus(status: StaffActionQuery["status"]) {
    onChange({ ...query, status });
  }
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Whose tasks">
        <FilterButton pressed={query.scope === "mine"} onClick={() => setScope("mine")}>Mine</FilterButton>
        <FilterButton pressed={query.scope === "visible"} onClick={() => setScope("visible")}>All</FilterButton>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Status">
        <FilterButton pressed={query.status === "open"} onClick={() => setStatus("open")}>Open</FilterButton>
        <FilterButton pressed={query.status === "snoozed"} onClick={() => setStatus("snoozed")}>Snoozed</FilterButton>
        <FilterButton pressed={query.status === "closed"} onClick={() => setStatus("closed")}>Done</FilterButton>
      </div>
      {query.status === "closed" ? <p className="text-sm text-muted">Completed and dismissed.</p> : null}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Kind">
        <FilterButton pressed={keysOnly} onClick={() => onKeys(!keysOnly)}>Connection keys</FilterButton>
      </div>
      <Field label="Source">
        <select
          className="select"
          aria-label="Source"
          value={query.source}
          onChange={(event) => onChange({ ...query, source: event.target.value as StaffActionSource | "" })}
        >
          <option value="">Any</option>
          <option value="system">System</option>
          <option value="manual">Manual</option>
          <option value="recurring">Recurring</option>
        </select>
      </Field>
    </div>
  );
}

function FilterButton({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: string }) {
  return (
    <button type="button" className={pressed ? "btn btn-primary min-h-11" : "btn btn-secondary min-h-11"} aria-pressed={pressed} onClick={onClick}>
      {children}
    </button>
  );
}

export function StaffActionCard({
  action,
  staff,
  handlers,
}: {
  action: StaffAction;
  staff: StaffOption[];
  handlers: Handlers;
}) {
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const path = safeAppPath(action.link_path);
  const detail = heldLeadsDetail(action.extra);
  const source = actionKeySourceView(action);
  const resolved = resolutionSentence(action);
  const open = showSnooze(action);

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (err) {
      setNote(err instanceof Error ? err.message : "That was not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="card grid min-w-0 gap-3 p-4" data-action-id={action.action_id}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className={cx("inline-flex min-h-8 items-center rounded-full px-2 text-xs font-semibold", priorityClass(action.priority))}>
          {plainLabel(action.priority)}
        </span>
        <span className="text-xs font-semibold uppercase tracking-wide text-muted">{plainLabel(action.source)}</span>
      </div>
      {path ? (
        <Link href={path} className="grid min-w-0 gap-1 hover:underline">
          <ItemText action={action} detail={detail} />
        </Link>
      ) : (
        <div className="grid min-w-0 gap-1">
          <ItemText action={action} detail={detail} />
        </div>
      )}
      <DueLine action={action} />
      <p className="text-sm">Assignee: {action.assignee_name || "Unassigned"}</p>
      {resolved ? <p className="min-w-0 text-sm [overflow-wrap:anywhere]">{resolved}</p> : null}
      <ActionKeySource action={action} source={source} />
      {action.kind === "company_no_ch_record" ? (
        <p className="text-sm">Reason: {noChReasonLabel(action.extra.ch_reason)}</p>
      ) : null}
      {open ? (
        <div className="flex min-w-0 flex-wrap gap-2">
          <SnoozeControl busy={busy} onSnooze={(choice) => run(() => handlers.onSnooze(action.action_id, choice))} />
          {action.effective_status === "snoozed" ? (
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void run(() => handlers.onUnsnooze(action.action_id))}>Unsnooze</Button>
          ) : null}
          <RescheduleControl busy={busy} due={londonDateInput(action.due_at)} onSave={(date) => run(() => handlers.onReschedule(action.action_id, date))} />
          <AssignControl
            busy={busy}
            staff={staff}
            assignee={action.assignee_user_id}
            onAssign={(userId) => run(() => handlers.onAssign(action.action_id, userId))}
          />
          {showComplete(action) ? (
            <Button type="button" disabled={busy} onClick={() => void run(() => handlers.onComplete(action.action_id))}>Complete</Button>
          ) : null}
          {showDismiss(action) ? (
            <DismissControl busy={busy} onDismiss={(reason) => run(() => handlers.onDismiss(action.action_id, reason))} />
          ) : null}
          {showEdit(action) ? (
            <EditControl action={action} busy={busy} onSave={(edit) => run(() => handlers.onEdit(action, edit))} />
          ) : null}
        </div>
      ) : null}
      {note ? <p className="min-w-0 text-sm text-danger [overflow-wrap:anywhere]">{note}</p> : null}
    </article>
  );
}

function ItemText({ action, detail }: { action: StaffAction; detail: string | null }) {
  return (
    <>
      <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{action.title}</span>
      {action.note?.trim() ? <span className="min-w-0 text-sm font-normal [overflow-wrap:anywhere]">{action.note}</span> : null}
      {detail ? <span className="text-sm font-normal">{detail}</span> : null}
    </>
  );
}

function DueLine({ action }: { action: StaffAction }) {
  if (action.effective_status === "snoozed" && action.snoozed_until) {
    return <p className="text-sm">Snoozed until {formatWhen(action.snoozed_until)}</p>;
  }
  const due = action.effective_due_at || action.due_at;
  if (!due) return null;
  return (
    <p className={action.overdue ? "text-sm text-danger" : "text-sm"}>
      {action.overdue ? `Overdue · ${formatDay(due)}` : `Due ${formatDay(due)}`}
    </p>
  );
}

function ActionKeySource({ action, source }: { action: StaffAction; source: ReturnType<typeof actionKeySourceView> }) {
  if (action.kind !== "connector_key_missing") return null;
  if (showKeySourceMissing(action) && !source?.href && (source?.steps.length ?? 0) === 0) {
    return <p className="text-sm text-muted">No source added yet</p>;
  }
  if (!source) return null;
  return (
    <div className="grid min-w-0 gap-1">
      {source.href ? (
        <>
          <p className="text-sm font-semibold">Where to get this key:</p>
          <a className="inline-flex min-h-11 min-w-0 items-center text-copper underline [overflow-wrap:anywhere]" href={source.href} target="_blank" rel="noopener noreferrer">{source.host}</a>
        </>
      ) : null}
      {source.steps.length > 0 ? (
        <ol className="grid min-w-0 list-decimal gap-1 pl-5 text-sm">
          {source.steps.map((step, index) => (
            <li key={`${index}-${step}`} className="min-w-0 [overflow-wrap:anywhere]">{step}</li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

function priorityClass(priority: string): string {
  if (priority === "urgent") return "bg-danger-bg text-danger";
  if (priority === "high") return "bg-warn-bg text-warn";
  if (priority === "low") return "bg-line text-muted";
  return "bg-sky text-ink";
}

function SnoozeControl({ busy, onSnooze }: { busy: boolean; onSnooze: (choice: { for?: string; until?: string }) => void }) {
  const [date, setDate] = useState("");
  const [issue, setIssue] = useState<string | null>(null);
  function pick(event: FormEvent) {
    event.preventDefault();
    const problem = snoozeUntilIssue(date);
    setIssue(problem);
    if (problem) return;
    const until = londonCivilTimestamp(date, 23, 59);
    if (!until) {
      setIssue("Choose a date.");
      return;
    }
    onSnooze({ until });
  }
  return (
    <details className="min-w-0">
      <summary className="btn btn-secondary min-h-11 cursor-pointer list-none">Snooze</summary>
      <div className="mt-2 grid min-w-0 gap-2">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => onSnooze({ for: snoozeFor("1 day") })}>1 day</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => onSnooze({ for: snoozeFor("3 days") })}>3 days</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => onSnooze({ for: snoozeFor("7 days") })}>Next week</Button>
        </div>
        <form className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={pick}>
          <Field label="Pick a date">
            <input className="input" type="date" value={date} onChange={(event) => setDate(event.target.value)} aria-label="Pick a date" />
          </Field>
          <Button type="submit" variant="secondary" disabled={busy}>Snooze until this date</Button>
        </form>
        {issue ? <p className="text-sm text-danger">{issue}</p> : null}
      </div>
    </details>
  );
}

function RescheduleControl({ busy, due, onSave }: { busy: boolean; due: string; onSave: (date: string) => void }) {
  const [date, setDate] = useState(due);
  return (
    <details className="min-w-0">
      <summary className="btn btn-secondary min-h-11 cursor-pointer list-none">Reschedule</summary>
      <form
        className="mt-2 flex min-w-0 flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(date);
        }}
      >
        <Field label="Due date">
          <input className="input" type="date" value={date} onChange={(event) => setDate(event.target.value)} aria-label="Due date" />
        </Field>
        <Button type="submit" variant="secondary" disabled={busy}>Save date</Button>
      </form>
    </details>
  );
}

function AssignControl({
  busy,
  staff,
  assignee,
  onAssign,
}: {
  busy: boolean;
  staff: StaffOption[];
  assignee: string | null;
  onAssign: (userId: string | null) => void;
}) {
  const [userId, setUserId] = useState(assignee ?? "");
  return (
    <details className="min-w-0">
      <summary className="btn btn-secondary min-h-11 cursor-pointer list-none">Assign</summary>
      <form
        className="mt-2 flex min-w-0 flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          onAssign(userId || null);
        }}
      >
        <Field label="Staff member">
          <select className="select" aria-label="Staff member" value={userId} onChange={(event) => setUserId(event.target.value)}>
            <option value="">Unassigned</option>
            {staff.map((person) => (
              <option key={person.id} value={person.id}>{person.label}</option>
            ))}
          </select>
        </Field>
        <Button type="submit" variant="secondary" disabled={busy}>{userId ? "Assign" : "Unassign"}</Button>
      </form>
    </details>
  );
}

function DismissControl({ busy, onDismiss }: { busy: boolean; onDismiss: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  const [issue, setIssue] = useState<string | null>(null);
  return (
    <details className="min-w-0">
      <summary className="btn btn-secondary min-h-11 cursor-pointer list-none">Dismiss</summary>
      <form
        className="mt-2 grid min-w-0 gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const problem = dismissIssue(reason);
          setIssue(problem);
          if (problem) return;
          onDismiss(reason.trim());
        }}
      >
        <Field label="Reason" error={issue}>
          <textarea className="textarea" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} aria-label="Reason" />
        </Field>
        <Button type="submit" variant="danger" disabled={busy}>Dismiss</Button>
      </form>
    </details>
  );
}

function EditControl({ action, busy, onSave }: { action: StaffAction; busy: boolean; onSave: (edit: StaffActionEdit) => void }) {
  const [title, setTitle] = useState(action.title);
  const [note, setNote] = useState(action.note ?? "");
  const [due, setDue] = useState(londonDateInput(action.due_at));
  const [clearDue, setClearDue] = useState(false);
  const [priority, setPriority] = useState(action.priority);
  return (
    <details className="min-w-0 basis-full">
      <summary className="btn btn-secondary min-h-11 cursor-pointer list-none">Edit</summary>
      <form
        className="mt-2 grid min-w-0 gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          onSave({ title, note, due, clearDue, priority });
        }}
      >
        <Field label="Title">
          <input className="input" value={title} onChange={(event) => setTitle(event.target.value)} aria-label="Title" />
        </Field>
        <Field label="Note">
          <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} aria-label="Note" />
        </Field>
        <Field label="Due">
          <input className="input" type="date" value={due} onChange={(event) => setDue(event.target.value)} aria-label="Due" disabled={clearDue} />
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={clearDue} onChange={(event) => setClearDue(event.target.checked)} />
          Remove the due date
        </label>
        <PriorityField value={priority} onChange={setPriority} />
        <Button type="submit" disabled={busy}>Save</Button>
      </form>
    </details>
  );
}

function PriorityField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Field label="Priority">
      <select className="select" aria-label="Priority" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="low">Low</option>
        <option value="normal">Normal</option>
        <option value="high">High</option>
        <option value="urgent">Urgent</option>
      </select>
    </Field>
  );
}

function CreateActionForm({
  staff,
  selfId,
  onCreate,
}: {
  staff: StaffOption[];
  selfId: string;
  onCreate: (draft: StaffActionDraft) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState("normal");
  const [assignee, setAssignee] = useState(selfId);
  const [link, setLink] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const draft = { title, note, due, priority, assignee, link };
    const issue = createActionIssue(draft) ?? (link.trim() ? linkIssue(link) : null);
    if (issue) {
      setError(issue);
      setMessage(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onCreate(draft);
      setTitle("");
      setNote("");
      setDue("");
      setLink("");
      setMessage("Task added.");
    } catch (err) {
      setMessage(null);
      setError(err instanceof Error ? err.message : "That task was not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card grid min-w-0 gap-3 p-4" onSubmit={(event) => void submit(event)} aria-label="New task">
      <h2 className="font-serif text-2xl">New task</h2>
      <Field label="Title">
        <input className="input" value={title} onChange={(event) => setTitle(event.target.value)} aria-label="Title" />
      </Field>
      <Field label="Note">
        <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} aria-label="Note" />
      </Field>
      <Field label="Due">
        <input className="input" type="date" value={due} onChange={(event) => setDue(event.target.value)} aria-label="Due" />
      </Field>
      <PriorityField value={priority} onChange={setPriority} />
      <Field label="Assignee">
        <select className="select" aria-label="Assignee" value={assignee} onChange={(event) => setAssignee(event.target.value)}>
          <option value="">Unassigned</option>
          {staff.map((person) => (
            <option key={person.id} value={person.id}>{person.label}</option>
          ))}
        </select>
      </Field>
      <Field label="Link" hint="Optional. A page inside ScoutDesk, starting with /.">
        <input className="input" value={link} onChange={(event) => setLink(event.target.value)} aria-label="Link" placeholder="/admin/leads/…" spellCheck={false} />
      </Field>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {message ? <Notice tone="good">{message}</Notice> : null}
      <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Create task"}</Button>
    </form>
  );
}

function RecurringSection({
  templates,
  note,
  staff,
  permissions,
  onSave,
}: {
  templates: StaffActionTemplate[];
  note: string | null;
  staff: StaffOption[];
  permissions: StaffPermissions | null;
  onSave: (input: StaffActionTemplateInput) => Promise<void>;
}) {
  const [editing, setEditing] = useState<StaffActionTemplateInput | null>(null);
  return (
    <section className="grid min-w-0 gap-3" aria-label="Recurring">
      <h2 className="font-serif text-2xl">Recurring</h2>
      <p className="text-sm text-muted">A repeating task. Switching one off stops new occurrences. An open one stays until someone closes it.</p>
      {note ? <Notice tone="danger">{note}</Notice> : null}
      {templates.length === 0 ? <p className="text-sm text-muted">No recurring tasks yet.</p> : null}
      <ul className="grid min-w-0 gap-2">
        {templates.map((template) => (
          <li key={template.id} className="card grid min-w-0 gap-1 p-3">
            <p className="min-w-0 font-semibold [overflow-wrap:anywhere]">{template.title}</p>
            <p className="text-sm text-muted">{scheduleSentence(template)} · {template.is_active ? "Active" : "Inactive"}</p>
            <p className="text-sm">Next due {formatWhen(template.next_due_at)}</p>
            {template.open_occurrence_id ? <p className="text-sm">An occurrence is open.</p> : null}
            <Button type="button" variant="secondary" onClick={() => setEditing(templateFromRow(template))}>Edit</Button>
          </li>
        ))}
      </ul>
      {editing ? (
        <TemplateForm
          initial={editing}
          staff={staff}
          permissions={permissions}
          onCancel={() => setEditing(null)}
          onSave={async (input) => {
            await onSave(input);
            setEditing(null);
          }}
        />
      ) : (
        <Button type="button" variant="secondary" onClick={() => setEditing(blankTemplate())}>New recurring task</Button>
      )}
    </section>
  );
}

function TemplateForm({
  initial,
  staff,
  permissions,
  onSave,
  onCancel,
}: {
  initial: StaffActionTemplateInput;
  staff: StaffOption[];
  permissions: StaffPermissions | null;
  onSave: (input: StaffActionTemplateInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [input, setInput] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const creating = initial.id == null;
  const permissionsForSelect = permissionChoices(permissions, input.requiredPermission);
  const entityTypes = input.entityType && !ENTITY_TYPES.includes(input.entityType) ? [input.entityType, ...ENTITY_TYPES] : ENTITY_TYPES;

  function patch(partial: Partial<StaffActionTemplateInput>) {
    setInput((current) => ({ ...current, ...partial }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const issue = templateIssue(input, creating);
    if (issue) {
      setError(issue);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(input);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That recurring task was not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card grid min-w-0 gap-3 p-4" onSubmit={(event) => void submit(event)} aria-label={creating ? "New recurring task" : "Edit recurring task"}>
      <h3 className="font-serif text-xl">{creating ? "New recurring task" : "Edit recurring task"}</h3>
      <Field label="Code" hint="Lower case, with underscores.">
        <input className="input" value={input.code} onChange={(event) => patch({ code: event.target.value })} aria-label="Code" spellCheck={false} autoCapitalize="none" />
      </Field>
      <Field label="Title">
        <input className="input" value={input.title} onChange={(event) => patch({ title: event.target.value })} aria-label="Recurring title" />
      </Field>
      <Field label="Note">
        <textarea className="textarea" value={input.note} onChange={(event) => patch({ note: event.target.value })} aria-label="Recurring note" />
      </Field>
      <Field label="Schedule">
        <select className="select" aria-label="Schedule" value={input.scheduleKind} onChange={(event) => patch({ scheduleKind: event.target.value === "cron" ? "cron" : "interval" })}>
          <option value="interval">Every</option>
          <option value="cron">Cron</option>
        </select>
      </Field>
      {input.scheduleKind === "interval" ? (
        <Field label="Every" hint="At least 1 hour, such as 1 week or 6 hours.">
          <input className="input" value={input.every} onChange={(event) => patch({ every: event.target.value })} aria-label="Every" />
        </Field>
      ) : (
        <Field label="Cron" hint="Five fields: minute, hour, day of month, month, day of week. 0 and 7 are Sunday.">
          <input className="input" value={input.cronExpr} onChange={(event) => patch({ cronExpr: event.target.value })} aria-label="Cron" spellCheck={false} />
        </Field>
      )}
      <Field label="Time zone">
        <input className="input" value={input.tz} onChange={(event) => patch({ tz: event.target.value })} aria-label="Time zone" />
      </Field>
      <Field label="When the next one starts">
        <select className="select" aria-label="When the next one starts" value={input.spawnMode} onChange={(event) => patch({ spawnMode: event.target.value === "at_next_due" ? "at_next_due" : "after_completion" })}>
          <option value="after_completion">After it is completed or dismissed</option>
          <option value="at_next_due">On a fixed rhythm</option>
        </select>
      </Field>
      <Field label="First due">
        <input className="input" type="date" value={input.firstDue} onChange={(event) => patch({ firstDue: event.target.value })} aria-label="First due" />
      </Field>
      <PriorityField value={input.priority} onChange={(priority) => patch({ priority })} />
      <Field label="Assignee">
        <select className="select" aria-label="Recurring assignee" value={input.assignee} onChange={(event) => patch({ assignee: event.target.value })}>
          <option value="">Unassigned</option>
          {staff.map((person) => (
            <option key={person.id} value={person.id}>{person.label}</option>
          ))}
        </select>
      </Field>
      <Field label="Permission">
        <select className="select" aria-label="Permission" value={input.requiredPermission} onChange={(event) => patch({ requiredPermission: event.target.value })}>
          <option value="">Anyone</option>
          {permissionsForSelect.map((item) => (
            <option key={item.id} value={item.id}>{item.label}</option>
          ))}
        </select>
      </Field>
      <Field label="Link">
        <input className="input" value={input.link} onChange={(event) => patch({ link: event.target.value })} aria-label="Recurring link" spellCheck={false} />
      </Field>
      <Field label="Record type">
        <select className="select" aria-label="Record type" value={input.entityType} onChange={(event) => patch({ entityType: event.target.value })}>
          <option value="">None</option>
          {entityTypes.map((type) => (
            <option key={type} value={type}>{plainLabel(type)}</option>
          ))}
        </select>
      </Field>
      <Field label="Record">
        <input className="input" value={input.entityId} onChange={(event) => patch({ entityId: event.target.value })} aria-label="Record" spellCheck={false} />
      </Field>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={input.isActive} onChange={(event) => patch({ isActive: event.target.checked })} />
        Create new occurrences
      </label>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save recurring task"}</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function permissionChoices(permissions: StaffPermissions | null, current: string): StaffOption[] {
  const options = (permissions?.permissions ?? [])
    .filter((item) => item.allowed)
    .map((item) => ({ id: item.permission, label: item.label || item.permission }));
  if (current && !options.some((item) => item.id === current)) options.push({ id: current, label: current });
  return options;
}
