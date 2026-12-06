import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { IntakeLine } from "@/components/sequences/intake-line";
import { dailyIntakeLimitArgs, intakeClientLine, intakeFromStaffSave, intakeLimitError, parseIntake } from "@/lib/sequences/intake";
import { notificationHref } from "@/lib/sequences/notifications";
import {
  SAVE_CONFLICT,
  WRONG_STATE,
  approvalBadge,
  clientSequenceSettings,
  clientMayWrite,
  definitionForSave,
  diffLines,
  displayTitle,
  leadsLine,
  pipelineLine,
  readyLine,
  sequenceCountView,
  LINK_WITHDRAW_FIRST,
  linkCallArgs,
  linkResultNotice,
  newStepKey,
  parseCard,
  parseComments,
  parseNotifications,
  parseSteps,
  pendingLabel,
  queueTabs,
  statusLabel,
  pendingLinkLine,
  placeStep,
  refVersion,
  settingLabel,
  settingValueLabel,
  suggestedLink,
  sequenceErrorText,
  staffMay,
  staffSourceLines,
  unreadCount,
} from "./model";

test("a client save keeps step keys and drops internal fields", () => {
  const steps = parseSteps([
    {
      key: "src1",
      lane: "buying_moments",
      type: "signal",
      client_label: "New public contracts",
      client_settings: { region: "North West" },
      internal: { directory_code: "find_a_tender" },
    },
    { key: "q1", lane: "good_fit", type: "qualify", client_label: "Fleet of 10+ vans", client_settings: { min_fleet: 10 } },
  ]);
  assert.equal("internal" in steps[0], false);
  const definition = definitionForSave(steps, { region: "North West", internal_settings: { budget_gbp: 50 } });
  const saved = definition.steps as Array<Record<string, unknown>>;
  assert.deepEqual(saved.map((step) => step.key), ["src1", "q1"]);
  assert.equal(saved[0].lane, "buying_moments");
  assert.equal(saved[1].lane, "good_fit");
  assert.equal("internal" in saved[0], false);
  assert.equal("internal_settings" in (definition.settings as object), false);
  const moved = placeStep(steps, "q1", "lane:reach_out");
  assert.equal(moved.find((step) => step.key === "q1")?.lane, "reach_out");
  assert.deepEqual(moved.map((step) => step.key), ["src1", "q1"]);
  assert.equal(newStepKey(steps), "step3");
  assert.equal(parseSteps([{ key: "old", lane: "main", type: "signal", client_label: "Kept" }])[0].lane, "buying_moments");
});

test("only a client admin or BDM can write", () => {
  assert.equal(clientMayWrite({ role: "admin", canEdit: true, readOnly: false }), true);
  assert.equal(clientMayWrite({ role: "member", canEdit: true, readOnly: false }), true);
  assert.equal(clientMayWrite({ role: "approver", canEdit: true, readOnly: false }), false);
  assert.equal(clientMayWrite({ role: "member", canEdit: false, readOnly: false }), false);
  assert.equal(clientMayWrite({ role: "admin", canEdit: true, readOnly: true }), false);
});

test("staff sequence permissions are separate gates", () => {
  assert.deepEqual(staffMay({ approve_sequences: true, edit_sequences: false, pause_sequences: true }), {
    approve: true,
    edit: false,
    pause: true,
  });
  assert.equal(staffMay(null).approve, false);
  assert.equal(staffMay({ approve_sequences: false }, "admin").approve, true);
  assert.equal(staffMay(null, "admin").approve, true);
  assert.equal(staffMay({ approve_sequences: true }, "operator").approve, true);
  assert.equal(staffMay({ approve_sequences: false }, "operator").approve, false);
});

test("cards show the ref, the pending update, and leads only when live", () => {
  const card = parseCard({
    sequence_id: "s1",
    ref: "SEQ-DAWS-0001",
    name: "North West vans",
    client_label: "North West fleet",
    status: "live",
    latest_version: { version: 2, status: "draft" },
    pending_update_status: "draft",
    leads_last_30_days: 0,
    linked_sequence: { ref: "SEQ-DAWS-0002", client_label: "Used vans", kind: "leads_sold_to" },
    last_edited_by: { display_name: "Ada" },
  });
  assert.ok(card);
  assert.equal(refVersion(card!), "SEQ-DAWS-0001 · v2");
  assert.equal(displayTitle(card!), "North West fleet");
  assert.equal(pendingLabel(card!.pending_update_status), "Update draft");
  assert.equal(leadsLine(card!), "0 leads in the last 30 days");
  assert.equal(card!.last_edited_by, "Ada");
  assert.equal(leadsLine({ status: "draft", leads_last_30_days: 0 }), null);
  assert.equal(leadsLine({ status: "paused", leads_last_30_days: null }), null);
});

test("a live card shows companies in the pipeline and leads ready to work", () => {
  const both = parseCard({
    sequence_id: "s1",
    ref: "SEQ-1",
    status: "live",
    in_pipeline_last_30_days: 20,
    ready_last_30_days: 2,
    leads_last_30_days: 9,
  });
  assert.equal(pipelineLine(1), "1 going into the pipeline");
  assert.equal(readyLine(1), "1 ready to work");
  assert.deepEqual(sequenceCountView(both!), {
    kind: "split",
    pipeline: "20 going into the pipeline",
    ready: "2 ready to work",
    readyHref: "/leads",
  });

  const zeros = parseCard({
    sequence_id: "s2",
    ref: "SEQ-2",
    status: "live",
    in_pipeline_last_30_days: 0,
    ready_last_30_days: 0,
    leads_last_30_days: 0,
  });
  assert.deepEqual(sequenceCountView(zeros!), {
    kind: "split",
    pipeline: "0 going into the pipeline",
    ready: "0 ready to work",
    readyHref: null,
  });

  const missing = parseCard({
    sequence_id: "s3",
    ref: "SEQ-3",
    status: "live",
    leads_last_30_days: 3,
  });
  assert.equal(missing!.in_pipeline_last_30_days, undefined);
  assert.equal(missing!.ready_last_30_days, undefined);
  assert.deepEqual(sequenceCountView(missing!), { kind: "fallback", text: "3 leads in the last 30 days" });

  const idle = parseCard({
    sequence_id: "s4",
    ref: "SEQ-4",
    status: "draft",
    in_pipeline_last_30_days: null,
    ready_last_30_days: null,
    leads_last_30_days: null,
  });
  assert.equal(idle!.in_pipeline_last_30_days, null);
  assert.equal(idle!.ready_last_30_days, null);
  assert.equal(sequenceCountView(idle!), null);
});

test("a save conflict, a wrong-state action, and a rejected step stay clear", () => {
  assert.equal(sequenceErrorText("PT409", "version mismatch"), SAVE_CONFLICT);
  assert.equal(sequenceErrorText("55000", "only an awaiting version can be approved"), WRONG_STATE);
  assert.equal(sequenceErrorText("22023", "type must be one of signal, qualify"), "type must be one of signal, qualify");
  assert.equal(sequenceErrorText("55000", "withdraw first", "link"), LINK_WITHDRAW_FIRST);
  assert.equal(sequenceErrorText(null, "read_only act-as session: writes are refused"), "This session is read-only.");
});

test("link back sits on the link call, and a suggested partner is a chip", () => {
  const args = linkCallArgs({ sequenceId: "s1", linked: "SEQ-DAWS-0002", kind: "feeds", linkBack: true });
  assert.deepEqual(Object.keys(args), ["p_sequence_id", "p_linked_sequence", "p_link_kind", "p_link_back"]);
  assert.equal(args.p_link_back, true);
  assert.deepEqual(suggestedLink({ suggested_link: { client_label: "Solar installers", link_kind: "feeds" } }), {
    client_label: "Solar installers",
    link_kind: "feeds",
  });
  assert.equal(suggestedLink({}), null);
  assert.equal(parseNotifications([{ notification_id: "n1", title: "Changes requested", ref: "SEQ-DAWS-0001", version_id: "ver-1", created_at: "2026-11-30T14:00:00Z" }])[0].ref, "SEQ-DAWS-0001");
  assert.equal(parseNotifications([{ notification_id: "n1", title: "Changes requested", ref: "SEQ-DAWS-0001", version_id: "ver-1" }])[0].versionId, "ver-1");
  const signup = parseNotifications([{
    notification_id: "n2",
    kind: "new_signup",
    title: "New sign-up",
    read_at: null,
    client_id: "client-1",
    booking_ref: "SD-ALERT1",
  }])[0];
  assert.equal(signup.clientId, "client-1");
  assert.equal(signup.bookingRef, "SD-ALERT1");
  const withoutClient = parseNotifications([{ notification_id: "n3", kind: "signup_failed", title: "Sign-up failed", client_id: null, booking_ref: null }])[0];
  assert.equal(withoutClient.clientId, null);
  const call = parseNotifications([{ notification_id: "n4", kind: "call_request", title: "Call request: Acme - 07700", client_id: "client-9", call_request_id: "req-1" }])[0];
  assert.equal(call.kind, "call_request");
  assert.equal(call.clientId, "client-9");
  assert.equal(call.callRequestId, "req-1");
  const pipeline = parseNotifications([{
    notification_id: "n5",
    kind: "sequence_submitted",
    title: "SEQ-QUAL-0004 v2 is awaiting approval",
    ref: "SEQ-QUAL-0004",
    version_id: "ver-4",
  }])[0];
  assert.equal(notificationHref(pipeline, "staff"), "/admin/lead-pipelines/ver-4");
  assert.equal(notificationHref({ ...pipeline, versionId: null }, "staff"), null);
  assert.equal(notificationHref(pipeline, "client"), "/lead-pipelines/SEQ-QUAL-0004");
  assert.equal(notificationHref(signup, "staff"), "/admin/clients/client-1");
  assert.equal(notificationHref(withoutClient, "staff"), null);
  const botsId = "11111111-1111-4111-8111-111111111111";
  const previousBots = process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE;
  process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE = "true";
  assert.equal(notificationHref({ ...pipeline, kind: "client_bots_connect", versionId: null, ref: null, clientId: botsId }, "staff", "admin"), `/admin/bots?client=${botsId}`);
  process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE = "false";
  assert.equal(notificationHref({ ...pipeline, kind: "client_bots_connect", versionId: null, ref: null, clientId: botsId }, "staff", "admin"), null);
  if (previousBots === undefined) delete process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE;
  else process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE = previousBots;
  assert.equal(notificationHref({ ...pipeline, kind: "mystery", versionId: null, ref: null, clientId: null }, "staff"), null);
  assert.equal(withoutClient.bookingRef, null);
  assert.equal(linkResultNotice({ applied: true, pending_approval: true, link: { status: "pending_approval", link_back: "skipped: already linked" } }), "Link change awaiting approval. Link back was skipped: already linked.");
  assert.equal(linkResultNotice({ applied: true, link: { status: "set", link_back: "set" } }), "Link saved. The other lead pipeline links back.");
  assert.equal(linkResultNotice({ applied: true, link: { status: "set", link_back: "pending_approval" } }), "Link saved. The link back is awaiting approval.");
  const card = parseCard({
    sequence_id: "s1",
    ref: "SEQ-DAWS-0001",
    status: "live",
    linked_sequence: { ref: "SEQ-DAWS-0002", client_label: "Used vans", kind: "feeds" },
    pending_link: { version_id: "v3", to: { ref: "SEQ-DAWS-0004", name: "Solar installers", kind: "related" } },
  });
  assert.match(pendingLinkLine(card?.pending_link ?? null) || "", /Link change awaiting approval: Solar installers/);
  assert.equal(diffLines({ link_changed: { from: { name: "Used vans", kind: "feeds" }, to: { name: "Solar installers", kind: "related" } } })[0].text, "Link: Used vans (Feeds) → Solar installers (Related)");
});

test("badges and diffs stay on client-facing words", () => {
  assert.equal(unreadCount({ unread: 3, sequences_changes_requested: 1 }), 3);
  assert.equal(unreadCount({ unread: 0 }), 0);
  assert.equal(approvalBadge({ awaiting_approval: 4 }), 4);
  const lines = diffLines({
    added: [{ client_label: "Fleet check", internal: { directory_code: "hidden" } }],
    changed: [{ client_label: "Area", fields: { client_label: { from: "A", to: "B" }, internal: { from: 1, to: 2 } } }],
    settings_changed: { region: { from: "North", to: "South" }, internal_settings: { from: 1, to: 2 } },
  });
  assert.deepEqual(lines.map((line) => line.text), ["Fleet check", "Area: client_label", "Settings: region"]);
  assert.equal(lines.some((line) => /directory|internal|hidden/i.test(line.text)), false);
  assert.deepEqual(parseComments([{ body: "Staff only", visibility: "internal" }, { body: "Please shorten the check", comment_id: "c1" }]).map((item) => item.body), [
    "Please shorten the check",
  ]);
  assert.equal(staffSourceLines({ internal: { directory_code: "find_a_tender" }, adapter_status: "needs_adapter" }).length, 2);
});

test("intake is hidden when missing, and the client line never carries the reason or ref", () => {
  const without = parseCard({ sequence_id: "s1", ref: "SEQ-1", status: "live" });
  assert.equal(without?.intake, undefined);
  const card = parseCard({
    sequence_id: "s1",
    ref: "SEQ-1",
    status: "live",
    intake: {
      daily_limit: 50,
      today_count: 12,
      remaining: 38,
      paused: false,
      limit_reached: false,
      uk_day: "2026-12-05",
      resets_at: "2026-12-06T00:00:00.000Z",
      set_by: "Ada",
      reason: "Client asked for more",
      approval_ref: "COMPASS-12",
    },
  });
  assert.ok(card?.intake);
  assert.equal(intakeClientLine(card!.intake!), "Up to 50 new leads a day, 12 so far today");
  const savedLimit = intakeFromStaffSave(card!.intake!, 60, "Busier month", { daily_limit: 50, today_count: 12 });
  assert.equal(savedLimit.dailyLimit, 60);
  assert.equal(intakeClientLine(savedLimit), "Up to 60 new leads a day, 12 so far today");
  assert.equal(intakeClientLine({ ...card!.intake!, paused: true, dailyLimit: 0 }), "Paused");
  assert.equal(intakeClientLine({ ...card!.intake!, paused: false, dailyLimit: 50, limitReached: true, todayCount: 50 }), "Today's limit reached, more from 00:00");
  const client = renderToStaticMarkup(createElement(IntakeLine, { intake: card!.intake }));
  assert.match(client, /12 so far today/);
  assert.equal(client.includes("Client asked for more"), false);
  assert.equal(client.includes("COMPASS-12"), false);
  const staff = renderToStaticMarkup(createElement(IntakeLine, { intake: card!.intake, staff: true }));
  assert.match(staff, /Client asked for more/);
  assert.match(staff, /COMPASS-12/);
  assert.equal(parseIntake(null), null);
  assert.equal(intakeLimitError("42501", "aal2 required"), "Confirm your authenticator, then try again.");
  assert.equal(intakeLimitError("22023", "daily_intake_limit out of range"), "Enter a whole number from 0 to 100000. 0 pauses intake.");
  assert.deepEqual(dailyIntakeLimitArgs({ sequenceId: "s1", limit: 80, reason: " Busy week " }), {
    p_sequence_id: "s1",
    p_daily_limit: 80,
    p_reason: "Busy week",
  });
});

test("a client card and step keep the setup estimate, and a save does not send staff fields back", () => {
  const card = parseCard({
    sequence_id: "s1",
    ref: "SEQ-1",
    status: "live",
    connection_status: "not_connected",
    setting_up: true,
    setup_estimate: "usually about a week",
  });
  assert.equal(card?.setting_up, true);
  assert.equal(card?.setup_estimate, "usually about a week");
  assert.equal(JSON.stringify(card).includes("connection_status"), false);
  assert.equal(JSON.stringify(card).includes("directory_codes"), false);
  const steps = parseSteps([{
    key: "a",
    lane: "buying_moments",
    type: "signal",
    client_label: "Inspection rating dropped",
    connection_status: "not_connected",
    directory_codes: ["dir:cqc"],
    setting_up: true,
    setup_estimate: "usually about a week",
    queue_id: "q1",
    queue_request: "dir:cqc",
    key_needed: "A key",
    client_settings: { region: "Yorkshire", connection_status: "not_connected", directory_codes: ["dir:cqc"] },
  }]);
  assert.equal(steps[0].setting_up, true);
  assert.equal(steps[0].setup_estimate, "usually about a week");
  assert.equal(JSON.stringify(steps[0]).includes("connection_status"), false);
  assert.equal(JSON.stringify(steps[0]).includes("directory_codes"), false);
  assert.equal(JSON.stringify(steps[0]).includes("dir:cqc"), false);
  const saved = (definitionForSave(steps, {}).steps as Array<Record<string, unknown>>)[0];
  assert.equal("connection_status" in saved, false);
  assert.equal("setup_estimate" in saved, false);
  assert.equal("queue_id" in saved, false);
  assert.equal("key_needed" in saved, false);
  assert.equal(settingLabel("start_mode"), "Start");
  assert.equal(settingLabel("watchlist_action"), "Next step");
  assert.equal(settingValueLabel("start_mode", "audience_led"), "Audience-led");
  assert.equal(settingValueLabel("watchlist_action", "wait_for_signal"), "Wait for a buying moment");
  assert.equal(settingValueLabel("watchlist_action", "enrich_now"), "Introduce them now");
  assert.equal(statusLabel("withdrawn"), "Withdrawn");
  assert.equal(queueTabs({ withdrawn: 2 }).find((tab) => tab.id === "withdrawn")?.label, "Withdrawn");
  const shown = clientSequenceSettings({
    signal_chain: [{ client_label: "Hiring", signal_id: "sig_hire" }],
    tone: "plain",
  });
  assert.equal(JSON.stringify(shown).includes("sig_hire"), false);
  assert.equal(JSON.stringify(shown).includes("Hiring"), true);
});
