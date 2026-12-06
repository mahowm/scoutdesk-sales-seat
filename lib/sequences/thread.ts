import { splitStoredDraft } from "@/lib/scout/v2/draft";

const LONDON = "Europe/London";

export type ThreadVersion = {
  version_id: string;
  version: number;
  status: string;
  status_label: string;
  decision_note: string | null;
  reject_reason: string | null;
  went_live_at: string | null;
  is_latest: boolean;
};

export type ThreadSession = {
  scout_session_id: string;
  purpose: string;
  status: string;
  created_at: string | null;
  started_by: string;
  by_you: boolean;
  message_count: number;
  messages_visible: boolean;
  can_write: boolean;
  version: ThreadVersion | null;
};

export type ThreadMessage = {
  message_id: number;
  role: "user" | "assistant";
  content: string;
  scout_session_id: string;
};

export type ThreadEditor = {
  scout_session_id: string;
  started_by: string;
  since: string | null;
  last_message_at: string | null;
};

export type ContinueInfo = {
  can_continue: boolean;
  blocked_reason: string | null;
  resumes_session_id: string | null;
};

export type PipelineThreadView = {
  sequence_id: string;
  sessions: ThreadSession[];
  messages: ThreadMessage[];
  has_more: boolean;
  next_before: number | null;
  editing_now: ThreadEditor[];
  continue: ContinueInfo;
};

export type ThreadSection = {
  id: string;
  divider: string;
  chip: string;
  note: string | null;
  hidden: boolean;
  canWrite: boolean;
  messages: Array<{ id: string; role: "user" | "assistant"; text: string }>;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function messageId(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim());
  return null;
}

function versionOf(value: unknown): ThreadVersion | null {
  const row = asRecord(value);
  if (!row) return null;
  const version = typeof row.version === "number" ? row.version : null;
  if (version == null) return null;
  return {
    version_id: text(row.version_id),
    version,
    status: text(row.status),
    status_label: text(row.status_label),
    decision_note: text(row.decision_note) || null,
    reject_reason: text(row.reject_reason) || null,
    went_live_at: text(row.went_live_at) || null,
    is_latest: row.is_latest === true,
  };
}

function sessionOf(value: unknown): ThreadSession | null {
  const row = asRecord(value);
  const id = text(row?.scout_session_id);
  if (!row || !id) return null;
  return {
    scout_session_id: id,
    purpose: text(row.purpose),
    status: text(row.status),
    created_at: text(row.created_at) || null,
    started_by: text(row.started_by),
    by_you: row.by_you === true,
    message_count: typeof row.message_count === "number" ? row.message_count : 0,
    messages_visible: row.messages_visible !== false,
    can_write: row.can_write === true,
    version: versionOf(row.version),
  };
}

function messageOf(value: unknown): ThreadMessage | null {
  const row = asRecord(value);
  const id = messageId(row?.message_id);
  const sessionId = text(row?.scout_session_id);
  const role = row?.role === "assistant" ? "assistant" : row?.role === "user" ? "user" : null;
  if (!row || id == null || !sessionId || !role) return null;
  return { message_id: id, role, content: typeof row.content === "string" ? row.content : "", scout_session_id: sessionId };
}

function editorOf(value: unknown): ThreadEditor | null {
  const row = asRecord(value);
  const id = text(row?.scout_session_id);
  if (!row || !id) return null;
  return {
    scout_session_id: id,
    started_by: text(row.started_by) || "Someone",
    since: text(row.since) || null,
    last_message_at: text(row.last_message_at) || null,
  };
}

export function parsePipelineThread(value: unknown): PipelineThreadView {
  const row = asRecord(value) ?? {};
  const sequence = asRecord(row.sequence);
  const info = asRecord(row.continue);
  return {
    sequence_id: text(sequence?.sequence_id),
    sessions: Array.isArray(row.sessions) ? row.sessions.flatMap((item) => {
      const session = sessionOf(item);
      return session ? [session] : [];
    }) : [],
    messages: Array.isArray(row.messages) ? row.messages.flatMap((item) => {
      const message = messageOf(item);
      return message ? [message] : [];
    }) : [],
    has_more: row.has_more === true,
    next_before: messageId(row.next_before),
    editing_now: Array.isArray(row.editing_now) ? row.editing_now.flatMap((item) => {
      const editor = editorOf(item);
      return editor ? [editor] : [];
    }) : [],
    continue: {
      can_continue: info?.can_continue === true,
      blocked_reason: text(info?.blocked_reason) || null,
      resumes_session_id: text(info?.resumes_session_id) || null,
    },
  };
}

/** Older page first. A message already on screen is kept once. */
export function mergeThread(current: PipelineThreadView, older: PipelineThreadView): PipelineThreadView {
  const seen = new Set(current.messages.map((item) => item.message_id));
  const messages = [...older.messages.filter((item) => !seen.has(item.message_id)), ...current.messages]
    .sort((a, b) => a.message_id - b.message_id);
  return { ...current, messages, has_more: older.has_more, next_before: older.next_before };
}

export function londonDay(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, day: "numeric", month: "short" }).format(date);
}

export function londonTime(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
}

export function versionChip(version: ThreadVersion | null): string {
  if (!version) return "";
  if (version.status === "superseded" && version.went_live_at) return "Was live";
  return version.status_label;
}

export function versionNote(version: ThreadVersion | null): string | null {
  if (!version) return null;
  if (version.status === "changes_requested" && version.decision_note) return version.decision_note;
  if (version.status === "rejected" && version.reject_reason) return version.reject_reason;
  return null;
}

export function sessionDivider(session: ThreadSession, index: number): string {
  const who = session.by_you ? "You" : (session.started_by || "Someone");
  const version = session.version ? `Version ${session.version.version}` : "";
  return [`Chat ${index + 1}`, londonDay(session.created_at), who, version, versionChip(session.version)].filter(Boolean).join(" · ");
}

/** Past chats are text. A suggestions fence is not a button, and a draft fence is not shown raw. */
export function threadMessageText(content: string): string {
  const withoutSuggestions = content.replace(/```suggestions[\s\S]*?```/gi, "");
  return splitStoredDraft(withoutSuggestions).reply.trim();
}

export function threadSections(thread: PipelineThreadView): ThreadSection[] {
  return thread.sessions.map((session, index) => {
    const hidden = !session.messages_visible;
    const messages = hidden ? [] : thread.messages
      .filter((item) => item.scout_session_id === session.scout_session_id)
      .map((item) => ({ id: String(item.message_id), role: item.role, text: threadMessageText(item.content) }));
    return {
      id: session.scout_session_id,
      divider: sessionDivider(session, index),
      chip: versionChip(session.version),
      note: versionNote(session.version),
      hidden,
      canWrite: session.can_write,
      messages,
    };
  });
}

export function continueBlockedLine(reason: string | null): string {
  if (reason === "awaiting_approval") return "This version is waiting for approval. Withdraw it to keep editing.";
  if (reason === "archived") return "This lead pipeline is archived, so it can't be changed.";
  if (reason === "no_edit_rights") return "You can view this lead pipeline but not change it.";
  if (reason === "read_only_act_as") return "You're viewing as this client in read-only mode.";
  return "You can't change this lead pipeline right now.";
}

export function editingLines(editors: ThreadEditor[]): string[] {
  return editors.map((editor) => {
    const when = londonTime(editor.last_message_at || editor.since);
    const name = editor.started_by || "Someone";
    return when
      ? `${name} is also editing this lead pipeline (last active ${when}).`
      : `${name} is also editing this lead pipeline.`;
  });
}

const WELCOME_CHIPS = ["More leads", "Better-fitting leads", "Change who we contact"] as const;
const CHANGE_CHIPS = ["Yes, sort that", "Something else first"] as const;

export type OpenChangeRequest = {
  version: number | null;
  version_id: string | null;
  decision_note: string | null;
  review_reason: string | null;
  decided_at: string | null;
};

export type EditBasis = {
  version: number | null;
  status: string;
  why: string;
};

/** The reviewer's words only. review_reason is a staff code and stays off the page. */
export function clientChangeNote(note: string | null | undefined): string | null {
  const cleaned = (note || "").replace(/\s+/g, " ").trim();
  return cleaned || null;
}

/** One full stop after the quote, even when the staff note already ends with one. */
export function quotedChangeNote(note: string): string {
  const body = note.replace(/[.?!…]+$/u, "").trim();
  return `"${body}".`;
}

export function openChangeRequestFrom(value: unknown): OpenChangeRequest | null {
  const row = asRecord(value);
  if (!row) return null;
  return {
    version: typeof row.version === "number" ? row.version : null,
    version_id: text(row.version_id) || null,
    decision_note: text(row.decision_note) || null,
    review_reason: text(row.review_reason) || null,
    decided_at: text(row.decided_at) || null,
  };
}

function openChangeNote(sessions: ThreadSession[]): string | null {
  const versions = sessions.flatMap((session) => (session.version ? [session.version] : []));
  const requested = versions.filter((version) => version.status === "changes_requested" && version.decision_note);
  const latest = requested.find((version) => version.is_latest) ?? [...requested].sort((a, b) => b.version - a.version)[0];
  return latest?.decision_note ?? null;
}

/**
 * The welcome already on screen, rebuilt from start_sequence_edit and scout_pipeline_thread.
 * Client text is not an input. The open change request wins over an older version note.
 */
export function serverContinuation(start: unknown, thread: unknown): { line: string; note: string } {
  const openChange = openChangeRequestFrom(asRecord(start)?.open_change_request);
  const sessions = parsePipelineThread(thread).sessions;
  const note = clientChangeNote(openChange?.decision_note) || clientChangeNote(openChangeNote(sessions)) || "";
  return { line: continuationWelcome(sessions, openChange).line, note };
}

/** A fresh continuation chat. The note comes from open_change_request when the start call sent one. */
export function continuationWelcome(sessions: ThreadSession[], openChange?: OpenChangeRequest | null): { line: string; chips: string[] } {
  const note = clientChangeNote(openChange?.decision_note) || clientChangeNote(openChangeNote(sessions));
  if (note) {
    return {
      line: `Welcome back. Our team asked for a change: ${quotedChangeNote(note)} Shall I sort that first?`,
      chips: [...CHANGE_CHIPS],
    };
  }
  return {
    line: "Welcome back. I've got this lead pipeline and our earlier chats in front of me. What would you like to improve?",
    chips: [...WELCOME_CHIPS],
  };
}

export type StartEditResult = {
  applied?: boolean;
  scout_session_id?: string;
  reused_session?: boolean;
  version?: number;
  version_id?: string;
  other_editors?: ThreadEditor[];
};

export function startEditOutcome(input: {
  data: unknown;
  errorCode?: string | null;
  errorMessage?: string | null;
}): { ok: true; sessionId: string; reused: boolean; version: number | null; versionId: string | null; editors: ThreadEditor[]; openChange: OpenChangeRequest | null } | { ok: false; line: string } {
  const code = input.errorCode || "";
  const message = input.errorMessage || "";
  if (code === "55000" || /awaiting approval/i.test(message)) return { ok: false, line: continueBlockedLine("awaiting_approval") };
  if (code === "42501" || /read[-_ ]?only/i.test(message)) return { ok: false, line: continueBlockedLine("read_only_act_as") };
  const row = asRecord(input.data);
  if (row?.applied === false) return { ok: false, line: continueBlockedLine("read_only_act_as") };
  const sessionId = text(row?.scout_session_id);
  if (!sessionId) return { ok: false, line: continueBlockedLine(null) };
  return {
    ok: true,
    sessionId,
    reused: row?.reused_session === true,
    version: typeof row?.version === "number" ? row.version : null,
    versionId: text(row?.version_id) || null,
    editors: Array.isArray(row?.other_editors) ? row.other_editors.flatMap((item) => {
      const editor = editorOf(item);
      return editor ? [editor] : [];
    }) : [],
    openChange: openChangeRequestFrom(row?.open_change_request),
  };
}

/** The welcome is already on screen. Put it in the model context once, ahead of the client's reply. */
export function withShownWelcome(messages: Array<{ role: "user" | "assistant"; content: string }>, welcome: string): Array<{ role: "user" | "assistant"; content: string }> {
  const line = welcome.trim();
  if (!line) return messages;
  const snippet = line.slice(0, 80);
  if (messages.some((item) => item.content.includes(snippet))) return messages;
  return [
    { role: "user", content: "The client is continuing this lead pipeline. The next message is already on screen. Answer what they say next, and do not repeat that message." },
    { role: "assistant", content: line },
    ...messages,
  ];
}

export function liveChatPlan(
  outcome: { sessionId: string; reused: boolean; openChange?: OpenChangeRequest | null },
  sessions: ThreadSession[],
): { sessionId: string; continuation: { line: string; chips: string[] } | null } {
  return {
    sessionId: outcome.sessionId,
    continuation: outcome.reused ? null : continuationWelcome(sessions, outcome.openChange),
  };
}

export function threadErrorCopy(code: string | null): { kind: "missing" | "signin" | "other"; text: string } {
  if (code === "P0002") return { kind: "missing", text: "We couldn't find that lead pipeline." };
  if (code === "42501") return { kind: "signin", text: "Please sign in again to see this lead pipeline." };
  return { kind: "other", text: "This chat history could not be loaded." };
}

export const TEAM_CHAT_LINE = "ScoutDesk team worked on this version.";
