/** Lead source sequences (0066). Client views never keep internal or vendor fields. */

import { parseIntake, type PipelineIntake } from "@/lib/sequences/intake";

export const SEQUENCES_LATER = "Lead pipelines arrive shortly";
export const SAVE_CONFLICT = "someone else edited this, reload";
export const WRONG_STATE = "That action does not fit the current state.";
export const LIVE_KEEPS_RUNNING = "The live version keeps running until this update is approved.";
export const APPROVAL_GOES_LIVE = "Approval puts this live straight away.";
export const LINK_AWAITING = "Link change awaiting approval";
export const LINK_WITHDRAW_FIRST = "Withdraw the pending update first to change the link";
export const SCOUT_HANDOFF_EVENT = "sd-scout-handoff";

export const SEQUENCE_STATUSES = [
  { id: "", label: "All" },
  { id: "draft", label: "Draft" },
  { id: "awaiting_approval", label: "Awaiting approval" },
  { id: "changes_requested", label: "Changes requested" },
  { id: "live", label: "Live" },
  { id: "paused", label: "Paused" },
  { id: "rejected", label: "Rejected" },
  { id: "archived", label: "Archived" },
  { id: "withdrawn", label: "Withdrawn" },
] as const;

const HIDDEN_FIELD = /internal|directory|custom_source|adapter|vendor|source_id|source_code/i;

export const LANES = [
  { id: "buying_moments", label: "Buying moments" },
  { id: "get_to_know_them", label: "Get to know them" },
  { id: "good_fit", label: "Good fit?" },
  { id: "reach_out", label: "Reach out" },
] as const;

export type SequenceLane = (typeof LANES)[number]["id"];

export const STEP_TYPES = [
  { id: "signal", label: "Signal" },
  { id: "watchlist", label: "Watchlist" },
  { id: "company_check", label: "Company check" },
  { id: "research", label: "Research" },
  { id: "find_contacts", label: "Find contacts" },
  { id: "qualify", label: "Qualify" },
  { id: "assign_bdm", label: "Assign a BDM" },
  { id: "email_draft", label: "Email" },
  { id: "linkedin_draft", label: "LinkedIn" },
  { id: "call_brief", label: "Call brief" },
  { id: "wait", label: "Wait" },
  { id: "branch", label: "Branch" },
  { id: "stop", label: "Stop" },
] as const;

export type StepTypeId = (typeof STEP_TYPES)[number]["id"];

const LANE_IDS = new Set<string>(LANES.map((lane) => lane.id));
const TYPE_IDS = new Set<string>(STEP_TYPES.map((item) => item.id));

export type SequenceStep = {
  key: string;
  lane: string;
  type: string;
  client_label: string;
  client_settings: Record<string, unknown>;
  /** True when the database is still connecting this step. The status itself is not stored. */
  setting_up?: boolean;
  setup_estimate?: string | null;
};

export type SequenceLink = {
  sequence_id: string;
  ref: string;
  name: string;
  client_label: string;
  status: string;
  kind: string;
};

export type SequenceVersion = {
  version_id: string;
  version: number;
  status: string;
  steps: SequenceStep[];
  settings: Record<string, unknown>;
};

export type PendingLink = {
  toLabel: string | null;
  kind: string;
};

export type SequenceCard = {
  sequence_id: string;
  ref: string;
  client_id: string;
  client_name: string;
  name: string;
  client_label: string;
  audience_summary: string;
  status: string;
  status_label: string;
  step_count: number;
  pending_update_status: string | null;
  last_edited_at: string | null;
  last_edited_by: string;
  linked_sequence: SequenceLink | null;
  pending_link: PendingLink | null;
  leads_last_30_days: number | null;
  /** Absent on databases before 0089b. Null when the sequence is not live. */
  in_pipeline_last_30_days?: number | null;
  ready_last_30_days?: number | null;
  live_version: number | null;
  latest_version: number | null;
  latest_status: string | null;
  scout_session_id: string | null;
  start_mode: string | null;
  setting_up: boolean;
  setup_estimate: string | null;
  /** Missing when the card was built before daily intake. The screen hides it. */
  intake?: PipelineIntake;
};

export type SequenceComment = {
  id: string;
  body: string;
  at: string | null;
  author: string;
  step_key: string | null;
};

export type SequenceEvent = {
  id: string;
  action: string;
  at: string | null;
  actor: string;
  note: string;
};

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** undefined when the key was not sent. null when the sequence is not live. */
function countField(row: Record<string, unknown>, key: string): number | null | undefined {
  if (!Object.prototype.hasOwnProperty.call(row, key)) return undefined;
  const value = row[key];
  if (value === null) return null;
  return typeof value === "number" ? value : undefined;
}

export function isMissingSequenceRpc(code?: string | null, message?: string | null): boolean {
  if (code === "PGRST202" || code === "42883") return true;
  return /could not find the function|schema cache|does not exist/i.test(message || "");
}

export function sequenceErrorText(code?: string | null, message?: string | null, action?: "link"): string {
  const detail = message?.trim() || "";
  if (code === "PT409" || code === "409" || /\bPT409\b/.test(detail)) return SAVE_CONFLICT;
  if (code === "55000" && action === "link") return LINK_WITHDRAW_FIRST;
  if (code === "55000") return WRONG_STATE;
  if (/read_only act-as/i.test(detail)) return "This session is read-only.";
  if (isMissingSequenceRpc(code, detail)) return SEQUENCES_LATER;
  if (code === "P0002") return "That lead pipeline could not be found.";
  if (code === "22023") {
    if (/silently remove/i.test(detail)) return detail;
    return detail || "That step, lane, or setting was not accepted.";
  }
  if (code === "42501") return "You cannot change this lead pipeline.";
  return detail || "The lead pipeline could not be saved.";
}

export function clientMayWrite(input: { role?: string | null; canEdit?: boolean; readOnly?: boolean }): boolean {
  if (input.readOnly || input.canEdit === false) return false;
  const role = (input.role || "").toLowerCase();
  return role === "admin" || role === "member";
}

export function staffMay(
  can: { approve_sequences?: boolean; edit_sequences?: boolean; pause_sequences?: boolean } | null | undefined,
  role?: string | null,
) {
  const admin = (role || "").toLowerCase() === "admin";
  return {
    approve: admin || can?.approve_sequences === true,
    edit: can?.edit_sequences === true,
    pause: can?.pause_sequences === true,
  };
}

export function unreadCount(counts: unknown): number {
  const row = record(counts);
  const value = row?.unread;
  return typeof value === "number" && value > 0 ? value : 0;
}

export function approvalBadge(counts: unknown): number {
  const row = record(counts);
  const value = row?.awaiting_approval;
  return typeof value === "number" && value > 0 ? value : 0;
}

export function personName(value: unknown): string {
  if (typeof value === "string") return value.trim();
  const row = record(value);
  if (!row) return "";
  return text(row.display_name) || text(row.name) || text(row.email);
}

function versionOf(value: unknown): { version: number | null; status: string | null } {
  const row = record(value);
  if (!row) return { version: null, status: null };
  return {
    version: typeof row.version === "number" ? row.version : null,
    status: text(row.status) || null,
  };
}

function linkOf(value: unknown): SequenceLink | null {
  const row = record(value);
  if (!row) return null;
  const ref = text(row.ref);
  const name = text(row.client_label) || text(row.name);
  if (!ref && !name) return null;
  return {
    sequence_id: text(row.sequence_id),
    ref,
    name: text(row.name),
    client_label: text(row.client_label),
    status: text(row.status),
    kind: text(row.kind),
  };
}

export function parseCard(value: unknown): SequenceCard | null {
  const row = record(value);
  if (!row) return null;
  const sequenceId = text(row.sequence_id);
  const ref = text(row.ref);
  if (!sequenceId && !ref) return null;
  const latest = versionOf(row.latest_version);
  const live = versionOf(row.live_version);
  const pending = text(row.pending_update_status);
  return {
    sequence_id: sequenceId,
    ref,
    client_id: text(row.client_id),
    client_name: text(row.client_name),
    name: text(row.name),
    client_label: text(row.client_label),
    audience_summary: text(row.audience_summary),
    status: text(row.status),
    status_label: text(row.status_label) || statusLabel(text(row.status)),
    step_count: typeof row.step_count === "number" ? row.step_count : 0,
    pending_update_status: pending || null,
    last_edited_at: text(row.last_edited_at) || null,
    last_edited_by: personName(row.last_edited_by),
    linked_sequence: linkOf(row.linked_sequence),
    pending_link: parsePendingLink(row.pending_link),
    leads_last_30_days: typeof row.leads_last_30_days === "number" ? row.leads_last_30_days : null,
    in_pipeline_last_30_days: countField(row, "in_pipeline_last_30_days"),
    ready_last_30_days: countField(row, "ready_last_30_days"),
    live_version: live.version,
    latest_version: latest.version,
    latest_status: latest.status,
    scout_session_id: text(row.scout_session_id) || null,
    start_mode: text(row.start_mode) || text(record(row.settings)?.start_mode) || null,
    setting_up: row.setting_up === true,
    setup_estimate: text(row.setup_estimate) || null,
    ...(Object.prototype.hasOwnProperty.call(row, "intake") ? { intake: parseIntake(row.intake) ?? undefined } : {}),
  };
}

export function parseCards(value: unknown): SequenceCard[] {
  const row = record(value);
  const list = Array.isArray(value) ? value : Array.isArray(row?.sequences) ? row.sequences : [];
  return list.map(parseCard).filter((item): item is SequenceCard => item !== null);
}

export function canEditFlag(value: unknown): boolean {
  const row = record(value);
  return row?.can_edit === true;
}

/** Clients do not receive internal, and a save must not send it back. */
export function parseSteps(value: unknown): SequenceStep[] {
  if (!Array.isArray(value)) return [];
  const steps: SequenceStep[] = [];
  for (const item of value) {
    const row = record(item);
    if (!row) continue;
    const key = text(row.key);
    if (!key) continue;
    const lane = text(row.lane);
    const settings = record(row.client_settings) ?? {};
    const clean: Record<string, unknown> = {};
    for (const [field, fieldValue] of Object.entries(settings)) {
      if (HIDDEN_FIELD.test(field) || field === "connection_status" || field === "directory_codes") continue;
      clean[field] = fieldValue;
    }
    const estimate = text(row.setup_estimate);
    steps.push({
      key,
      lane: LANE_IDS.has(lane) ? lane : "buying_moments",
      type: text(row.type) || "qualify",
      client_label: text(row.client_label) || "Untitled step",
      client_settings: clean,
      ...(row.setting_up === true ? { setting_up: true } : {}),
      ...(estimate ? { setup_estimate: estimate } : {}),
    });
  }
  return steps;
}

export function parseVersion(value: unknown): SequenceVersion | null {
  const row = record(value);
  if (!row) return null;
  const versionId = text(row.version_id);
  if (!versionId && typeof row.version !== "number") return null;
  const settings = record(row.settings) ?? record(row.client_settings) ?? {};
  const clean: Record<string, unknown> = {};
  for (const [field, fieldValue] of Object.entries(settings)) {
    if (!HIDDEN_FIELD.test(field)) clean[field] = fieldValue;
  }
  return {
    version_id: versionId,
    version: typeof row.version === "number" ? row.version : 0,
    status: text(row.status),
    steps: parseSteps(row.steps),
    settings: clean,
  };
}

function withoutSignalIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => withoutSignalIds(item));
  const row = record(value);
  if (!row) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(row)) {
    if (key === "signal_id" || key === "signal_ids") continue;
    out[key] = withoutSignalIds(item);
  }
  return out;
}

/** Client settings. signal_chain keeps its shape and drops signal ids. */
export function clientSequenceSettings(settings: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [field, fieldValue] of Object.entries(settings)) {
    if (HIDDEN_FIELD.test(field) || field === "connection_status" || field === "directory_codes") continue;
    clean[field] = field === "signal_chain" ? withoutSignalIds(fieldValue) : fieldValue;
  }
  return clean;
}

export function definitionForSave(steps: SequenceStep[], settings: Record<string, unknown>): Record<string, unknown> {
  const cleanSettings: Record<string, unknown> = {};
  for (const [field, fieldValue] of Object.entries(settings)) {
    if (!HIDDEN_FIELD.test(field)) cleanSettings[field] = fieldValue;
  }
  return {
    settings: cleanSettings,
    steps: orderedSteps(steps).map((step) => ({
      key: step.key,
      lane: LANE_IDS.has(step.lane) ? step.lane : "buying_moments",
      type: step.type,
      client_label: step.client_label.trim() || "Untitled step",
      client_settings: step.client_settings,
    })),
  };
}

export function orderedSteps(steps: SequenceStep[]): SequenceStep[] {
  return LANES.flatMap((lane) => steps.filter((step) => step.lane === lane.id));
}

/** Drop on a lane id (`lane:good_fit`) or on another step. Keys stay put. */
export function placeStep(steps: SequenceStep[], activeKey: string, overId: string): SequenceStep[] {
  const active = steps.find((step) => step.key === activeKey);
  if (!active || !overId || overId === activeKey) return steps;
  const laneId = overId.startsWith("lane:") ? overId.slice("lane:".length) : "";
  const overStep = steps.find((step) => step.key === overId);
  const targetLane = laneId || overStep?.lane || "";
  if (!LANE_IDS.has(targetLane)) return steps;
  const rest = steps.filter((step) => step.key !== activeKey);
  const moved = { ...active, lane: targetLane };
  if (laneId) {
    const last = rest.reduce((found, step, index) => (step.lane === targetLane ? index : found), -1);
    const next = rest.slice();
    if (last < 0) next.push(moved);
    else next.splice(last + 1, 0, moved);
    return next;
  }
  const overIndex = rest.findIndex((step) => step.key === overId);
  if (overIndex < 0) return steps;
  // Dropping on a step further down the same lane puts the step after it. Anywhere else it goes before.
  const sameLane = active.lane === targetLane;
  const before = steps.findIndex((step) => step.key === activeKey) < steps.findIndex((step) => step.key === overId);
  const next = rest.slice();
  next.splice(sameLane && before ? overIndex + 1 : overIndex, 0, moved);
  return next;
}

/**
 * One place up or down in the running order of the lanes. At the top or bottom of a lane the step
 * crosses into the next lane (the end of the lane above, or the start of the lane below). Touch and
 * keyboard users move steps with this instead of dragging. Returns the same array when it cannot move.
 */
export function nudgeStep(steps: SequenceStep[], key: string, direction: "up" | "down"): SequenceStep[] {
  const ordered = orderedSteps(steps);
  const index = ordered.findIndex((step) => step.key === key);
  if (index < 0) return steps;
  const step = ordered[index];
  const laneIndex = LANES.findIndex((lane) => lane.id === step.lane);
  const neighbour = ordered[direction === "up" ? index - 1 : index + 1];
  if (neighbour && neighbour.lane === step.lane) {
    const next = ordered.slice();
    next[index] = neighbour;
    next[direction === "up" ? index - 1 : index + 1] = step;
    return next;
  }
  const targetLane = LANES[laneIndex + (direction === "up" ? -1 : 1)];
  if (!targetLane) return steps;
  const rest = ordered.filter((item) => item.key !== key);
  const moved = { ...step, lane: targetLane.id };
  if (direction === "up") {
    const last = rest.reduce((found, item, at) => (item.lane === targetLane.id ? at : found), -1);
    if (last < 0) {
      const firstAfter = rest.findIndex((item) => LANES.findIndex((lane) => lane.id === item.lane) > laneIndex - 1);
      rest.splice(firstAfter < 0 ? rest.length : firstAfter, 0, moved);
    } else rest.splice(last + 1, 0, moved);
  } else {
    const first = rest.findIndex((item) => item.lane === targetLane.id);
    if (first >= 0) rest.splice(first, 0, moved);
    else {
      const firstAfter = rest.findIndex((item) => LANES.findIndex((lane) => lane.id === item.lane) > laneIndex + 1);
      rest.splice(firstAfter < 0 ? rest.length : firstAfter, 0, moved);
    }
  }
  return rest;
}

const PAID_CONTACT_PROVIDERS = new Set(["fullenrich", "apollo", "hunter", "lusha"]);

function looksUpPaidContacts(step: SequenceStep & { internal?: Record<string, unknown> | null }): boolean {
  if (step.type === "find_contacts") return true;
  const internal = step.internal;
  if (!internal || typeof internal !== "object") return false;
  const names: unknown[] = [];
  if (Array.isArray(internal.providers)) names.push(...internal.providers);
  if (typeof internal.provider === "string") names.push(internal.provider);
  if (Array.isArray(internal.sources)) {
    for (const source of internal.sources) {
      if (source && typeof source === "object") names.push((source as Record<string, unknown>).provider);
    }
  }
  return names.some((name) => typeof name === "string" && PAID_CONTACT_PROVIDERS.has(name.trim().toLowerCase()));
}

/**
 * The engine refuses to save a lead pipeline that looks up paid contact details before it has checked
 * the company is a good fit, so nobody pays for contacts at firms that do not match. This is the same
 * rule in plain words, so it can be shown next to Save before the engine says no. Null when the order is fine.
 */
export function contactOrderIssue(steps: SequenceStep[]): string | null {
  const ordered = orderedSteps(steps);
  const firstFit = ordered.findIndex((step) => step.type === "qualify");
  for (let index = 0; index < ordered.length; index += 1) {
    const step = ordered[index];
    if (!looksUpPaidContacts(step)) continue;
    const name = `"${step.client_label.trim() || "Untitled step"}"`;
    if (firstFit < 0) return `${name} finds contact details, so the pipeline needs a Qualify step before it. Add one above ${name}.`;
    if (index <= firstFit) {
      const fit = `"${ordered[firstFit].client_label.trim() || "Untitled step"}"`;
      return `${name} finds contact details, so it has to come after ${fit}, which checks the company is a good fit. Move ${name} below ${fit}, or ${fit} above ${name}.`;
    }
  }
  return null;
}

export function newStepKey(steps: SequenceStep[]): string {
  const used = new Set(steps.map((step) => step.key));
  for (let index = steps.length + 1; index < steps.length + 50; index += 1) {
    const key = `step${index}`;
    if (!used.has(key)) return key;
  }
  return `check${Date.now().toString(36)}`.slice(0, 40);
}

export function stepTypeLabel(type: string): string {
  return STEP_TYPES.find((item) => item.id === type)?.label || type.replaceAll("_", " ");
}

/** Audience-led sequences rename the first lane. There is no fifth lane. */
export function laneLabel(id: string, startMode?: string | null): string {
  if (id === "buying_moments" && startMode === "audience_led") return "Who we watch, and when";
  return LANES.find((lane) => lane.id === id)?.label || "Buying moments";
}

export function startModeLabel(mode: string | null | undefined): string | null {
  if (mode === "audience_led") return "Audience-led";
  if (mode === "event_led") return "Event-led";
  return null;
}

export function watchlistActionLabel(action: string | null | undefined): string | null {
  if (action === "wait_for_signal") return "Wait for a buying moment";
  if (action === "enrich_now") return "Introduce them now";
  return null;
}

export function settingLabel(key: string): string {
  if (key === "start_mode") return "Start";
  if (key === "watchlist_action") return "Next step";
  return key.replaceAll("_", " ");
}

export function settingValueLabel(key: string, value: string): string {
  if (key === "start_mode") return startModeLabel(value) || value;
  if (key === "watchlist_action") return watchlistActionLabel(value) || value;
  return value;
}

export function isStepType(type: string): type is StepTypeId {
  return TYPE_IDS.has(type);
}

export function suggestedLink(settings: Record<string, unknown> | null | undefined): { client_label: string; link_kind: string } | null {
  const row = record(settings?.suggested_link);
  const label = text(row?.client_label);
  if (!label) return null;
  const kind = text(row?.link_kind);
  return {
    client_label: label,
    link_kind: kind === "leads_sold_to" || kind === "feeds" || kind === "related" ? kind : "related",
  };
}

export function linkCallArgs(input: { sequenceId: string; linked: string | null; kind?: string; linkBack?: boolean }): Record<string, unknown> {
  return {
    p_sequence_id: input.sequenceId,
    p_linked_sequence: input.linked,
    p_link_kind: input.kind || "leads_sold_to",
    p_link_back: input.linkBack === true,
  };
}

export type SeatNotification = {
  id: string;
  kind: string | null;
  title: string;
  body: string;
  ref: string | null;
  sequenceId: string | null;
  versionId: string | null;
  clientId: string | null;
  bookingRef: string | null;
  callRequestId: string | null;
  at: string | null;
  readAt: string | null;
};

export function parseNotifications(value: unknown): SeatNotification[] {
  if (!Array.isArray(value)) return [];
  const notes: SeatNotification[] = [];
  for (const item of value) {
    const row = record(item);
    if (!row) continue;
    const id = text(row.notification_id);
    if (!id) continue;
    notes.push({
      id,
      kind: text(row.kind) || null,
      title: text(row.title) || "Update",
      body: text(row.body),
      ref: text(row.ref) || null,
      sequenceId: text(row.sequence_id) || null,
      versionId: text(row.version_id) || null,
      clientId: text(row.client_id) || null,
      bookingRef: text(row.booking_ref) || null,
      callRequestId: text(row.call_request_id) || null,
      at: text(row.created_at) || null,
      readAt: text(row.read_at) || null,
    });
  }
  return notes;
}

export function statusLabel(status: string): string {
  return SEQUENCE_STATUSES.find((item) => item.id === status)?.label || status.replaceAll("_", " ");
}

export function pendingLabel(status: string | null): string | null {
  if (!status) return null;
  return `Update ${statusLabel(status).toLowerCase()}`;
}

export function linkKindLabel(kind: string): string {
  if (kind === "leads_sold_to") return "Leads sold to";
  if (kind === "feeds") return "Feeds";
  if (kind === "related") return "Related";
  return kind ? kind.replaceAll("_", " ") : "Linked";
}

export function refVersion(card: Pick<SequenceCard, "ref" | "latest_version" | "live_version">): string {
  const version = card.latest_version ?? card.live_version;
  if (!card.ref) return version ? `v${version}` : "";
  return version ? `${card.ref} · v${version}` : card.ref;
}

/** Only a live sequence has a lead count. Null means the count is not for this status. */
export function leadsLine(card: Pick<SequenceCard, "status" | "leads_last_30_days">): string | null {
  if (card.status !== "live" || card.leads_last_30_days == null) return null;
  const count = card.leads_last_30_days;
  return count === 1 ? "1 lead in the last 30 days" : `${count} leads in the last 30 days`;
}

export const SEQUENCE_COUNT_WINDOW = "Last 30 days";

export function pipelineLine(count: number): string {
  return count === 1 ? "1 going into the pipeline" : `${count} going into the pipeline`;
}

export function readyLine(count: number): string {
  return count === 1 ? "1 ready to work" : `${count} ready to work`;
}

export type SequenceCountView =
  | { kind: "fallback"; text: string }
  | { kind: "split"; pipeline: string; ready: string; readyHref: "/leads" | null };

/**
 * Two counts when 0089b sent them. The old single line when those keys are
 * absent. Nothing when the sequence is not live.
 */
export function sequenceCountView(card: Pick<SequenceCard, "status" | "leads_last_30_days" | "in_pipeline_last_30_days" | "ready_last_30_days">): SequenceCountView | null {
  const pipeline = card.in_pipeline_last_30_days;
  const ready = card.ready_last_30_days;
  if (pipeline === undefined || ready === undefined) {
    const text = leadsLine(card);
    return text ? { kind: "fallback", text } : null;
  }
  if (card.status !== "live" || pipeline === null || ready === null) return null;
  return {
    kind: "split",
    pipeline: pipelineLine(pipeline),
    ready: readyLine(ready),
    readyHref: ready > 0 ? "/leads" : null,
  };
}

export function displayTitle(card: Pick<SequenceCard, "name" | "client_label">): string {
  return card.client_label || card.name || "Lead pipeline";
}

export function archiveAllowed(status: string): boolean {
  return status !== "live";
}

export function stepsEditable(versionStatus: string | null, sequenceStatus: string): boolean {
  if (versionStatus === "draft" || versionStatus === "changes_requested") return true;
  if (versionStatus === "awaiting_approval") return false;
  return sequenceStatus === "live" || sequenceStatus === "paused" || sequenceStatus === "draft";
}

export function needsLiveEditFirst(versionStatus: string | null, sequenceStatus: string): boolean {
  if (versionStatus === "draft" || versionStatus === "changes_requested") return false;
  return sequenceStatus === "live" || sequenceStatus === "paused";
}

export type DiffLine = { kind: "added" | "removed" | "moved" | "changed" | "settings" | "link"; text: string };

function linkEnd(value: unknown): string {
  if (value == null) return "no link";
  const row = record(value);
  if (!row) return "no link";
  const name = text(row.client_label) || text(row.name) || text(row.ref) || "a lead pipeline";
  const kind = text(row.kind);
  return kind ? `${name} (${linkKindLabel(kind)})` : name;
}

export function parsePendingLink(value: unknown): PendingLink | null {
  const row = record(value);
  if (!row) return null;
  if (row.to == null) return { toLabel: null, kind: "" };
  const to = record(row.to);
  if (!to) return { toLabel: null, kind: "" };
  return {
    toLabel: text(to.client_label) || text(to.name) || text(to.ref) || "Another lead pipeline",
    kind: text(to.kind),
  };
}

export function pendingLinkLine(link: PendingLink | null): string | null {
  if (!link) return null;
  if (!link.toLabel) return `${LINK_AWAITING}. The link will be removed.`;
  const kind = link.kind ? ` (${linkKindLabel(link.kind)})` : "";
  return `${LINK_AWAITING}: ${link.toLabel}${kind}`;
}

/** What set_sequence_link says back: set now, waiting for approval, or a skipped link back. */
export function linkResultNotice(data: unknown): string {
  const row = record(data) ?? {};
  const link = record(row.link) ?? {};
  const status = text(link.status);
  const waiting = row.pending_approval === true || status === "pending_approval";
  const parts = [waiting ? `${LINK_AWAITING}.` : "Link saved."];
  const back = link.link_back;
  if (back === "set" || back === true) parts.push("The other lead pipeline links back.");
  else if (back === "pending_approval") parts.push("The link back is awaiting approval.");
  else if (typeof back === "string" && /^skipped\b/i.test(back)) {
    const reason = back.replace(/^skipped:\s*/i, "").trim();
    parts.push(reason ? `Link back was skipped: ${reason}.` : "Link back was skipped.");
  }
  return parts.join(" ");
}

export function diffLines(value: unknown): DiffLine[] {
  const row = record(value);
  if (!row) return [];
  const lines: DiffLine[] = [];
  for (const item of Array.isArray(row.added) ? row.added : []) {
    const step = record(item);
    lines.push({ kind: "added", text: text(step?.client_label) || "New step" });
  }
  for (const item of Array.isArray(row.removed) ? row.removed : []) {
    const step = record(item);
    lines.push({ kind: "removed", text: text(step?.client_label) || "Removed step" });
  }
  for (const item of Array.isArray(row.moved) ? row.moved : []) {
    const step = record(item);
    lines.push({ kind: "moved", text: text(step?.client_label) || "Moved step" });
  }
  for (const item of Array.isArray(row.changed) ? row.changed : []) {
    const step = record(item);
    const fields = record(step?.fields) ?? {};
    const names = Object.keys(fields).filter((field) => !HIDDEN_FIELD.test(field));
    const label = text(step?.client_label) || "Step";
    lines.push({ kind: "changed", text: names.length ? `${label}: ${names.join(", ")}` : label });
  }
  const settings = record(row.settings_changed);
  if (settings) {
    const names = Object.keys(settings).filter((field) => !HIDDEN_FIELD.test(field));
    if (names.length) lines.push({ kind: "settings", text: `Settings: ${names.join(", ")}` });
  }
  const linkChange = record(row.link_changed);
  if (linkChange) lines.push({ kind: "link", text: `Link: ${linkEnd(linkChange.from)} → ${linkEnd(linkChange.to)}` });
  return lines;
}

export function parseComments(value: unknown): SequenceComment[] {
  if (!Array.isArray(value)) return [];
  const comments: SequenceComment[] = [];
  for (const item of value) {
    const row = record(item);
    if (!row) continue;
    if (text(row.visibility) === "internal") continue;
    const body = text(row.body);
    if (!body) continue;
    comments.push({
      id: text(row.comment_id) || body,
      body,
      at: text(row.created_at) || null,
      author: personName(row.author) || personName(row.created_by) || text(row.actor),
      step_key: text(row.step_key) || null,
    });
  }
  return comments;
}

export function parseEvents(value: unknown): SequenceEvent[] {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => {
    const row = record(item) ?? {};
    const action = text(row.action) || "comment";
    return {
      id: text(row.event_id) || `${action}-${index}`,
      action: statusLabel(action),
      at: text(row.created_at) || text(row.at) || null,
      actor: personName(row.actor) || personName(row.created_by),
      note: text(row.note) || text(row.body),
    };
  });
}

export function queueTabs(counts: unknown): Array<{ id: string; label: string; count: number }> {
  const row = record(counts) ?? {};
  const order = ["awaiting_approval", "changes_requested", "draft", "rejected", "live", "withdrawn", "superseded"];
  const ids = [...order.filter((id) => id in row), ...Object.keys(row).filter((id) => !order.includes(id))];
  const tabs = ids.map((id) => ({
    id,
    label: statusLabel(id),
    count: typeof row[id] === "number" ? row[id] : 0,
  }));
  if (!tabs.some((tab) => tab.id === "awaiting_approval")) {
    tabs.unshift({ id: "awaiting_approval", label: "Awaiting approval", count: 0 });
  }
  return tabs;
}

export function setupTasks(value: string): string[] | undefined {
  const tasks = value.split("\n").map((line) => line.trim()).filter(Boolean);
  return tasks.length ? tasks : undefined;
}

/** Staff-only source detail. Client pages must not call this. */
export function staffSourceLines(step: unknown): string[] {
  const row = record(step);
  const internal = record(row?.internal);
  if (!internal) return [];
  const lines: string[] = [];
  const code = text(internal.directory_code);
  if (code) lines.push(`Directory: ${code}`);
  const custom = record(internal.custom_source);
  if (custom) lines.push(`Custom: ${text(custom.name) || "Unnamed"}`);
  const adapter = text(row?.adapter_status) || text(internal.adapter_status);
  if (adapter) lines.push(`Adapter: ${adapter.replaceAll("_", " ")}`);
  return lines;
}
