import { friendlyAdminMessage } from "@/lib/admin/access";
import { keySourceHost, keySourceHttps } from "@/lib/admin/connector-keys";

/** How often the staff menu badge asks for a fresh count. */
export const STAFF_ACTION_BADGE_MS = 60_000;

/** Fired after a staff member changes an action, so the badge can refresh at once. */
export const STAFF_ACTIONS_CHANGED = "scoutdesk-staff-actions";

export const STAFF_ACTION_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const STAFF_ACTION_SOURCES = ["system", "manual", "recurring"] as const;

export type StaffActionPriority = (typeof STAFF_ACTION_PRIORITIES)[number];
export type StaffActionSource = (typeof STAFF_ACTION_SOURCES)[number];
export type StaffActionScope = "mine" | "visible";
export type StaffActionStatusFilter = "open" | "snoozed" | "closed";

export type StaffActionQuery = {
  scope: StaffActionScope;
  status: StaffActionStatusFilter;
  source: StaffActionSource | "";
  entityType?: string | null;
  entityId?: string | null;
  limit?: number;
  offset?: number;
};

export type StaffActionKeySource = {
  url: string;
  steps_list: string[];
};

export type StaffActionConnector = {
  code: string;
  name: string;
  connection_status: string;
};

/** Kind-specific fields the page renders. Anything else stays off the screen. */
export type StaffActionExtra = {
  held_leads: number | null;
  label: string | null;
  connectors: StaffActionConnector[];
  key_source: StaffActionKeySource | null;
  key_source_missing: boolean;
  ch_reason: string | null;
};

export type StaffAction = {
  action_id: string;
  source: string;
  kind: string;
  title: string;
  note: string | null;
  status: string;
  effective_status: string;
  priority: string;
  due_at: string | null;
  snoozed_until: string | null;
  effective_due_at: string | null;
  overdue: boolean;
  done_at: string | null;
  resolved_at: string | null;
  resolved_reason: string | null;
  resolution_note: string | null;
  resolved_by_name: string | null;
  link_path: string | null;
  extra: StaffActionExtra;
  required_permission: string | null;
  entity_type: string | null;
  entity_id: string | null;
  assignee_user_id: string | null;
  assignee_name: string | null;
  is_mine: boolean;
  created_by_name: string | null;
  template_id: string | null;
  can_complete: boolean;
  can_dismiss: boolean;
  can_edit: boolean;
  created_at: string | null;
  updated_at: string | null;
};

export type StaffActionList = {
  items: StaffAction[];
  total: number;
  status: string;
  scope: string;
  limit: number;
  offset: number;
  checked_at: string | null;
};

export type StaffActionCount = {
  badge: number;
  open: number;
  mine: number;
  unassigned: number;
  overdue: number;
  snoozed: number;
  checked_at: string | null;
};

export type StaffPermission = {
  permission: string;
  label: string;
  description: string;
  allowed: boolean;
};

export type StaffPermissions = {
  role: string;
  user_id: string;
  permissions: StaffPermission[];
};

export type StaffActionTemplate = {
  id: string;
  code: string;
  title: string;
  note: string | null;
  schedule_kind: string;
  every: string | null;
  cron_expr: string | null;
  tz: string;
  spawn_mode: string;
  first_due_at: string | null;
  priority: string;
  assignee_user_id: string | null;
  assignee_name: string | null;
  required_permission: string | null;
  link_path: string | null;
  entity_type: string | null;
  entity_id: string | null;
  extra: Record<string, unknown> | null;
  is_active: boolean;
  next_due_at: string | null;
  last_spawned_at: string | null;
  open_occurrence_id: string | null;
};

export type StaffChoice = {
  user_id: string | null;
  name: string | null;
  email: string | null;
  type: string | null;
  status: string | null;
};

export type StaffOption = {
  id: string;
  label: string;
};

export class StaffActionsError extends Error {
  code: string | null;
  hint: string | null;
  constructor(message: string, code?: string | null, hint?: string | null) {
    super(message);
    this.name = "StaffActionsError";
    this.code = code ?? null;
    this.hint = hint ?? null;
  }
}

const HINTS: Record<string, string> = {
  already_closed: "This task is already closed.",
  system_item: "A system task cannot be edited.",
  system_item_auto_clears: "This task clears itself when the problem is fixed. You can dismiss it with a reason.",
  not_snoozed: "This task is not snoozed.",
};

const LABELS: Record<string, string> = {
  system: "System",
  manual: "Manual",
  recurring: "Recurring",
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
  open: "Open",
  snoozed: "Snoozed",
  done: "Done",
  dismissed: "Dismissed",
  connector_key_missing: "Key missing",
  company_no_ch_record: "No Companies House record",
};

export function notifyStaffActionsChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(STAFF_ACTIONS_CHANGED));
}

export function plainLabel(value: string): string {
  return LABELS[value] ?? value.replaceAll("_", " ");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown): string | null {
  const trimmed = text(value);
  return trimmed || null;
}

function flag(value: unknown): boolean {
  return value === true;
}

function whole(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : null;
}

function countOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

/** A portal path. Protocol-relative and off-site addresses are refused. */
export function safeAppPath(path: string | null | undefined): string | null {
  if (!path) return null;
  const value = path.trim();
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  if (value.includes("://") || value.includes("\\") || /\s/.test(value)) return null;
  return value;
}

export function connectorCardId(code: string): string {
  return `connector-${code}`;
}

/** `?tab=keys&connector=<code>` opens the Keys tab on that card. `requests` still opens Build requests. */
export function connectorKeysQuery(tab: string | null | undefined, connector: string | null | undefined): {
  tab: "Keys" | "Build requests" | null;
  connector: string | null;
} {
  const raw = text(tab).toLowerCase().replace(/[_-]+/g, " ");
  const code = text(connector);
  const safe = /^[a-z0-9_]+$/i.test(code) ? code : "";
  if (raw === "requests" || raw === "build requests") return { tab: "Build requests", connector: null };
  const keys = raw === "keys";
  return { tab: keys ? "Keys" : null, connector: keys && safe ? safe : null };
}

/**
 * Connection-key tasks. The list call has no kind argument, so the page
 * filters after it has loaded every row. Live only raises connector_key_missing.
 * A later connector_key_ kind, such as an expiring key, is included too.
 */
export function isConnectionKeyTask(kind: string): boolean {
  return kind.startsWith("connector_key_");
}

export function connectionKeyList(list: StaffActionList): StaffActionList {
  const items = list.items.filter((item) => isConnectionKeyTask(item.kind));
  return { ...list, items, total: items.length, offset: 0 };
}

/** Read every page. The engine returns at most 500 rows at a time. */
export async function gatherStaffActions(
  loadPage: (offset: number, limit: number) => Promise<StaffActionList>,
): Promise<StaffActionList> {
  const first = await loadPage(0, 500);
  const items = [...first.items];
  let offset = items.length;
  while (offset < first.total) {
    const page = await loadPage(offset, 500);
    if (page.items.length === 0) break;
    items.push(...page.items);
    const next = offset + page.items.length;
    if (next <= offset) break;
    offset = next;
  }
  return { ...first, items, offset: 0 };
}

/** `?type=keys` is the connection-key filter. Other query values stay put. */
export function tasksPageHref(search: string, keys: boolean): string {
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  if (keys) params.set("type", "keys");
  else params.delete("type");
  const text = params.toString();
  return text ? `/admin/tasks?${text}` : "/admin/tasks";
}

/** Old /admin/actions links, including the query string. */
export function actionsRedirectHref(search: string): string {
  const text = new URLSearchParams(search.replace(/^\?/, "")).toString();
  return text ? `/admin/tasks?${text}` : "/admin/tasks";
}

export function cardsInView<T extends { connector_code: string }>(visible: T[], all: T[], focus: string | null): T[] {
  if (!focus || visible.some((card) => card.connector_code === focus)) return visible;
  const card = all.find((item) => item.connector_code === focus);
  return card ? [card, ...visible] : visible;
}

/**
 * A calendar day in Europe/London, as a UTC instant.
 * Due dates use 17:00. A snooze date uses 23:59 so the chosen day stays covered.
 */
export function londonCivilTimestamp(date: string, hour: number, minute: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [year, month, day] = date.split("-").map(Number);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(guess);
  const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const shown = Date.UTC(read("year"), read("month") - 1, read("day"), read("hour"), read("minute"));
  if (Number.isNaN(shown)) return null;
  const instant = new Date(guess.getTime() - (shown - guess.getTime()));
  const check = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
  if (check !== date) return null;
  return instant.toISOString();
}

export function londonDateInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function staffActionListArgs(query: StaffActionQuery): Record<string, unknown> {
  const args: Record<string, unknown> = {
    p_status: query.status,
    p_scope: query.scope,
    p_limit: query.limit ?? 100,
    p_offset: query.offset ?? 0,
  };
  if (query.source) args.p_source = query.source;
  if (query.entityType && query.entityId) {
    args.p_entity_type = query.entityType;
    args.p_entity_id = query.entityId;
  }
  return args;
}

export function defaultStaffActionQuery(): StaffActionQuery {
  return { scope: "visible", status: "open", source: "" };
}

function parseConnectors(value: unknown): StaffActionConnector[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const row = asRecord(item);
    const code = text(row?.code);
    if (!code) return [];
    return [{ code, name: text(row?.name), connection_status: text(row?.connection_status) }];
  });
}

function parseKeySource(value: unknown): StaffActionKeySource | null {
  const row = asRecord(value);
  if (!row) return null;
  const url = text(row.url);
  const steps = Array.isArray(row.steps_list)
    ? row.steps_list.flatMap((item) => (typeof item === "string" && item.trim() ? [item.trim()] : []))
    : [];
  if (!url && steps.length === 0) return null;
  return { url, steps_list: steps };
}

export function parseStaffActionExtra(value: unknown): StaffActionExtra {
  const row = asRecord(value);
  return {
    held_leads: whole(row?.held_leads),
    label: optionalText(row?.label),
    connectors: parseConnectors(row?.connectors),
    key_source: parseKeySource(row?.key_source),
    key_source_missing: flag(row?.key_source_missing),
    ch_reason: optionalText(row?.reason),
  };
}

export function parseStaffAction(value: unknown): StaffAction | null {
  const row = asRecord(value);
  const actionId = text(row?.action_id);
  const title = typeof row?.title === "string" ? row.title : "";
  if (!actionId || !title.trim()) return null;
  return {
    action_id: actionId,
    source: text(row?.source) || "manual",
    kind: text(row?.kind),
    title,
    note: typeof row?.note === "string" ? row.note : null,
    status: text(row?.status) || "open",
    effective_status: text(row?.effective_status) || text(row?.status) || "open",
    priority: text(row?.priority) || "normal",
    due_at: optionalText(row?.due_at),
    snoozed_until: optionalText(row?.snoozed_until),
    effective_due_at: optionalText(row?.effective_due_at),
    overdue: flag(row?.overdue),
    done_at: optionalText(row?.done_at),
    resolved_at: optionalText(row?.resolved_at),
    resolved_reason: optionalText(row?.resolved_reason),
    resolution_note: typeof row?.resolution_note === "string" ? row.resolution_note : null,
    resolved_by_name: optionalText(row?.resolved_by_name),
    link_path: optionalText(row?.link_path),
    extra: parseStaffActionExtra(row?.extra),
    required_permission: optionalText(row?.required_permission),
    entity_type: optionalText(row?.entity_type),
    entity_id: optionalText(row?.entity_id),
    assignee_user_id: optionalText(row?.assignee_user_id),
    assignee_name: optionalText(row?.assignee_name),
    is_mine: flag(row?.is_mine),
    created_by_name: optionalText(row?.created_by_name),
    template_id: optionalText(row?.template_id),
    can_complete: flag(row?.can_complete),
    can_dismiss: flag(row?.can_dismiss),
    can_edit: flag(row?.can_edit),
    created_at: optionalText(row?.created_at),
    updated_at: optionalText(row?.updated_at),
  };
}

export function parseStaffActionList(value: unknown): StaffActionList {
  const row = asRecord(value);
  const items = Array.isArray(row?.items) ? row.items.flatMap((item) => {
    const action = parseStaffAction(item);
    return action ? [action] : [];
  }) : [];
  return {
    items,
    total: countOf(row?.total),
    status: text(row?.status),
    scope: text(row?.scope),
    limit: countOf(row?.limit),
    offset: countOf(row?.offset),
    checked_at: optionalText(row?.checked_at),
  };
}

export function parseStaffActionCount(value: unknown): StaffActionCount {
  const row = asRecord(value);
  return {
    badge: countOf(row?.badge),
    open: countOf(row?.open),
    mine: countOf(row?.mine),
    unassigned: countOf(row?.unassigned),
    overdue: countOf(row?.overdue),
    snoozed: countOf(row?.snoozed),
    checked_at: optionalText(row?.checked_at),
  };
}

export function parseStaffPermissions(value: unknown): StaffPermissions {
  const row = asRecord(value);
  const permissions = Array.isArray(row?.permissions) ? row.permissions.flatMap((item) => {
    const permission = asRecord(item);
    const name = text(permission?.permission);
    if (!name) return [];
    return [{
      permission: name,
      label: text(permission?.label) || name,
      description: text(permission?.description),
      allowed: flag(permission?.allowed),
    }];
  }) : [];
  return {
    role: text(row?.role),
    user_id: text(row?.user_id),
    permissions,
  };
}

export function permissionAllowed(permissions: StaffPermissions | null, name: string): boolean {
  return permissions?.permissions.some((item) => item.permission === name && item.allowed) === true;
}

function parseExtraObject(value: unknown): Record<string, unknown> | null {
  const row = asRecord(value);
  return row ? { ...row } : null;
}

export function parseStaffActionTemplate(value: unknown): StaffActionTemplate | null {
  const row = asRecord(value);
  const id = text(row?.template_id) || text(row?.id);
  const title = typeof row?.title === "string" ? row.title : "";
  if (!id || !title.trim()) return null;
  return {
    id,
    code: text(row?.code),
    title,
    note: typeof row?.note === "string" ? row.note : null,
    schedule_kind: text(row?.schedule_kind) || "interval",
    every: optionalText(row?.every),
    cron_expr: optionalText(row?.cron_expr),
    tz: text(row?.tz) || "Europe/London",
    spawn_mode: text(row?.spawn_mode) || "after_completion",
    first_due_at: optionalText(row?.first_due_at),
    priority: text(row?.priority) || "normal",
    assignee_user_id: optionalText(row?.assignee_user_id),
    assignee_name: optionalText(row?.assignee_name),
    required_permission: optionalText(row?.required_permission),
    link_path: optionalText(row?.link_path),
    entity_type: optionalText(row?.entity_type),
    entity_id: optionalText(row?.entity_id),
    extra: parseExtraObject(row?.extra),
    is_active: row?.is_active !== false,
    next_due_at: optionalText(row?.next_due_at),
    last_spawned_at: optionalText(row?.last_spawned_at),
    open_occurrence_id: optionalText(row?.open_occurrence_id),
  };
}

export function parseStaffActionTemplates(value: unknown): StaffActionTemplate[] {
  const row = asRecord(value);
  const list = Array.isArray(row?.templates) ? row.templates : [];
  return list.flatMap((item) => {
    const template = parseStaffActionTemplate(item);
    return template ? [template] : [];
  });
}

/** Active staff only. Client users are not assignees. */
export function staffOptions(rows: StaffChoice[], selfId: string | null): StaffOption[] {
  const options: StaffOption[] = [];
  for (const row of rows) {
    if (row.type !== "staff" || !row.user_id) continue;
    if (row.status === "inactive" || row.status === "revoked") continue;
    const name = row.name?.trim() || row.email?.trim() || "Staff member";
    options.push({ id: row.user_id, label: row.user_id === selfId ? `${name} (you)` : name });
  }
  options.sort((a, b) => a.label.localeCompare(b.label, "en-GB"));
  return options;
}

export function heldLeadsDetail(extra: StaffActionExtra): string | null {
  if (extra.held_leads == null) return null;
  if (extra.held_leads === 1) return "1 lead waiting";
  return `${extra.held_leads} leads waiting`;
}

export type ActionLinkSource = {
  href: string;
  host: string;
  steps: string[];
};

/** The same https link and numbered steps the key card shows. */
export function actionKeySourceView(action: StaffAction): ActionLinkSource | null {
  if (action.kind !== "connector_key_missing" || !action.extra.key_source) return null;
  const href = keySourceHttps(action.extra.key_source.url);
  const host = href ? keySourceHost(href) : null;
  const steps = action.extra.key_source.steps_list;
  if (!href || !host) return steps.length > 0 ? { href: "", host: "", steps } : null;
  return { href, host, steps };
}

export function showKeySourceMissing(action: StaffAction): boolean {
  return action.kind === "connector_key_missing" && action.extra.key_source_missing && !actionKeySourceView(action)?.href;
}

function isOpenish(status: string): boolean {
  return status === "open" || status === "snoozed";
}

/** System items clear themselves. Complete is never offered for them. */
export function showComplete(action: Pick<StaffAction, "source" | "can_complete" | "effective_status">): boolean {
  if (action.source === "system" || !action.can_complete) return false;
  return isOpenish(action.effective_status);
}

export function showDismiss(action: Pick<StaffAction, "source" | "can_dismiss" | "effective_status">): boolean {
  if (!isOpenish(action.effective_status)) return false;
  if (action.source === "system") return true;
  return action.can_dismiss;
}

export function showEdit(action: Pick<StaffAction, "can_edit" | "effective_status">): boolean {
  return action.can_edit && isOpenish(action.effective_status);
}

export function showSnooze(action: Pick<StaffAction, "effective_status">): boolean {
  return isOpenish(action.effective_status);
}

export function resolutionSentence(action: Pick<StaffAction, "effective_status" | "resolved_reason" | "resolution_note">): string | null {
  if (action.effective_status !== "done" && action.effective_status !== "dismissed") return null;
  const note = action.resolution_note?.trim() || "";
  if (action.resolved_reason === "condition_cleared") return "Cleared when the problem was fixed.";
  if (action.resolved_reason === "completed") return note ? `Completed. ${note}` : "Completed.";
  if (action.resolved_reason === "dismissed") return note ? `Dismissed. ${note}` : "Dismissed.";
  return null;
}

export function dismissIssue(reason: string): string | null {
  const value = reason.trim();
  if (value.length < 3 || value.length > 500) return "Give a reason of 3 to 500 characters.";
  return null;
}

export function linkIssue(path: string): string | null {
  const value = path.trim();
  if (!value) return null;
  if (!safeAppPath(value)) return "The link must be a page inside ScoutDesk, starting with /.";
  return null;
}

export function snoozeFor(choice: "1 day" | "3 days" | "7 days"): string {
  return choice;
}

export function snoozeUntilIssue(date: string, now = new Date()): string | null {
  const until = londonCivilTimestamp(date, 23, 59);
  if (!until) return "Choose a date.";
  if (new Date(until).getTime() <= now.getTime()) return "Choose a date in the future.";
  return null;
}

export type StaffActionDraft = {
  title: string;
  note: string;
  due: string;
  priority: string;
  assignee: string;
  link: string;
};

export function createActionIssue(draft: StaffActionDraft): string | null {
  if (!draft.title.trim()) return "Add a title.";
  if (!STAFF_ACTION_PRIORITIES.includes(draft.priority as StaffActionPriority)) return "Choose a priority.";
  if (draft.due && !londonCivilTimestamp(draft.due, 17, 0)) return "Choose a due date.";
  return linkIssue(draft.link);
}

export function createActionArgs(draft: StaffActionDraft): Record<string, unknown> {
  const args: Record<string, unknown> = {
    p_title: draft.title.trim(),
    p_priority: draft.priority,
  };
  const note = draft.note.trim();
  if (note) args.p_note = note;
  if (draft.due) {
    const due = londonCivilTimestamp(draft.due, 17, 0);
    if (due) args.p_due_at = due;
  }
  if (draft.assignee) args.p_assignee_user_id = draft.assignee;
  const link = safeAppPath(draft.link);
  if (link) args.p_link_path = link;
  return args;
}

export type StaffActionEdit = {
  title: string;
  note: string;
  due: string;
  clearDue: boolean;
  priority: string;
};

export function editActionArgs(action: StaffAction, edit: StaffActionEdit): { error: string } | { args: Record<string, unknown> } {
  const title = edit.title.trim();
  if (!title) return { error: "Add a title." };
  if (!STAFF_ACTION_PRIORITIES.includes(edit.priority as StaffActionPriority)) return { error: "Choose a priority." };
  const args: Record<string, unknown> = { p_id: action.action_id };
  if (title !== action.title) args.p_title = title;
  const note = edit.note.trim();
  if (note !== (action.note ?? "").trim()) args.p_note = note;
  if (edit.priority !== action.priority) args.p_priority = edit.priority;
  if (edit.clearDue) args.p_clear_due = true;
  else if (edit.due && edit.due !== londonDateInput(action.due_at)) {
    const due = londonCivilTimestamp(edit.due, 17, 0);
    if (!due) return { error: "Choose a due date." };
    args.p_due_at = due;
  }
  if (Object.keys(args).length === 1) return { error: "Change something before saving." };
  return { args };
}

export function assignArgs(actionId: string, userId: string | null): Record<string, unknown> {
  return { p_id: actionId, p_user_id: userId };
}

export function snoozeArgs(actionId: string, choice: { for?: string; until?: string }): Record<string, unknown> {
  if (choice.until) return { p_id: actionId, p_until: choice.until };
  return { p_id: actionId, p_for: choice.for };
}

export function rescheduleArgs(actionId: string, date: string): { error: string } | { args: Record<string, unknown> } {
  const due = londonCivilTimestamp(date, 17, 0);
  if (!due) return { error: "Choose a due date." };
  return { args: { p_id: actionId, p_due_at: due } };
}

const TEMPLATE_FIELDS = [
  "p_id",
  "p_code",
  "p_title",
  "p_note",
  "p_schedule_kind",
  "p_every",
  "p_cron_expr",
  "p_tz",
  "p_spawn_mode",
  "p_first_due_at",
  "p_priority",
  "p_assignee_user_id",
  "p_required_permission",
  "p_link_path",
  "p_entity_type",
  "p_entity_id",
  "p_extra",
  "p_is_active",
] as const;

export type StaffActionTemplateInput = {
  id: string | null;
  code: string;
  title: string;
  note: string;
  scheduleKind: "interval" | "cron";
  every: string;
  cronExpr: string;
  tz: string;
  spawnMode: "after_completion" | "at_next_due";
  firstDue: string;
  priority: string;
  assignee: string;
  requiredPermission: string;
  link: string;
  entityType: string;
  entityId: string;
  extra: Record<string, unknown> | null;
  isActive: boolean;
};

export function intervalIssue(value: string): string | null {
  const match = /^(\d+)\s+(hour|hours|day|days|week|weeks|month|months)$/i.exec(value.trim());
  if (!match) return "Use a gap of at least 1 hour, such as 1 week or 6 hours.";
  const amount = Number(match[1]);
  if (!Number.isInteger(amount) || amount < 1) return "The gap must be at least 1 hour.";
  return null;
}

export function cronIssue(value: string): string | null {
  const fields = value.trim().split(/\s+/);
  if (fields.length !== 5) return "Use five cron fields: minute, hour, day of month, month and day of week.";
  const field = /^(\*|\d{1,2}(?:-\d{1,2})?)(?:\/\d{1,2})?(?:,(?:\*|\d{1,2}(?:-\d{1,2})?)(?:\/\d{1,2})?)*$/;
  if (!fields.every((part) => field.test(part))) {
    return "Use five cron fields: minute, hour, day of month, month and day of week.";
  }
  return null;
}

export function templateIssue(input: StaffActionTemplateInput, creating: boolean): string | null {
  if (!input.title.trim()) return "Add a title.";
  const code = input.code.trim();
  if (creating && !code) return "Add a code of lower-case letters, numbers and underscores.";
  if (code && !/^[a-z][a-z0-9_]*$/.test(code)) return "Use a code of lower-case letters, numbers and underscores.";
  if (!creating && !input.id) return "That recurring task could not be found.";
  if (!STAFF_ACTION_PRIORITIES.includes(input.priority as StaffActionPriority)) return "Choose a priority.";
  if (input.scheduleKind === "interval") {
    const issue = intervalIssue(input.every);
    if (issue) return issue;
  } else if (input.scheduleKind === "cron") {
    const issue = cronIssue(input.cronExpr);
    if (issue) return issue;
  } else {
    return "Choose a schedule.";
  }
  if (!input.tz.trim()) return "Add a time zone.";
  const link = linkIssue(input.link);
  if (link) return link;
  const entityType = input.entityType.trim();
  const entityId = input.entityId.trim();
  if ((entityType && !entityId) || (!entityType && entityId)) return "Add both the record type and the record, or leave both blank.";
  if (input.firstDue && !londonCivilTimestamp(input.firstDue, 17, 0)) return "Choose a first due date.";
  return null;
}

/** Update replaces the whole template, so every argument goes out. */
export function templateSaveArgs(input: StaffActionTemplateInput): Record<string, unknown> {
  const args: Record<string, unknown> = {
    p_id: input.id,
    p_code: input.code.trim() || null,
    p_title: input.title.trim(),
    p_note: input.note.trim() || null,
    p_schedule_kind: input.scheduleKind,
    p_every: input.scheduleKind === "interval" ? input.every.trim() : null,
    p_cron_expr: input.scheduleKind === "cron" ? input.cronExpr.trim() : null,
    p_tz: input.tz.trim() || "Europe/London",
    p_spawn_mode: input.spawnMode,
    p_first_due_at: input.firstDue ? londonCivilTimestamp(input.firstDue, 17, 0) : null,
    p_priority: input.priority,
    p_assignee_user_id: input.assignee || null,
    p_required_permission: input.requiredPermission || null,
    p_link_path: safeAppPath(input.link),
    p_entity_type: input.entityType.trim() || null,
    p_entity_id: input.entityId.trim() || null,
    p_extra: input.extra,
    p_is_active: input.isActive,
  };
  for (const field of TEMPLATE_FIELDS) {
    if (!(field in args)) args[field] = null;
  }
  return args;
}

export function templateFromRow(template: StaffActionTemplate): StaffActionTemplateInput {
  return {
    id: template.id,
    code: template.code,
    title: template.title,
    note: template.note ?? "",
    scheduleKind: template.schedule_kind === "cron" ? "cron" : "interval",
    every: template.every ?? "1 week",
    cronExpr: template.cron_expr ?? "",
    tz: template.tz || "Europe/London",
    spawnMode: template.spawn_mode === "at_next_due" ? "at_next_due" : "after_completion",
    firstDue: londonDateInput(template.next_due_at),
    priority: template.priority || "normal",
    assignee: template.assignee_user_id ?? "",
    requiredPermission: template.required_permission ?? "",
    link: template.link_path ?? "",
    entityType: template.entity_type ?? "",
    entityId: template.entity_id ?? "",
    extra: template.extra,
    isActive: template.is_active,
  };
}

export function blankTemplate(): StaffActionTemplateInput {
  return {
    id: null,
    code: "",
    title: "",
    note: "",
    scheduleKind: "interval",
    every: "1 week",
    cronExpr: "",
    tz: "Europe/London",
    spawnMode: "after_completion",
    firstDue: "",
    priority: "normal",
    assignee: "",
    requiredPermission: "",
    link: "",
    entityType: "",
    entityId: "",
    extra: null,
    isActive: true,
  };
}

export function scheduleSentence(template: StaffActionTemplate): string {
  if (template.schedule_kind === "cron") return template.cron_expr ? `Cron ${template.cron_expr}` : "Cron";
  return template.every ? `Every ${template.every}` : "On an interval";
}

export function staffActionErrorMessage(error: { code?: string | null; message?: string | null; hint?: string | null } | null | undefined): string {
  const code = error?.code ?? "";
  const hint = error?.hint?.trim() || "";
  const message = error?.message?.trim() || "";
  if (code === "PGRST202" || code === "42883" || /could not find the function|schema cache/i.test(message)) {
    return "This is not on this database yet.";
  }
  if (code === "42501") {
    const friendly = friendlyAdminMessage(code, message);
    if (friendly && friendly !== message && friendly !== "The admin call failed.") return friendly;
    if (/sign-in required/i.test(message)) return "Sign in to continue.";
    if (/mfa|aal2/i.test(message)) return "Confirm your authenticator, then try again.";
    return "You don't have permission to do that.";
  }
  if (code === "P0002") return "That task has just been cleared, or you can no longer see it.";
  if (code === "55000") {
    if (HINTS[hint]) return HINTS[hint];
    for (const [key, sentence] of Object.entries(HINTS)) {
      if (hint.includes(key) || message.includes(key)) return sentence;
    }
    return "That task is not in the right state.";
  }
  if (code === "22023") {
    if (/future/i.test(message)) return "Choose a time in the future.";
    if (/366/.test(message)) return "You can snooze for up to 366 days.";
    if (/reason/i.test(message)) return "Give a reason of 3 to 500 characters.";
    if (/permission/i.test(message)) return "You can only require a permission you hold.";
    if (/assignee|staff/i.test(message)) return "Choose an active staff member who can do this.";
    if (/link_path|link path/i.test(message)) return "The link must be a page inside ScoutDesk, starting with /.";
    if (/cron/i.test(message)) return "Use five cron fields: minute, hour, day of month, month and day of week.";
    if (/interval|hour/i.test(message)) return "The gap must be at least 1 hour.";
    if (/code/i.test(message)) return "Use a code of lower-case letters, numbers and underscores.";
    return "That was not accepted. Check the fields and try again.";
  }
  if (code === "23505") return "That code is already in use. Choose another.";
  return "That was not saved.";
}
