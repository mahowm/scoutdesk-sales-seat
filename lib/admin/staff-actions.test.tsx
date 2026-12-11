import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ConnectorKeysPanel } from "@/components/admin/connector-keys";
import { parseConnectorSecrets } from "@/lib/admin/connector-keys";
import { menuFor, type AdminCan } from "@/lib/admin/access";
import { StaffActionCard, StaffActionFilters } from "@/components/admin/staff-actions";
import {
  adminCreateStaffAction,
  adminDismissStaffAction,
  adminListStaffActions,
  adminSaveStaffActionTemplate,
  adminSnoozeStaffAction,
  adminStaffActionCount,
} from "@/lib/admin/staff-actions-api";
import {
  STAFF_ACTION_BADGE_MS,
  assignArgs,
  blankTemplate,
  cardsInView,
  connectorCardId,
  actionsRedirectHref,
  connectionKeyList,
  connectorKeysQuery,
  createActionArgs,
  createActionIssue,
  cronIssue,
  defaultStaffActionQuery,
  dismissIssue,
  editActionArgs,
  gatherStaffActions,
  heldLeadsDetail,
  isConnectionKeyTask,
  intervalIssue,
  londonCivilTimestamp,
  parseStaffAction,
  parseStaffActionCount,
  parseStaffActionList,
  parseStaffPermissions,
  permissionAllowed,
  rescheduleArgs,
  safeAppPath,
  showComplete,
  showDismiss,
  snoozeArgs,
  staffActionErrorMessage,
  staffActionListArgs,
  staffOptions,
  templateFromRow,
  templateIssue,
  tasksPageHref,
  templateSaveArgs,
  type StaffAction,
  type StaffActionTemplate,
} from "@/lib/admin/staff-actions";

const root = fileURLToPath(new URL("../..", import.meta.url));
const SELF = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

const admin: AdminCan = {
  read: true,
  signoff: true,
  lead_actions: true,
  manage_users: true,
  settings: true,
  publish: true,
};

function action(partial: Record<string, unknown> = {}): StaffAction {
  const parsed = parseStaffAction({
    action_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    source: "manual",
    kind: "manual",
    title: "Call the client",
    note: "Plain note",
    status: "open",
    effective_status: "open",
    priority: "high",
    due_at: "2026-12-01T17:00:00.000Z",
    effective_due_at: "2026-12-01T17:00:00.000Z",
    overdue: false,
    can_complete: true,
    can_dismiss: false,
    can_edit: true,
    assignee_name: "Ada",
    assignee_user_id: SELF,
    link_path: "/admin/connectors?tab=keys&connector=hm_land_registry_uk_companies_that_own_property",
    ...partial,
  });
  assert.ok(parsed);
  return parsed;
}

const handlers = {
  onSnooze: async () => undefined,
  onUnsnooze: async () => undefined,
  onReschedule: async () => undefined,
  onAssign: async () => undefined,
  onComplete: async () => undefined,
  onDismiss: async () => undefined,
  onEdit: async () => undefined,
};

function html(item: StaffAction) {
  return renderToStaticMarkup(<StaffActionCard action={item} staff={[{ id: SELF, label: "Ada (you)" }]} handlers={handlers} />);
}

test("the menu shows Tasks and the badge refreshes every minute", () => {
  assert.equal(menuFor(admin, "admin").some((item) => item.href === "/admin/tasks" && item.label === "Tasks"), true);
  assert.equal(menuFor(admin, "admin").some((item) => item.href === "/admin/bdm-tasks" && item.label === "BDM tasks"), true);
  assert.equal(STAFF_ACTION_BADGE_MS, 60_000);
  const shell = readFileSync(join(root, "components/admin/shell.tsx"), "utf8");
  assert.match(shell, /STAFF_ACTION_BADGE_MS/);
  assert.match(shell, /STAFF_ACTIONS_CHANGED/);
  assert.match(shell, /adminStaffActionCount/);
  assert.match(shell, /open tasks/);
  assert.equal(shell.includes('href === "/admin/actions"'), false);
});

test("filters map to scope and status, with an optional source", () => {
  assert.deepEqual(staffActionListArgs({ scope: "mine", status: "open", source: "" }), {
    p_status: "open",
    p_scope: "mine",
    p_limit: 100,
    p_offset: 0,
  });
  assert.equal(staffActionListArgs({ ...defaultStaffActionQuery(), status: "snoozed" }).p_status, "snoozed");
  assert.equal(staffActionListArgs({ ...defaultStaffActionQuery(), status: "closed" }).p_status, "closed");
  assert.equal(staffActionListArgs(defaultStaffActionQuery()).p_scope, "visible");
  assert.deepEqual(staffActionListArgs({
    scope: "visible",
    status: "open",
    source: "system",
    entityType: "connector",
    entityId: "adzuna_api",
  }), {
    p_status: "open",
    p_scope: "visible",
    p_source: "system",
    p_entity_type: "connector",
    p_entity_id: "adzuna_api",
    p_limit: 100,
    p_offset: 0,
  });
  const filters = renderToStaticMarkup(
    <StaffActionFilters query={{ scope: "mine", status: "closed", source: "manual" }} onChange={() => undefined} />,
  );
  assert.match(filters, /Mine/);
  assert.match(filters, /All/);
  assert.match(filters, /Snoozed/);
  assert.match(filters, /Done/);
  assert.match(filters, /Completed and dismissed/);
  assert.match(filters, /System/);
  assert.match(filters, /Connection keys/);
  assert.equal(filters.includes('aria-pressed="true">Connection keys'), false);
  const keys = renderToStaticMarkup(
    <StaffActionFilters query={defaultStaffActionQuery()} keysOnly onChange={() => undefined} />,
  );
  assert.match(keys, /aria-pressed="true">Connection keys/);
});

test("a company with no Companies House record shows a plain reason", () => {
  const rendered = html(action({
    kind: "company_no_ch_record",
    title: "No Companies House record: North Care",
    extra: { reason: "gp_partnership" },
  }));
  assert.match(rendered, /Reason: GP practice or partnership/);
  assert.equal(rendered.includes("gp_partnership"), false);
  const unknown = html(action({
    kind: "company_no_ch_record",
    title: "No Companies House record: Somewhere",
    extra: { reason: "made_up" },
  }));
  assert.match(unknown, /Reason: No Companies House record/);
});

test("connection keys are the connector_key kinds, and the count is that list", async () => {
  assert.equal(isConnectionKeyTask("connector_key_missing"), true);
  assert.equal(isConnectionKeyTask("connector_key_expiring"), true);
  assert.equal(isConnectionKeyTask("company_check_grey"), false);
  assert.equal(isConnectionKeyTask("manual"), false);
  const pages = [
    {
      items: [
        action({ kind: "company_check_grey", action_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01", title: "Check" }),
        action({ kind: "connector_key_missing", action_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02", title: "Missing key" }),
      ],
      total: 3,
      status: "open",
      scope: "visible",
      limit: 2,
      offset: 0,
      checked_at: null,
    },
    {
      items: [action({ kind: "connector_key_missing", action_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03", title: "Another key" })],
      total: 3,
      status: "open",
      scope: "visible",
      limit: 2,
      offset: 2,
      checked_at: null,
    },
  ];
  const all = await gatherStaffActions(async (offset) => pages[offset === 0 ? 0 : 1]);
  assert.equal(all.items.length, 3);
  assert.equal(all.total, 3);
  const keys = connectionKeyList(all);
  assert.equal(keys.total, 2);
  assert.deepEqual(keys.items.map((item) => item.action_id), [
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02",
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03",
  ]);
  assert.equal(tasksPageHref("", false), "/admin/tasks");
  assert.equal(tasksPageHref("scope=mine", true), "/admin/tasks?scope=mine&type=keys");
  assert.equal(tasksPageHref("?type=keys&scope=mine", false), "/admin/tasks?scope=mine");
  assert.equal(actionsRedirectHref(""), "/admin/tasks");
  assert.equal(actionsRedirectHref("type=keys"), "/admin/tasks?type=keys");
  const page = readFileSync(join(root, "components/admin/staff-actions.tsx"), "utf8");
  assert.match(page, /All tasks/);
  assert.match(page, /href="\/admin\/tasks"/);
  assert.equal(page.includes("All actions"), false);
  assert.equal(page.includes(">New action<"), false);
  assert.match(page, />New task</);
});

test("a row is plain text, with the priority, the due date and the waiting count", () => {
  const item = action({
    title: "Add the key <script>alert(1)</script>",
    note: "Do <b>not</b> render this",
    overdue: true,
    extra: { held_leads: 75, secret_name: "opshand_hmlr_ccod_key" },
  });
  assert.equal(heldLeadsDetail(item.extra), "75 leads waiting");
  assert.equal(heldLeadsDetail(parseStaffAction({ ...item, extra: { held_leads: 1 } })!.extra), "1 lead waiting");
  const rendered = html(item);
  assert.match(rendered, /75 leads waiting/);
  assert.match(rendered, /Overdue/);
  assert.match(rendered, /text-danger/);
  assert.match(rendered, /High/);
  assert.match(rendered, /Assignee: Ada/);
  assert.match(rendered, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(rendered, /Do &lt;b&gt;not&lt;\/b&gt; render this/);
  assert.equal(rendered.includes("<script>"), false);
  assert.equal(rendered.includes("<b>"), false);
  assert.equal(rendered.includes("opshand_hmlr_ccod_key"), false);
  assert.match(rendered, /href="\/admin\/connectors\?tab=keys&amp;connector=hm_land_registry_uk_companies_that_own_property"/);
});

test("system items can be dismissed and cannot be completed", () => {
  const system = action({
    source: "system",
    kind: "connector_key_missing",
    can_complete: true,
    can_dismiss: false,
    can_edit: false,
    title: "Add the HM Land Registry Use land and property data API key",
    note: null,
    extra: {
      held_leads: 75,
      key_source: {
        url: "https://use-land-property-data.service.gov.uk/",
        steps_list: ["Sign in.", "Create a key.", "<img src=x onerror=alert(1)>"],
      },
    },
  });
  assert.equal(showComplete(system), false);
  assert.equal(showDismiss(system), true);
  const rendered = html(system);
  assert.equal(rendered.includes(">Complete<"), false);
  assert.match(rendered, />Dismiss</);
  assert.match(rendered, /href="https:\/\/use-land-property-data\.service\.gov\.uk\/"/);
  assert.match(rendered, /target="_blank"/);
  assert.match(rendered, /rel="noopener noreferrer"/);
  assert.match(rendered, /<ol/);
  assert.match(rendered, /<li[^>]*>Sign in\.<\/li>/);
  assert.match(rendered, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.equal(rendered.includes("<img"), false);
  assert.match(rendered, /1 day/);
  assert.match(rendered, /3 days/);
  assert.match(rendered, /Next week/);
  assert.match(rendered, /Pick a date/);
  assert.match(rendered, /Reschedule/);
  assert.match(rendered, /Assign/);
  assert.match(rendered, /Unassigned/);
  assert.equal(rendered.includes(">Edit<"), false);
});

test("complete shows only when the server allows it, and a cleared item says so", () => {
  const manual = action({ can_complete: true, can_dismiss: false, can_edit: true });
  assert.equal(showComplete(manual), true);
  const rendered = html(manual);
  assert.match(rendered, />Complete</);
  assert.match(rendered, />Edit</);
  assert.equal(rendered.includes(">Dismiss<"), false);
  const closed = action({
    source: "system",
    effective_status: "done",
    status: "done",
    can_complete: false,
    resolved_reason: "condition_cleared",
    resolution_note: null,
  });
  const done = html(closed);
  assert.match(done, /Cleared when the problem was fixed/);
  assert.equal(done.includes(">Complete<"), false);
  assert.equal(done.includes(">Dismiss<"), false);
});

test("links stay inside the app", () => {
  assert.equal(safeAppPath("/admin/actions"), "/admin/actions");
  assert.equal(safeAppPath("/admin/connectors?tab=keys&connector=adzuna_api"), "/admin/connectors?tab=keys&connector=adzuna_api");
  assert.equal(safeAppPath("//evil.example"), null);
  assert.equal(safeAppPath("https://evil.example"), null);
  assert.equal(safeAppPath("javascript:alert(1)"), null);
  assert.equal(createActionIssue({ title: "", note: "", due: "", priority: "normal", assignee: "", link: "" }), "Add a title.");
  assert.match(createActionIssue({ title: "A task", note: "", due: "", priority: "normal", assignee: "", link: "https://example.com" }) ?? "", /ScoutDesk/);
});

test("dates are London instants, and a dismiss reason is 3 to 500 characters", () => {
  assert.equal(londonCivilTimestamp("2026-01-15", 17, 0), "2026-01-15T17:00:00.000Z");
  assert.equal(londonCivilTimestamp("2026-07-01", 17, 0), "2026-07-01T16:00:00.000Z");
  assert.equal(londonCivilTimestamp("2026-07-01", 23, 59), "2026-07-01T22:59:00.000Z");
  assert.equal(dismissIssue("no"), "Give a reason of 3 to 500 characters.");
  assert.equal(dismissIssue("x".repeat(501)), "Give a reason of 3 to 500 characters.");
  assert.equal(dismissIssue("Not now"), null);
});

test("edits, snoozes and assigns send the engine arguments", () => {
  const item = action({ note: "Keep", priority: "normal" });
  const cleared = editActionArgs(item, { title: item.title, note: "", due: "", clearDue: true, priority: "urgent" });
  assert.ok(!("error" in cleared));
  if (!("error" in cleared)) {
    assert.equal(cleared.args.p_note, "");
    assert.equal(cleared.args.p_clear_due, true);
    assert.equal(cleared.args.p_priority, "urgent");
  }
  assert.deepEqual(assignArgs(item.action_id, null), { p_id: item.action_id, p_user_id: null });
  assert.deepEqual(snoozeArgs(item.action_id, { for: "7 days" }), { p_id: item.action_id, p_for: "7 days" });
  const until = londonCivilTimestamp("2026-12-20", 23, 59);
  assert.deepEqual(snoozeArgs(item.action_id, { until: until ?? "" }), { p_id: item.action_id, p_until: until });
  const due = rescheduleArgs(item.action_id, "2026-12-20");
  assert.ok(!("error" in due));
  assert.deepEqual(createActionArgs({
    title: "  Write the note  ",
    note: "",
    due: "2026-12-20",
    priority: "normal",
    assignee: SELF,
    link: "/admin/leads/abc",
  }).p_assignee_user_id, SELF);
});

test("a template update sends every field", () => {
  const input = {
    ...blankTemplate(),
    id: "tpl-1",
    code: "weekly_check",
    title: "Weekly check",
    note: "Look at the queue",
    every: "1 week",
    tz: "Europe/London",
    priority: "high",
    assignee: SELF,
    requiredPermission: "connectors.keys",
    link: "/admin/connectors?tab=keys&connector=adzuna_api",
    entityType: "connector",
    entityId: "adzuna_api",
    extra: { kept: true },
    isActive: false,
  };
  assert.equal(templateIssue(input, false), null);
  assert.equal(intervalIssue("30 minutes"), "Use a gap of at least 1 hour, such as 1 week or 6 hours.");
  assert.equal(intervalIssue("1 hour"), null);
  assert.match(cronIssue("* * *") ?? "", /five cron fields/);
  assert.equal(cronIssue("0 9 * * 1"), null);
  const args = templateSaveArgs(input);
  for (const field of [
    "p_id", "p_code", "p_title", "p_note", "p_schedule_kind", "p_every", "p_cron_expr", "p_tz",
    "p_spawn_mode", "p_first_due_at", "p_priority", "p_assignee_user_id", "p_required_permission",
    "p_link_path", "p_entity_type", "p_entity_id", "p_extra", "p_is_active",
  ]) {
    assert.equal(field in args, true, field);
  }
  assert.equal(args.p_is_active, false);
  assert.deepEqual(args.p_extra, { kept: true });
  assert.equal(args.p_every, "1 week");
  assert.equal(args.p_cron_expr, null);
  const roundTrip = templateFromRow({
    id: "tpl-1",
    code: "weekly_check",
    title: "Weekly check",
    note: "Look at the queue",
    schedule_kind: "interval",
    every: "7 days",
    cron_expr: null,
    tz: "Europe/London",
    spawn_mode: "after_completion",
    first_due_at: null,
    priority: "high",
    assignee_user_id: SELF,
    assignee_name: "Ada",
    required_permission: "connectors.keys",
    link_path: "/admin/actions",
    entity_type: "connector",
    entity_id: "adzuna_api",
    extra: { kept: true },
    is_active: true,
    next_due_at: null,
    last_spawned_at: null,
    open_occurrence_id: null,
  } satisfies StaffActionTemplate);
  assert.equal(templateSaveArgs(roundTrip).p_every, "7 days");
  assert.equal(roundTrip.firstDue, "");
  const prefilled = templateFromRow({
    id: "tpl-1",
    code: "weekly_check",
    title: "Weekly check",
    note: "Look at the queue",
    schedule_kind: "interval",
    every: "7 days",
    cron_expr: null,
    tz: "Europe/London",
    spawn_mode: "after_completion",
    first_due_at: null,
    priority: "high",
    assignee_user_id: SELF,
    assignee_name: "Ada",
    required_permission: "connectors.keys",
    link_path: "/admin/actions",
    entity_type: "connector",
    entity_id: "adzuna_api",
    extra: { kept: true },
    is_active: true,
    next_due_at: "2026-12-20T17:00:00.000Z",
    last_spawned_at: null,
    open_occurrence_id: null,
  } satisfies StaffActionTemplate);
  assert.equal(prefilled.firstDue, "2026-12-20");
});

test("recurring controls follow staff_actions.manage, not a role name", () => {
  const permissions = parseStaffPermissions({
    role: "operator",
    user_id: SELF,
    permissions: [
      { permission: "staff_actions.manage", label: "Manage recurring actions", description: "", allowed: false },
      { permission: "connectors.keys", label: "Connector keys", description: "", allowed: true },
    ],
  });
  assert.equal(permissionAllowed(permissions, "staff_actions.manage"), false);
  assert.equal(permissionAllowed({ ...permissions, permissions: permissions.permissions.map((item) => item.permission === "staff_actions.manage" ? { ...item, allowed: true } : item) }, "staff_actions.manage"), true);
  assert.deepEqual(staffOptions([
    { user_id: OTHER, name: "Bea", email: null, type: "staff", status: "active" },
    { user_id: SELF, name: "Ada", email: null, type: "staff", status: "active" },
    { user_id: "33333333-3333-4333-8333-333333333333", name: "Client", email: null, type: "client_user", status: "active" },
    { user_id: "44444444-4444-4444-8444-444444444444", name: "Left", email: null, type: "staff", status: "inactive" },
  ], SELF).map((item) => item.label), ["Ada (you)", "Bea"]);
});

test("database errors use the hint and do not invent a success", () => {
  assert.equal(staffActionErrorMessage({ code: "42501", message: "aal2 required" }), "Confirm your authenticator, then try again.");
  assert.equal(staffActionErrorMessage({ code: "42501", message: "permission denied for staff_actions" }), "You don't have permission to do that.");
  assert.equal(staffActionErrorMessage({ code: "P0002", message: "action not found" }), "That task has just been cleared, or you can no longer see it.");
  assert.equal(staffActionErrorMessage({ code: "55000", message: "no", hint: "already_closed" }), "This task is already closed.");
  assert.equal(staffActionErrorMessage({ code: "55000", message: "no", hint: "system_item" }), "A system task cannot be edited.");
  assert.match(staffActionErrorMessage({ code: "55000", message: "no", hint: "system_item_auto_clears" }), /clears itself/);
  assert.equal(staffActionErrorMessage({ code: "55000", message: "no", hint: "not_snoozed" }), "This task is not snoozed.");
  assert.equal(staffActionErrorMessage({ code: "23505", message: "duplicate" }), "That code is already in use. Choose another.");
  assert.equal(staffActionErrorMessage({ code: "PGRST202", message: "Could not find the function sales.admin_list_staff_actions" }), "This is not on this database yet.");
  assert.equal(parseStaffActionCount({ badge: 4, open: 6, mine: 1, unassigned: 3, overdue: 2, snoozed: 1 }).badge, 4);
  const list = parseStaffActionList({ items: [{ title: "Missing id" }, action()], total: 2, status: "open", scope: "visible" });
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].title, "Call the client");
});

test("the keys tab opens on the connector named in the query", () => {
  assert.deepEqual(connectorKeysQuery("keys", "hm_land_registry_uk_companies_that_own_property"), {
    tab: "Keys",
    connector: "hm_land_registry_uk_companies_that_own_property",
  });
  assert.deepEqual(connectorKeysQuery("registry", "adzuna_api"), { tab: null, connector: null });
  assert.deepEqual(connectorKeysQuery("requests", null), { tab: "Build requests", connector: null });
  assert.deepEqual(connectorKeysQuery("build-requests", "adzuna_api"), { tab: "Build requests", connector: null });
  assert.deepEqual(connectorKeysQuery("keys", "../admin"), { tab: "Keys", connector: null });
  const hidden = { connector_code: "plain_feed", connector_name: "Plain" };
  const shown = { connector_code: "adzuna_api", connector_name: "Adzuna" };
  assert.deepEqual(cardsInView([shown], [shown, hidden], "plain_feed").map((card) => card.connector_code), ["plain_feed", "adzuna_api"]);
  const secrets = parseConnectorSecrets({
    can_set: false,
    connectors: [
      {
        connector_code: "hm_land_registry_uk_companies_that_own_property",
        connector_name: "HM Land Registry",
        connection_status: "not_connected",
        secrets: [{ secret_name: "opshand_hmlr_ccod_key", label: "Use land and property data", required: true, set: false, settable: true, key_source_steps_list: [] }],
      },
      { connector_code: "plain_feed", connector_name: "Plain feed", connection_status: "connected", secrets: [] },
    ],
  });
  const rendered = renderToStaticMarkup(
    <ConnectorKeysPanel
      supabase={{} as SupabaseClient}
      loading={false}
      secrets={secrets}
      status={null}
      secretsNote={null}
      statusNote={null}
      onChanged={async () => undefined}
      onKeySourceSaved={() => undefined}
      focusConnector="plain_feed"
    />,
  );
  assert.match(rendered, new RegExp(`id="${connectorCardId("plain_feed")}"`));
  assert.match(rendered, /data-connector="plain_feed"[^>]*ring-2 ring-copper|ring-2 ring-copper[^>]*data-connector="plain_feed"/);
  const home = readFileSync(join(root, "components/admin/connector-home.tsx"), "utf8");
  assert.match(home, /connectorKeysQuery/);
  assert.match(home, /focusConnector=\{query\.connector\}/);
});

test("context pages ask for their own actions, and calls stay on the staff session", async () => {
  assert.match(readFileSync(join(root, "app/admin/clients/[id]/page.tsx"), "utf8"), /entityType="client"/);
  assert.match(readFileSync(join(root, "app/admin/leads/[id]/page.tsx"), "utf8"), /entityType="lead"/);
  assert.match(readFileSync(join(root, "components/admin/sequence-review.tsx"), "utf8"), /entityType="pipeline"/);
  assert.match(readFileSync(join(root, "components/admin/connector-home.tsx"), "utf8"), /entityType="connector"/);
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const supabase = {
    schema(name: string) {
      assert.equal(name, "sales");
      return {
        rpc: async (rpcName: string, args: Record<string, unknown>) => {
          calls.push({ name: rpcName, args });
          if (rpcName === "admin_staff_action_count") return { data: { badge: 2, open: 2 }, error: null };
          if (rpcName === "admin_list_staff_actions") return { data: { items: [], total: 0 }, error: null };
          if (rpcName === "admin_create_staff_action") return { data: { action: { action_id: "a", title: "A task", source: "manual" } }, error: null };
          if (rpcName === "admin_snooze_staff_action") return { data: { action: { action_id: "a", title: "A task" } }, error: null };
          if (rpcName === "admin_dismiss_staff_action") return { data: null, error: { code: "P0002", message: "action not found", hint: null } };
          if (rpcName === "admin_save_staff_action_template") {
            return { data: { template: { template_id: "tpl", title: "Weekly", code: "weekly" } }, error: null };
          }
          return { data: null, error: { code: "22023", message: "bad" } };
        },
      };
    },
  } as unknown as SupabaseClient;
  assert.equal((await adminStaffActionCount(supabase)).badge, 2);
  await adminListStaffActions(supabase, { scope: "mine", status: "open", source: "", entityType: "lead", entityId: "lead-1" });
  await adminCreateStaffAction(supabase, { title: "A task", note: "", due: "", priority: "normal", assignee: "", link: "" });
  await adminSnoozeStaffAction(supabase, "a", { for: "1 day" });
  await assert.rejects(() => adminDismissStaffAction(supabase, "a", "Not this one"), /just been cleared/);
  const saved = await adminSaveStaffActionTemplate(supabase, { ...blankTemplate(), code: "weekly", title: "Weekly" });
  assert.equal(saved.id, "tpl");
  assert.deepEqual(calls.map((call) => call.name), [
    "admin_staff_action_count",
    "admin_list_staff_actions",
    "admin_create_staff_action",
    "admin_snooze_staff_action",
    "admin_dismiss_staff_action",
    "admin_save_staff_action_template",
  ]);
  assert.equal(calls[1].args.p_entity_type, "lead");
  assert.equal(calls[1].args.p_entity_id, "lead-1");
  assert.deepEqual(calls[3].args, { p_id: "a", p_for: "1 day" });
  assert.equal(calls[4].args.p_reason, "Not this one");
  assert.equal("p_extra" in calls[5].args, true);
  assert.equal(calls[5].args.p_id, null);
  const api = readFileSync(join(root, "lib/admin/staff-actions-api.ts"), "utf8");
  assert.equal(api.includes("service_role"), false);
  assert.equal(api.includes("fetch("), false);
});
