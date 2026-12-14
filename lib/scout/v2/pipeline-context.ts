import type { ScoutStore } from "@/lib/scout/idempotency";

/** Backstop under the server cap. The playbook block stays a separate cache prefix. */
export const PIPELINE_CONTEXT_MAX = 12_000;

const STEP_FIELDS = ["key", "lane", "type", "label", "required", "state", "reason"] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function lengthOf(value: unknown): number {
  return JSON.stringify(value).length;
}

/** pipeline_context from scout_get_context. An error or null means no block. */
export function readPipelineContext(context: unknown): { value: unknown | null; error: string | null } {
  const row = asRecord(context);
  if (!row || !Object.prototype.hasOwnProperty.call(row, "pipeline_context") || row.pipeline_context == null) {
    return { value: null, error: null };
  }
  const pipeline = asRecord(row.pipeline_context);
  if (pipeline && typeof pipeline.error === "string" && pipeline.error.trim()) {
    return { value: null, error: pipeline.error.trim() };
  }
  return { value: row.pipeline_context, error: null };
}

function dropLiveSteps(root: Record<string, unknown>) {
  const live = asRecord(asRecord(root.structure)?.live);
  if (live) delete live.steps;
}

function dropStageCounts(root: Record<string, unknown>) {
  const performance = asRecord(root.performance);
  if (performance) delete performance.stage_counts;
}

function cutText(value: unknown, max: number): string {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  return text.slice(0, max);
}

function trimEarlierSessions(root: Record<string, unknown>) {
  if (!Array.isArray(root.earlier_sessions)) return;
  root.earlier_sessions = root.earlier_sessions.slice(0, 3).map((item) => {
    const session = asRecord(item) ?? {};
    const next = { ...session };
    if (next.summary != null) {
      next.summary = cutText(next.summary, 200);
      delete next.last_messages;
      return next;
    }
    if (Array.isArray(next.last_messages)) {
      next.last_messages = next.last_messages.slice(-2).map((message) => {
        const row = asRecord(message) ?? {};
        return { role: row.role, text: cutText(row.text, 200) };
      });
    }
    return next;
  });
}

function trimRules(root: Record<string, unknown>) {
  const steps = asRecord(asRecord(root.structure)?.latest)?.steps;
  if (!Array.isArray(steps)) return;
  for (const item of steps) {
    const step = asRecord(item);
    if (!step || step.rule == null) continue;
    const encoded = typeof step.rule === "string" ? step.rule : JSON.stringify(step.rule);
    if (encoded.length > 300) step.rule = encoded.slice(0, 300);
  }
}

function dropOldStaffComments(root: Record<string, unknown>) {
  if (!Array.isArray(root.staff_comments)) return;
  const latest = asRecord(asRecord(root.structure)?.latest)?.version;
  if (typeof latest !== "number") return;
  root.staff_comments = root.staff_comments.filter((item) => asRecord(item)?.version === latest);
}

function dropBulk(root: Record<string, unknown>) {
  const latest = asRecord(asRecord(root.structure)?.latest);
  if (latest && Array.isArray(latest.steps)) {
    latest.steps = latest.steps.map((item) => {
      const step = asRecord(item) ?? {};
      const kept: Record<string, unknown> = {};
      for (const field of STEP_FIELDS) kept[field] = step[field];
      return kept;
    });
  }
  const structure = asRecord(root.structure);
  if (structure) {
    delete structure.live;
    delete structure.settings;
    delete structure.build_plan;
  }
  delete root.performance;
  delete root.earlier_sessions;
  delete root.staff_comments;
}

/**
 * Edit chats already have PIPELINE AS BUILT. Drop the duplicate step dump,
 * the live copy, settings, the build plan and the edit contract.
 */
export function editPipelineContext(value: unknown, max = PIPELINE_CONTEXT_MAX): string {
  const root = asRecord(clone(value));
  if (!root) return trimPipelineContext(value, max);
  delete root.edit_contract;
  const structure = asRecord(root.structure);
  if (structure) {
    delete structure.live;
    delete structure.settings;
    delete structure.build_plan;
    const latest = asRecord(structure.latest);
    if (latest) delete latest.steps;
  }
  return trimPipelineContext(root, max);
}

/**
 * Safety net. The server already caps pipeline_context at 12,000 characters.
 * change_requests, others_editing, and the latest step key, lane, type, label,
 * required, state and reason stay.
 */
export function trimPipelineContext(value: unknown, max = PIPELINE_CONTEXT_MAX): string {
  const root = asRecord(clone(value));
  if (!root) return JSON.stringify(value).slice(0, max);
  const passes = [dropLiveSteps, dropStageCounts, trimEarlierSessions, trimRules, dropOldStaffComments, dropBulk];
  for (const pass of passes) {
    if (lengthOf(root) <= max) break;
    pass(root);
  }
  const text = JSON.stringify(root);
  return text.length <= max ? text : text.slice(0, max);
}

/** The name already stored on the lead pipeline being edited. */
export function pipelineNameFromContext(context: unknown): { name: string; clientLabel: string } | null {
  const sequence = asRecord(asRecord(readPipelineContext(context).value)?.sequence);
  if (!sequence) return null;
  const name = typeof sequence.name === "string" ? sequence.name.trim() : "";
  const clientLabel = typeof sequence.client_label === "string" ? sequence.client_label.trim() : "";
  if (!name && !clientLabel) return null;
  return { name, clientLabel };
}

export function editTargetFromContext(context: unknown): { sequenceId: string; expectedVersion: number; versionId: string | null } | null {
  const pipeline = asRecord(readPipelineContext(context).value);
  const sequence = asRecord(pipeline?.sequence);
  const latest = asRecord(asRecord(pipeline?.structure)?.latest);
  const sequenceId = typeof sequence?.sequence_id === "string" ? sequence.sequence_id : "";
  const expectedVersion = typeof latest?.version === "number" ? latest.version : null;
  if (!sequenceId || expectedVersion == null) return null;
  return {
    sequenceId,
    expectedVersion,
    versionId: typeof latest?.version_id === "string" ? latest.version_id : null,
  };
}

export function sessionPurpose(context: unknown): string | null {
  const row = asRecord(context);
  if (!row) return null;
  if (typeof row.purpose === "string" && row.purpose.trim()) return row.purpose.trim();
  const session = asRecord(row.session) ?? asRecord(row.scout_session);
  return typeof session?.purpose === "string" && session.purpose.trim() ? session.purpose.trim() : null;
}

export type SessionPlaybook = {
  found: boolean;
  purpose: string | null;
  playbookVersion: number | null;
};

function playbookVersionOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Purpose and playbook_version on the scout_get_context payload, when the row is there. */
export function sessionPlaybookFromContext(context: unknown): SessionPlaybook {
  const row = asRecord(context);
  if (!row) return { found: false, purpose: null, playbookVersion: null };
  const session = asRecord(row.session) ?? asRecord(row.scout_session);
  const purpose = sessionPurpose(context);
  const version = playbookVersionOf(row.playbook_version) ?? (session ? playbookVersionOf(session.playbook_version) : null);
  const found = session != null
    || purpose != null
    || version != null
    || Object.prototype.hasOwnProperty.call(row, "purpose")
    || Object.prototype.hasOwnProperty.call(row, "playbook_version");
  return { found, purpose, playbookVersion: version };
}

/** The matching row from scout_list_sessions. */
export function sessionPlaybookFromList(data: unknown, sessionId: string): SessionPlaybook {
  const row = asRecord(data);
  const pools = [data, row?.sessions, row?.items];
  const rows = pools.flatMap((pool) => (Array.isArray(pool) ? pool : []));
  for (const item of rows) {
    const session = asRecord(item);
    const id = typeof session?.scout_session_id === "string" ? session.scout_session_id : typeof session?.id === "string" ? session.id : "";
    if (!session || id !== sessionId) continue;
    const purpose = typeof session.purpose === "string" && session.purpose.trim() ? session.purpose.trim() : null;
    return { found: true, purpose, playbookVersion: playbookVersionOf(session.playbook_version) };
  }
  return { found: false, purpose: null, playbookVersion: null };
}

/** The session row from context, filled from the list when the context omits a field. */
export function sessionPlaybookRow(context: unknown, listed: unknown, sessionId: string): SessionPlaybook {
  const fromContext = sessionPlaybookFromContext(context);
  const fromList = sessionId ? sessionPlaybookFromList(listed, sessionId) : { found: false, purpose: null, playbookVersion: null };
  if (!fromContext.found && !fromList.found) return { found: false, purpose: null, playbookVersion: null };
  return {
    found: true,
    purpose: fromList.purpose || fromContext.purpose,
    playbookVersion: fromList.playbookVersion ?? fromContext.playbookVersion,
  };
}

/** True when the row itself chooses the edition, so the transcript is not consulted. */
export function sessionStampDecides(row: SessionPlaybook): boolean {
  return row.purpose === "edit_sequence" || typeof row.playbookVersion === "number";
}

export function sessionPurposeFromList(data: unknown, sessionId: string): string | null {
  const row = asRecord(data);
  const pools = [data, row?.sessions, row?.items];
  const rows = pools.flatMap((pool) => (Array.isArray(pool) ? pool : []));
  for (const item of rows) {
    const session = asRecord(item);
    const id = typeof session?.scout_session_id === "string" ? session.scout_session_id : typeof session?.id === "string" ? session.id : "";
    if (id !== sessionId) continue;
    return typeof session?.purpose === "string" && session.purpose.trim() ? session.purpose.trim() : null;
  }
  return null;
}

/** Drop the pipeline dump from the memory blob so it is not sent twice. */
export function contextWithoutPipeline(context: unknown): unknown {
  const row = asRecord(context);
  if (!row) return context;
  const copy = { ...row };
  delete copy.pipeline_context;
  delete copy.current_sequence;
  return copy;
}

type StoredSnapshot = { text: string | null; visit?: string };

export function pipelineContextKey(userId: string, sessionId: string): string {
  return `pipeline-context/${userId}/session/${sessionId}`;
}

export type PipelineContextMemory = {
  recall(userId: string, sessionId: string): Promise<StoredSnapshot | null>;
  remember(userId: string, sessionId: string, snapshot: StoredSnapshot): Promise<void>;
};

export function pipelineContextMemoryFrom(store: ScoutStore): PipelineContextMemory {
  return {
    async recall(userId, sessionId) {
      if (!sessionId) return null;
      const found = await store.get(pipelineContextKey(userId, sessionId)) as Partial<StoredSnapshot> | null;
      if (!found || !Object.prototype.hasOwnProperty.call(found, "text")) return null;
      return { text: typeof found.text === "string" ? found.text : null, visit: typeof found.visit === "string" ? found.visit : "" };
    },
    async remember(userId, sessionId, snapshot) {
      if (!sessionId) return;
      await store.set(pipelineContextKey(userId, sessionId), { text: snapshot.text, visit: snapshot.visit || "" });
    },
  };
}

/**
 * One snapshot for this opening of the chat. The same visit reuses it so the
 * cache stays warm. A new or resumed chat sends a new visit and fetches again.
 * The live draft is not part of this snapshot.
 */
export function resolvePipelineSnapshot(
  stored: StoredSnapshot | null,
  context: unknown,
  visit = "",
): { text: string | null; store: boolean; loggedError: string | null } {
  if (stored && (!visit || stored.visit === visit)) return { text: stored.text, store: false, loggedError: null };
  const read = readPipelineContext(context);
  if (read.error) return { text: null, store: true, loggedError: read.error };
  if (read.value == null) return { text: null, store: true, loggedError: null };
  return { text: trimPipelineContext(read.value), store: true, loggedError: null };
}
