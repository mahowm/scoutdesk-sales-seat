import type { SupabaseClient } from "@supabase/supabase-js";
import sampleHandoff from "@/lib/scout/__fixtures__/qualintro-roof-owners.json";
import { clientStepLabels, extractHandoff, handoffPayloads, type HandoffSequence } from "@/lib/scout/handoff";
import { DRAFT_NOT_APPLIED_LINE, DRAFT_UNCHANGED_NOTE, draftStepLabel, draftStepSummary, draftWithKeys, normaliseDraftPatch, refusedDraftFields, unplacedPatchSteps } from "@/lib/scout/v2/draft-refusal";
import { describeTurnFailure, DRAFT_UPDATED_LINE } from "@/lib/scout/v2/turn-failure";
import { scoutHttpError } from "@/lib/scout/http";
import { supabaseWithSignal } from "@/lib/scout/abort";
import { ScoutCallTimeout, SCOUT_TIMEOUT_LINE } from "@/lib/scout/statement-retry";
import { TURN_BUDGET_MS } from "@/lib/scout/deadline";
import { completeScout, readScoutLlm, TIME_CAP_REPLY, type FetchImpl } from "@/lib/scout/llm";
import { hashJobId } from "@/lib/scout/log-id";
import { logScoutToolCall, type ToolLogDetail } from "@/lib/scout/tool-log";
import { EXPECTED_SQLSTATES, reportPortalError, submitFailedReport, turnCrashedReport, logRejectedReport } from "@/lib/errors/report";
import { logSubmitFailure, plainSubmitFailure, sqlstateOf } from "@/lib/scout/submit-failure";
import { EMPTY_REPLY } from "@/lib/scout/recover";
import { messageTooLong, scoutLimits, sharedLimiter, trimHistory, type ScoutMessage } from "@/lib/scout/limiter";
import { buildSystemPrompt } from "@/lib/scout/prompt";
import { modelSaveError, stripHidden } from "@/lib/scout/redact";
import { guardClientText, stripForClient } from "@/lib/scout/vendor-redact";
import { handoffHash, type SaveMemory, type SavedSequence, type WebsiteMemory } from "@/lib/scout/idempotency";
import { countedSearch, homeworkIsFresh, type HomeworkMemory, type SessionHomework } from "@/lib/scout/v2/homework";
import { sequencesFromTool, withoutUnsavedClaims } from "@/lib/scout/tool";
import { isBuildIntent, splitSuggestions } from "@/lib/scout/suggestions";
import {
  contextForMemory,
  HISTORY_DATA_NOTE,
  HISTORY_MODEL_CAP,
  historyFromContext,
  assistantClientMsgId,
  isScoutSessionId,
  listSessionsArgs,
  messagesForModel,
  modelMessagesFromHistory,
  recordAssistantTurn,
  scoutHistoryEnabled,
  scoutHistoryFailure,
} from "@/lib/scout/history";
import { callRequestEnabled } from "@/lib/scout/call-request";
import { normaliseWebsite, profileWebsiteEnabled } from "@/lib/sales/profile-website";
import { chooseWebsiteBrief, contextWithWebsite, mentionedWebsite, publicLookup, readClientWebsite, recordedClientWebsite } from "@/lib/scout/website";
import { resolvePlaybook, scoutPlaybook, transcriptEdition, V2_SAVED_LINE } from "@/lib/scout/v2/playbook";
import { finishAlignment } from "@/lib/scout/v2/align";
import { plainRpcStrings } from "@/lib/scout/v2/rpc-notices";
import { CLIENT_NOT_RUNNING_LINE, clientRunnabilityLine, mapRunnability } from "@/lib/scout/v2/pipeline-settings";
import { loadStepRunnability, runnabilityFromSave, runnabilitySubmitNote, spendRuleLines, type StepRunnabilityPreview } from "@/lib/scout/v2/runnability";
import { withCoverageSnapshot } from "@/lib/scout/v2/coverage";
import { mirrorEmptyProfileFields } from "@/lib/scout/v2/profile-mirror";
import { readExplicitPipelineSettings } from "@/lib/scout/v2/pipeline-settings";
import { scoutPromptParts, withClientProfile } from "@/lib/scout/v2/prompt";
import { serverContinuation, withShownWelcome } from "@/lib/sequences/thread";
import { contextWithoutPipeline, editPipelineContext, editTargetFromContext, pipelineNameFromContext, type PipelineContextMemory, readPipelineContext, resolvePipelineSnapshot, sessionPlaybookFromContext, sessionPlaybookRow, sessionPurpose, sessionPurposeFromList, sessionStampDecides } from "@/lib/scout/v2/pipeline-context";
import { droppedStepKeys, EDIT_SAVE_REFUSED_LINE, EDIT_STEP_DROP_TAG, EDIT_V1_SAVE_TAG, EDIT_CONFLICT_LINE, draftVersionFromStart, prepareEditDefinition, retainPipelineName, rpcErrorText, saveEditDraft, saveRoute, storedDraftStepKeys } from "@/lib/scout/edit-save";
import { EDIT_FULL_SAVE_TAG, EDIT_SOURCE_REDACT_TAG, emptyEditState, FULL_SAVE_ISSUE, pendingChangesText, proposeSequenceEdits, submitSequenceEdits, type EditChatState, type EditOpsMemory } from "@/lib/scout/v2/edit-ops";
import { EDIT_OPEN_LINE, EDIT_OPEN_TAG, loadEditMaterials, redactSourceNames } from "@/lib/scout/v2/pipeline-full";
import { handoffSaveIssue, internalSettingsShapeRejected, logRejectedInternalField, saveIssueForModel } from "@/lib/scout/v2/submit";
import { toolsForScoutChat } from "@/lib/scout/v2/tools";
import { getServerSeqVocabulary } from "@/lib/scout/v2/provider-fallback";
import { appendDraftFence, latestStoredDraft, type ScoutDraft, splitStoredDraft, visibleDraft } from "@/lib/scout/v2/draft";
import { classifiedIndustryKey, recordV2Research, sessionIndustryKey, setSessionIndustry, toolIndustryKey } from "@/lib/scout/v2/research-record";
import { loadIndustryShortlist, researchCompany, resolveSignalIds, searchSignals } from "@/lib/scout/v2/signals";
import { alignHandoff, applySignalResolution, clientVisibleStep, contactOrderRejected, ensureInsolvencySources, placeContactsAfterQualify, signalIdsIn, submitCountIssue } from "@/lib/scout/v2/submit";
import { confirmMemoryArgs, confirmMemoryUpdate, MEMORY_CARRY_ON, proposeMemoryArgs, proposeMemoryUpdate } from "@/lib/scout/v2/memory";
const CONFIRMATION = "Your lead pipeline is with our team for a final check.";

function draftSequence(input: unknown): HandoffSequence {
  const root = asRecord(input) ?? {};
  const listed = Array.isArray(root.sequences) ? asRecord(root.sequences[0]) : null;
  return normaliseDraftPatch((listed ?? asRecord(root.sequence) ?? root) as HandoffSequence);
}

function sequenceNames(sequences: Array<{ label?: string; ref?: string }>): string[] {
  return sequences.map((item) => item.label?.trim() || item.ref?.trim() || "").filter(Boolean);
}

/** Shown as soon as a new sequence is saved. No second model call. */
export function savedReviewConfirmation(sequences: Array<{ label?: string; ref?: string }>): string {
  const names = sequenceNames(sequences);
  const who = names.length === 0 ? "Your lead pipeline" : names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const verb = names.length > 1 ? "are" : "is";
  return `${who} ${verb} saved and with our team for review. We'll let you know when it's approved.`;
}

/** Shown when this session already saved the same sequence. */
export function alreadyWithTeam(sequences: Array<{ label?: string; ref?: string }>): string {
  const names = sequenceNames(sequences);
  const who = names.length === 0 ? "Your lead pipeline" : names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const verb = names.length > 1 ? "are" : "is";
  return `${who} ${verb} already with our team for review.`;
}
const OPENING = "The client opened Talk to Scout from their Lead pipelines page. Start at stage 1. One question.";

export type ScoutTurnResult = {
  status: number;
  body: {
    error?: string;
    manual?: boolean;
  reply?: string;
  suggestions?: string[];
  handoff?: boolean;
  playbook?: "v1" | "v2";
  sequences?: Array<{ ref: string; label: string; steps: string[] }>;
  draft?: ScoutDraft | null;
  /** A client-safe line when submit is refused. Issue text never goes here. */
  blocking?: string;
};
};

function withSuggestions(reply: string, extra?: Omit<ScoutTurnResult["body"], "reply" | "suggestions">): ScoutTurnResult["body"] {
  const split = splitSuggestions(reply);
  return { ...extra, reply: split.reply, suggestions: split.suggestions };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function researchFactLines(facts: unknown[]): string[] {
  return facts.flatMap((item) => {
    const fact = asRecord(item);
    const value = fact?.value;
    const shown = typeof value === "string" ? value : Array.isArray(value) ? value.filter((part) => typeof part === "string").join(", ") : "";
    return shown ? [shown] : [];
  });
}

function cleanMessages(value: unknown): ScoutMessage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const row = asRecord(item);
    const role = row?.role === "assistant" ? "assistant" : row?.role === "user" ? "user" : null;
    const content = typeof row?.content === "string" ? row.content : "";
    return role && content.trim() ? [{ role, content }] : [];
  });
}

export const OPENING_QUESTION = "Who is your ideal client?";

/** The opening question is only for a chat that has no draft yet. */
export function replyAfterDraft(reply: string, hasDraft: boolean, modelRan = false): string {
  const text = reply.trim();
  if (text === TIME_CAP_REPLY || text === EMPTY_REPLY) return hasDraft ? "" : text;
  if (hasDraft && (text === "" || text === OPENING_QUESTION)) return "";
  if (text) return text;
  if (modelRan) return EMPTY_REPLY;
  return OPENING_QUESTION;
}

function stepKeyOf(step: unknown): string {
  const row = step && typeof step === "object" && !Array.isArray(step) ? step as Record<string, unknown> : null;
  const key = row?.key ?? row?.step_key;
  return typeof key === "string" ? key.trim() : "";
}

/**
 * A later update_draft merges onto the stored draft. Omitted fields, including steps, stay.
 * A step is matched by key. A re-sent step whose key matches no stored step (a new key or none)
 * is matched by its client label instead and keeps the stored key, so re-sending the draft never
 * doubles its steps.
 */
export function mergeDraftPatch(previous: HandoffSequence | null, patch: HandoffSequence): HandoffSequence {
  if (!previous) return patch;
  const merge = (base: unknown, next: unknown, key = ""): unknown => {
    if (next == null) return base;
    if (key === "steps" && Array.isArray(next)) {
      const prior = Array.isArray(base) ? base : [];
      const used = new Set<number>();
      const matched = new Set<number>();
      const priorKeys = new Set(prior.map(stepKeyOf).filter(Boolean));
      const merged = prior.map((step, priorIndex) => {
        const stepKey = stepKeyOf(step);
        if (!stepKey) return step;
        const index = next.findIndex((item, itemIndex) => !used.has(itemIndex) && stepKeyOf(item) === stepKey);
        if (index < 0) return step;
        used.add(index);
        matched.add(priorIndex);
        return merge(step, next[index]);
      });
      next.forEach((item, index) => {
        if (used.has(index)) return;
        const itemKey = stepKeyOf(item);
        if (itemKey && priorKeys.has(itemKey)) return;
        const label = draftStepLabel(item);
        if (!label) return;
        const priorIndex = prior.findIndex((step, at) => !matched.has(at) && draftStepLabel(step) === label);
        if (priorIndex < 0) return;
        used.add(index);
        matched.add(priorIndex);
        const stored = merged[priorIndex];
        const kept = stepKeyOf(stored);
        const combined = merge(stored, item);
        merged[priorIndex] = kept && combined && typeof combined === "object" && !Array.isArray(combined)
          ? { ...(combined as Record<string, unknown>), key: kept }
          : combined;
      });
      next.forEach((step, index) => {
        if (!used.has(index)) merged.push(step);
      });
      return merged;
    }
    if (Array.isArray(next)) return next;
    if (typeof next !== "object") return next;
    const prior = base && typeof base === "object" && !Array.isArray(base) ? base as Record<string, unknown> : {};
    const out: Record<string, unknown> = { ...prior };
    for (const [child, value] of Object.entries(next as Record<string, unknown>)) {
      if (value === undefined) continue;
      out[child] = merge(prior[child], value, child);
    }
    return out;
  };
  return merge(previous, patch) as HandoffSequence;
}

export function clientWantsDraft(text: string): boolean {
  return /\bdraft\b|\bbuild it\b|\bgo ahead\b/i.test(text);
}

function fixBeforeSaving(message: string): string {
  const detail = message.trim();
  if (/^fix before saving/i.test(detail)) return detail;
  return `Fix before saving: ${detail}`.trim();
}

function stubReply(messages: ScoutMessage[]): string {
  const last = [...messages].reverse().find((item) => item.role === "user")?.content || "";
  if (/warehouse|factor|roof|own the building|build it|go ahead/i.test(last)) {
    return `Here is the draft.\n\n\`\`\`json\n${JSON.stringify(sampleHandoff)}\n\`\`\``;
  }
  return OPENING_QUESTION;
}

export type ScoutHooks = {
  onText?: (delta: string) => void;
  onPhase?: (phase: "thinking" | "building" | "homework") => void;
  onDraft?: (draft: ScoutDraft) => void;
  /** Keeps the job from looking stale while a tool is still running. */
  onHeartbeat?: () => void;
};

function orderedHandoff(payload: { sequences: HandoffSequence[] }): { sequences: HandoffSequence[] } {
  return { sequences: payload.sequences.map((entry) => placeContactsAfterQualify(entry)) };
}

type EditSave = {
  sequenceId: string;
  expectedVersion: number;
  versionId: string | null;
  reload: () => Promise<{ expectedVersion: number; versionId: string | null } | null>;
};

async function saveHandoff(
  supabase: SupabaseClient,
  clientId: string,
  actAs: string | null,
  sequences: HandoffSequence[],
  sessionId: string | null,
  /** Runs only after every submit has succeeded. A failed submit never reaches it. */
  afterSubmit?: (saved: Array<{ ref: string; label: string; steps: string[] }>) => Promise<void>,
  stepLabels: (sequence: HandoffSequence) => string[] = clientStepLabels,
  edit: EditSave | null = null,
): Promise<{ saved: Array<{ ref: string; label: string; steps: string[] }>; submitted: boolean; warnings: string[]; submitError: string | null; submitFailure: string | null; runnability: Record<string, unknown> | null }> {
  const saved: Array<{ ref: string; label: string; steps: string[] }> = [];
  const pending: Array<{ versionId: string; payload: { sequences: HandoffSequence[] } }> = [];
  const warnings: string[] = [];
  let submitError: string | null = null;
  let submitFailure: string | null = null;
  let runnability: Record<string, unknown> | null = null;
  let submitted = true;
  for (const raw of handoffPayloads(sequences)) {
    let payload = orderedHandoff(raw);
    const argsFor = (body: { sequences: HandoffSequence[] }): Record<string, unknown> => {
      const args: Record<string, unknown> = {
        p_client_id: clientId,
        p_handoff: body,
        p_act_as_session: actAs,
      };
      // The server session id is what stamps first_draft_at. Never call core.scout_session_mark.
      if (sessionId) args.p_scout_session_id = sessionId;
      return args;
    };
    let created: { data: unknown; error: { message?: string; code?: string | null } | null };
    let versionId = "";
    if (!edit) {
      const shape = handoffSaveIssue(payload.sequences[0]);
      if (shape) {
        logRejectedInternalField(payload.sequences[0], shape);
        throw new Error(saveIssueForModel(shape) || shape);
      }
    }
    if (edit) {
      const drafted = await saveEditDraft(
        (name, args) => Promise.resolve(supabase.schema("sales").rpc(name, args)),
        { entry: payload.sequences[0], sequenceId: edit.sequenceId, expectedVersion: edit.expectedVersion, versionId: edit.versionId, actAs, reload: edit.reload },
      );
      if (drafted.conflict) throw new Error(EDIT_CONFLICT_LINE);
      if (drafted.error) throw new Error(saveIssueForModel(drafted.error) || drafted.error);
      created = { data: drafted.data, error: null };
      versionId = drafted.versionId;
    } else {
      created = await supabase.schema("sales").rpc("scout_create_sequence", argsFor(payload));
      if (created.error && contactOrderRejected(created.error.message || "")) {
        payload = orderedHandoff(payload);
        created = await supabase.schema("sales").rpc("scout_create_sequence", argsFor(payload));
      }
      if (created.error) {
        const message = rpcErrorText(created.error, "");
        const createState = sqlstateOf(created.error);
        if (!saveIssueForModel(message) && !EXPECTED_SQLSTATES.includes(createState || "")) {
          void reportPortalError(supabase, submitFailedReport({ where: "initial_build_create", code: createState || "unknown", sqlstate: createState, clientId, actAsSession: actAs }));
        }
        if (created.error.code === "22023" && internalSettingsShapeRejected(message)) logRejectedInternalField(payload.sequences[0], message);
        throw new Error(saveIssueForModel(message) || message || "The lead pipeline was not saved.");
      }
      versionId = typeof asRecord(created.data)?.version_id === "string" ? asRecord(created.data)?.version_id as string : "";
    }
    warnings.push(...plainRpcStrings(created.data));
    const savedRun = runnabilityFromSave(created.data);
    if (savedRun) runnability = savedRun;
    const row = asRecord(created.data);
    const ref = typeof row?.ref === "string" ? row.ref : "";
    const entry = payload.sequences[0];
    const label = typeof entry?.client_label === "string" ? entry.client_label : typeof entry?.name === "string" ? entry.name : "Lead pipeline";
    saved.push({ ref, label, steps: stepLabels(entry) });
    if (!versionId) submitted = false;
    else pending.push({ versionId, payload });
  }
  for (const item of pending) {
    const submit = (versionId: string) => supabase.schema("sales").rpc("submit_sequence_for_approval", {
      p_version_id: versionId,
      p_note: "Sent from the Scout chat.",
      p_act_as_session: actAs,
    });
    let sent = await submit(item.versionId);
    if (sent.error && contactOrderRejected(rpcErrorText(sent.error, ""))) {
      if (edit) {
        const again = await saveEditDraft(
          (name, args) => Promise.resolve(supabase.schema("sales").rpc(name, args)),
          { entry: orderedHandoff(item.payload).sequences[0], sequenceId: edit.sequenceId, expectedVersion: edit.expectedVersion, versionId: edit.versionId, actAs, reload: edit.reload },
        );
        if (!again.error && again.versionId) sent = await submit(again.versionId);
      } else {
        const payload = orderedHandoff(item.payload);
        const args: Record<string, unknown> = {
          p_client_id: clientId,
          p_handoff: payload,
          p_act_as_session: actAs,
        };
        if (sessionId) args.p_scout_session_id = sessionId;
        const again = await supabase.schema("sales").rpc("scout_create_sequence", args);
        const nextId = typeof asRecord(again.data)?.version_id === "string" ? asRecord(again.data)?.version_id as string : "";
        if (!again.error && nextId) sent = await submit(nextId);
      }
    }
    if (sent.error) {
      const message = rpcErrorText(sent.error, "");
      const note = runnabilitySubmitNote(sent.error);
      if (!note) {
        submitted = false;
        const fixable = contactOrderRejected(message);
        submitError = fixable ? fixBeforeSaving(message) : (message || "The lead pipeline was not saved.");
        logSubmitFailure("initial_build", message);
        if (!fixable) {
          submitFailure = plainSubmitFailure(sent.error);
          const sendState = sqlstateOf(sent.error);
          if (!EXPECTED_SQLSTATES.includes(sendState || "")) {
            void reportPortalError(supabase, submitFailedReport({ where: "initial_build_submit", code: sendState || "unknown", sqlstate: sendState, versionId: item.versionId, clientId, actAsSession: actAs }));
          }
        }
      }
    } else {
      warnings.push(...plainRpcStrings(sent.data));
    }
  }
  if (afterSubmit && pending.length > 0 && submitted && !submitError) await afterSubmit(saved);
  return { saved, submitted, warnings, submitError, submitFailure, runnability };
}

type ScoutReady = {
  supabase: SupabaseClient;
  userId: string;
  clientId: string;
  actAs: string | null;
  sessionId: string;
  messages: ScoutMessage[];
  latestUser: string;
  llm: Exclude<ReturnType<typeof readScoutLlm>, { missing: true }>;
  fetchImpl?: FetchImpl;
  saveMemory?: SaveMemory;
  callRequest: boolean;
  env?: Record<string, string | undefined>;
  websiteMemory?: WebsiteMemory;
  homeworkMemory?: HomeworkMemory;
  pipelineMemory?: PipelineContextMemory;
  editOpsMemory?: EditOpsMemory;
  /** One pipeline_context snapshot for this opening of the chat. A new id refetches. */
  contextVisit?: string;
  editVersion?: number | null;
  editVersionId?: string | null;
  editSequenceId?: string;
  /** True when the client says the continuation welcome is on screen. The words are never taken from the client. */
  continuationRequested?: boolean;
  jobId?: string;
  /** Set once the closing reply is stored, so the job runner does not append again after submit. */
  historyWritten?: boolean;
  /** Marks the job done, then stores the assistant row. Set only for a background job. */
  settleReply?: (input: {
    content: string;
    suggestions?: string[];
    job: {
      status: "done";
      phase: "done";
      reply: string;
      suggestions?: string[];
      handoff?: boolean;
      manual?: boolean;
      sequences?: Array<{ ref: string; label: string; steps: string[] }>;
      draft?: ScoutDraft | null;
      playbook?: "v1" | "v2";
    };
  }) => Promise<void>;
  stickyPlaybook: "v1" | "v2" | null;
  draft: unknown;
  playbook?: "v1" | "v2";
  memberships: Array<{ client_id?: string; client_website?: string | null; can_edit_website?: boolean }>;
  profile: { area_covered: string; linkedin_url: string };
  /** Absolute deadline measured from job start. */
  deadlineAt?: number;
  signal?: AbortSignal;
  /** True once the client has cancelled this job. Checked before each tool. */
  cancelled?: () => Promise<boolean>;
};

/** The client may send a continuation, but only its presence matters. The words are discarded. */
function continuationRequested(body: Record<string, unknown>): boolean {
  const line = typeof body.continuationLine === "string" ? body.continuationLine.trim() : "";
  const note = typeof body.decisionNote === "string" ? body.decisionNote.trim() : "";
  return line.length > 0 || note.length > 0;
}

async function loadServerContinuation(
  supabase: SupabaseClient,
  input: { sequenceId: string; actAs: string | null; sessionId: string },
) {
  let start: unknown = null;
  let thread: unknown = null;
  try {
    const started = await supabase.schema("sales").rpc("start_sequence_edit", {
      p_sequence_id: input.sequenceId,
      p_act_as_session: input.actAs,
    });
    if (started.error) return { ...serverContinuation(null, thread), start: null, startError: started.error };
    start = started.data;
  } catch (err) {
    if (err instanceof ScoutCallTimeout) throw err;
    return { ...serverContinuation(null, null), start: null, startError: { message: "unavailable" } };
  }
  try {
    const listed = await supabase.schema("sales").rpc("scout_pipeline_thread", {
      p_sequence_id: input.sequenceId,
      p_limit: 20,
      p_before: null,
      p_scout_session_id: input.sessionId || null,
      p_act_as_session: input.actAs,
    });
    if (!listed.error) thread = listed.data;
  } catch (err) {
    if (err instanceof ScoutCallTimeout) throw err;
    thread = null;
  }
  return { ...serverContinuation(start, thread), start, startError: null as { code?: string | null; message?: string | null } | null };
}

export async function openScoutTurn(input: {
  supabase: SupabaseClient;
  userId: string;
  body: unknown;
  env?: Record<string, string | undefined>;
  fetchImpl?: FetchImpl;
  saveMemory?: SaveMemory;
  websiteMemory?: WebsiteMemory;
  homeworkMemory?: HomeworkMemory;
  pipelineMemory?: PipelineContextMemory;
  editOpsMemory?: EditOpsMemory;
  skipRateLimit?: boolean;
}): Promise<ScoutTurnResult | ScoutReady> {
  const limits = scoutLimits(input.env);
  const llm = readScoutLlm(input.env);
  if (llm.missing) return scoutHttpError("missing_key");

  const body = asRecord(input.body) ?? {};
  const historyOn = scoutHistoryEnabled(input.env);
  const messages = historyOn ? [] : trimHistory(cleanMessages(body.messages), limits.maxHistory);
  const latestUser = [...messages].reverse().find((item) => item.role === "user");
  if (!historyOn && latestUser && messageTooLong(latestUser.content, limits.maxChars)) return scoutHttpError("too_long");

  if (!input.skipRateLimit) {
    const limit = sharedLimiter(limits).take(input.userId);
    if (!limit.ok) return scoutHttpError("rate");
  }

  const actAs = typeof body.actAsSession === "string" && body.actAsSession ? body.actAsSession : null;
  const supabase = supabaseWithSignal(input.supabase);
  let profileCall: { data: unknown; error: { message?: string } | null };
  try {
    profileCall = await supabase.schema("sales").rpc("get_my_profile", { p_act_as_session: actAs });
  } catch (err) {
    if (err instanceof ScoutCallTimeout) {
      void reportPortalError(input.supabase, turnCrashedReport({ where: "profile_timeout", code: "timeout", actAsSession: actAs }));
      return { status: 200, body: { reply: SCOUT_TIMEOUT_LINE, error: SCOUT_TIMEOUT_LINE, manual: true } };
    }
    throw err;
  }
  if (profileCall.error) return { status: 403, body: { error: "This sign-in cannot open Scout.", manual: true } };
  const profileRow = asRecord(asRecord(profileCall.data)?.profile);
  const profile = {
    area_covered: typeof profileRow?.area_covered === "string" ? profileRow.area_covered : "",
    linkedin_url: typeof profileRow?.linkedin_url === "string" ? profileRow.linkedin_url : "",
  };
  const memberships = Array.isArray(asRecord(profileCall.data)?.memberships) ? asRecord(profileCall.data)?.memberships as unknown[] : [];
  const profileMemberships = memberships.flatMap((item) => {
    const row = asRecord(item);
    const id = row?.client_id;
    if (typeof id !== "string") return [];
    return [{
      client_id: id,
      client_website: typeof row?.client_website === "string" ? row.client_website : null,
      can_edit_website: row?.can_edit_website === true,
    }];
  });
  const ids = profileMemberships.map((item) => item.client_id);
  const requested = typeof body.clientId === "string" ? body.clientId : "";
  const clientId = requested && ids.includes(requested) ? requested : ids[0] || "";
  if (!clientId) return { status: 403, body: { error: "This sign-in is not linked to a client.", manual: true } };
  const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
  if (historyOn && !isScoutSessionId(sessionId)) {
    return { status: 422, body: { error: "Scout could not find this chat. Close it and start again.", manual: true } };
  }
  return {
    supabase,
    userId: input.userId,
    clientId,
    actAs,
    sessionId,
    messages,
    latestUser: latestUser?.content || "",
    llm,
    fetchImpl: input.fetchImpl,
    saveMemory: input.saveMemory,
    homeworkMemory: input.homeworkMemory,
    pipelineMemory: input.pipelineMemory,
    editOpsMemory: input.editOpsMemory,
    contextVisit: typeof body.contextVisit === "string" ? body.contextVisit.slice(0, 80) : "",
    editVersion: typeof body.editVersion === "number" ? body.editVersion : null,
    editVersionId: typeof body.editVersionId === "string" ? body.editVersionId : null,
    editSequenceId: typeof body.editSequenceId === "string" ? body.editSequenceId : "",
    continuationRequested: continuationRequested(body),
    callRequest: callRequestEnabled(input.env),
    env: input.env,
    websiteMemory: input.websiteMemory,
    stickyPlaybook: body.playbook === "v1" || body.playbook === "v2" ? body.playbook : null,
    draft: body.draft ?? null,
    memberships: profileMemberships,
    profile,
  };
}

/** Metadata only. The database stores the name as log.<tool>, so the caller passes the bare name. */
async function recordDraftTool(
  supabase: SupabaseClient,
  sessionId: string,
  actAs: string | null,
  detail: ToolLogDetail,
  tool = "update_draft",
) {
  if (!isScoutSessionId(sessionId)) return;
  await logScoutToolCall(
    (name, args) => Promise.resolve(supabase.schema("sales").rpc(name, args)),
    { sessionId, tool, detail, actAs },
    undefined,
    (rejection) => {
      void reportPortalError(supabase, logRejectedReport({ tool: rejection.tool, reason: rejection.reason, sqlstate: rejection.sqlstate, actAsSession: actAs }));
    },
  );
}

export async function finishScoutTurn(ready: ScoutReady, hooks?: ScoutHooks): Promise<ScoutTurnResult> {
  try {
  return await finishScoutTurnBody(ready, hooks);
  } catch (err) {
    if (err instanceof ScoutCallTimeout) {
      void reportPortalError(ready.supabase, turnCrashedReport({ where: "turn_timeout", code: "timeout", clientId: ready.clientId, actAsSession: ready.actAs }));
      return { status: 200, body: { reply: SCOUT_TIMEOUT_LINE, error: SCOUT_TIMEOUT_LINE, manual: true } };
    }
    throw err;
  }
}

async function finishScoutTurnBody(ready: ScoutReady, hooks?: ScoutHooks): Promise<ScoutTurnResult> {
  const deadlineAt = ready.deadlineAt ?? Date.now() + TURN_BUDGET_MS;
  const supabase = supabaseWithSignal(ready.supabase, ready.signal);
  const { clientId, actAs, llm } = ready;
  const historyOn = scoutHistoryEnabled(ready.env);
  const contextArgs: Record<string, unknown> = { p_client_id: clientId, p_act_as_session: actAs };
  if (historyOn) contextArgs.p_scout_session_id = ready.sessionId;
  const contextCall = await supabase.schema("sales").rpc("scout_get_context", contextArgs);
  if (historyOn && contextCall.error) {
    return { status: 422, body: { error: scoutHistoryFailure(contextCall.error).message, manual: true } };
  }
  const context = contextCall.error ? null : contextCall.data;
  const storedHistory = historyOn ? historyFromContext(context) : null;
  const storedDraft = latestStoredDraft(storedHistory?.messages ?? []);
  const historyMessages = storedHistory
    ? modelMessagesFromHistory(storedHistory.messages.map((item) => {
      const split = splitStoredDraft(item.content);
      return { ...item, content: item.role === "assistant" ? stripForClient(split.reply) : split.reply };
    }), HISTORY_MODEL_CAP)
    : [];
  const messages = historyOn ? historyMessages : ready.messages;
  let listedSessions: unknown = null;
  let sessionsLoaded = false;
  const loadSessions = async () => {
    if (sessionsLoaded || !historyOn || !isScoutSessionId(ready.sessionId)) return;
    sessionsLoaded = true;
    try {
      const listed = await supabase.schema("sales").rpc("scout_list_sessions", {
        ...listSessionsArgs(clientId, actAs, "open"),
        p_limit: 20,
      });
      if (!listed.error) listedSessions = listed.data;
    } catch (err) {
      if (err instanceof ScoutCallTimeout) throw err;
      listedSessions = null;
    }
  };
  const contextStamp = sessionPlaybookFromContext(context);
  if (!sessionStampDecides(contextStamp)) await loadSessions();
  const sessionRow = sessionPlaybookRow(context, listedSessions, ready.sessionId);
  const playbook = resolvePlaybook({
    flag: scoutPlaybook(ready.env),
    sticky: ready.stickyPlaybook,
    hasPriorAssistant: messages.some((item) => item.role === "assistant"),
    transcript: transcriptEdition(messages),
    session: sessionRow.found ? { purpose: sessionRow.purpose, playbookVersion: sessionRow.playbookVersion } : null,
  });
  ready.playbook = playbook;
  const latestFromHistory = [...historyMessages].reverse().find((item) => item.role === "user")?.content || "";
  if (historyOn) ready.latestUser = latestFromHistory;
  const stored = ready.sessionId && ready.websiteMemory
    ? await ready.websiteMemory.recall(ready.userId, ready.sessionId)
    : null;
  const given = mentionedWebsite(ready.latestUser);
  const recorded = recordedClientWebsite({ context, memberships: ready.memberships, clientId });
  const promptContext = contextWithWebsite(context, recorded);
  const site = given || recorded || stored?.url || "";
  let fetched = "";
  const sameStored = Boolean(stored && site && stored.url.replace(/\/$/, "") === site.replace(/\/$/, "") && !given);
  if (site && !sameStored) {
    try {
      fetched = await readClientWebsite(site, publicLookup, playbook === "v2" ? 7 : 2, ready.signal);
    } catch {
      fetched = "";
    }
    if (fetched && ready.sessionId && ready.websiteMemory) {
      await ready.websiteMemory.remember(ready.userId, ready.sessionId, { url: site, brief: fetched });
    }
  }
  const preRead = chooseWebsiteBrief({ stored, site, given: Boolean(given), fetched });
  const mayStoreWebsite = ready.memberships.some((item) => item.client_id === clientId && item.can_edit_website === true);
  if (given && mayStoreWebsite && profileWebsiteEnabled(ready.env)) {
    try {
      await supabase.schema("sales").rpc("upsert_my_profile", {
        p_website: normaliseWebsite(given),
        p_client_id: clientId,
        p_act_as_session: actAs,
      });
    } catch (err) {
      if (err instanceof ScoutCallTimeout) throw err;
      // The chat still continues if the website could not be stored.
    }
  }

  const memory = JSON.stringify(stripHidden(contextWithoutPipeline(contextForMemory(promptContext))) ?? {}).slice(0, 8000);
  let sessionIndustry = "";
  if (playbook === "v2" && historyOn && isScoutSessionId(ready.sessionId)) {
    await loadSessions();
    if (listedSessions) sessionIndustry = sessionIndustryKey(listedSessions, ready.sessionId) || "";
  }
  const classifiedSession = classifiedIndustryKey(sessionIndustry);
  const salesCall = {
    supabase,
    clientId,
    sessionId: ready.sessionId || null,
    actAs,
    industryKey: classifiedSession || (typeof asRecord(asRecord(context)?.client)?.industry_key === "string"
      ? String(asRecord(asRecord(context)?.client)?.industry_key)
      : null),
  };
  const profiledContext = withClientProfile(promptContext, ready.profile);
  const promptContextForScout = classifiedSession
    ? { ...(asRecord(profiledContext) ?? {}), client: { ...(asRecord(asRecord(profiledContext)?.client) ?? {}), industry_key: classifiedSession } }
    : profiledContext;
  const industryState = { key: null as string | null, set: sessionIndustry.trim().length > 0 };
  let closeResearch: (industryKey: string | null, alreadySet?: boolean) => Promise<void> = async () => undefined;
  let shortlist: unknown[] = [];
  let websiteSummary = preRead.startsWith("No website") ? "" : preRead;
  let searches = 0;
  let researchCapped = false;
  let homework: SessionHomework | null = null;
  if (playbook === "v2") {
    const cached = ready.sessionId && ready.homeworkMemory
      ? await ready.homeworkMemory.recall(ready.userId, ready.sessionId)
      : null;
    searches = cached?.searches ?? 0;
    const fresh = homeworkIsFresh(cached, { domain: site || "", industryKey: salesCall.industryKey || "" });
    const domain = fresh && cached ? cached.domain : (site || "");
    const industryKey = fresh && cached ? cached.industryKey : (salesCall.industryKey || "");
    let facts: unknown[] = cached?.facts ?? [];
    if (fresh && cached) {
      shortlist = cached.shortlist;
    } else {
      hooks?.onPhase?.("homework");
      hooks?.onHeartbeat?.();
      const homeworkBeat = setInterval(() => hooks?.onHeartbeat?.(), 15_000);
      let recorded: { value: { listed: unknown[]; facts: unknown[] } | null; close: (industryKey: string | null, alreadySet?: boolean) => Promise<void> };
      try {
      recorded = await recordV2Research({
        supabase,
        sessionId: ready.sessionId,
        actAs,
        enabled: historyOn && isScoutSessionId(ready.sessionId),
        alreadyHasIndustry: sessionIndustry.trim().length > 0,
        signal: ready.signal,
        work: async (signal) => {
          const scoped = { ...salesCall, supabase: supabaseWithSignal(supabase, signal) };
          const listed = await loadIndustryShortlist(scoped);
          const research = await researchCompany({ ...scoped, purpose: "homework", domain: site || null });
          if (/cap reached/i.test(String(research.forModel.note || ""))) researchCapped = true;
          return { listed, facts: Array.isArray(research.forModel.facts) ? research.forModel.facts : [] };
        },
        results: (found) => ({
          brief: found.facts.length ? { facts: found.facts } : null,
          internal: found.listed.length ? { shortlist: found.listed } : null,
          hypothesis: null,
          pagesRead: null,
          industryKey: null,
          error: null,
        }),
      });
      closeResearch = recorded.close;
      shortlist = recorded.value?.listed ?? [];
      facts = recorded.value?.facts ?? [];
      } finally {
        clearInterval(homeworkBeat);
      }
    }
    const lines = researchFactLines(facts);
    if (lines.length > 0) websiteSummary = [websiteSummary, ...lines].filter(Boolean).join("\n");
    homework = {
      domain,
      industryKey,
      shortlist,
      facts,
      searches,
      profileFacts: cached?.profileFacts ?? {},
      ...(cached?.listSpec ? { listSpec: cached.listSpec } : {}),
      ...(cached?.sequence ? { sequence: cached.sequence } : {}),
    };
    if (!fresh && ready.sessionId && ready.homeworkMemory) {
      await ready.homeworkMemory.remember(ready.userId, ready.sessionId, homework);
    }
  }
  let pipelineText: string | null = null;
  if (playbook === "v2") {
    const stored = ready.sessionId && ready.pipelineMemory
      ? await ready.pipelineMemory.recall(ready.userId, ready.sessionId)
      : null;
    const snapshot = resolvePipelineSnapshot(stored, promptContextForScout, ready.contextVisit || "");
    if (snapshot.loggedError) console.error(`pipeline_context unavailable: ${snapshot.loggedError}`);
    pipelineText = snapshot.text;
    if (snapshot.store && ready.sessionId && ready.pipelineMemory) {
      await ready.pipelineMemory.remember(ready.userId, ready.sessionId, { text: pipelineText, visit: ready.contextVisit || "" });
    }
  }
  const purpose = sessionPurpose(promptContextForScout) || (ready.sessionId ? sessionPurposeFromList(listedSessions, ready.sessionId) : null);
  const fromContext = saveRoute(purpose) === "draft" ? editTargetFromContext(promptContextForScout) : null;
  const sequenceId = ready.editSequenceId || fromContext?.sequenceId || "";
  const editBase = saveRoute(purpose) === "draft" && sequenceId ? {
    sequenceId,
    expectedVersion: ready.editVersion ?? fromContext?.expectedVersion ?? null,
    versionId: ready.editVersionId || fromContext?.versionId || null,
  } : null;
  const reloadEditVersion = async () => {
    if (!sequenceId) return null;
    const started = await supabase.schema("sales").rpc("start_sequence_edit", {
      p_sequence_id: sequenceId,
      p_act_as_session: actAs,
    });
    if (started.error) return null;
    return draftVersionFromStart(started.data);
  };
  const editSave: EditSave | null = editBase && editBase.expectedVersion != null ? {
    sequenceId: editBase.sequenceId,
    expectedVersion: editBase.expectedVersion,
    versionId: editBase.versionId,
    reload: reloadEditVersion,
  } : null;
  const editing = Boolean(ready.editSequenceId) || saveRoute(purpose) === "draft";
  const continuation = editing && sequenceId
    ? await loadServerContinuation(supabase, { sequenceId, actAs, sessionId: ready.sessionId })
    : null;
  let pipelineForPrompt = pipelineText;
  let pipelineAsBuilt = "";
  let pendingChanges = "";
  let editTurnNote = "";
  let editNames: string[] = [];
  let editState: EditChatState | null = null;
  if (editing && playbook === "v2" && sequenceId) {
    const materials = await loadEditMaterials({
      supabase,
      sequenceId,
      actAs,
      context: promptContextForScout,
      start: continuation?.start,
      startFailed: Boolean(continuation?.startError),
    });
    if (materials.blocked) {
      await closeResearch(industryState.key, industryState.set);
      return { status: 200, body: withSuggestions(materials.blocked, { handoff: false, manual: true }) };
    }
    pipelineAsBuilt = materials.text;
    editNames = materials.names;
    const rawPipeline = readPipelineContext(promptContextForScout).value;
    if (rawPipeline) pipelineForPrompt = editPipelineContext(rawPipeline);
    const storedEdit = ready.editOpsMemory && ready.sessionId ? await ready.editOpsMemory.recall(ready.userId, ready.sessionId) : null;
    const base = storedEdit && storedEdit.sequenceId === sequenceId ? storedEdit : emptyEditState(sequenceId, materials.versionId, materials.contentHash);
    const hashMoved = Boolean(base.contentHash && materials.contentHash && base.contentHash !== materials.contentHash);
    editState = {
      ...base,
      versionId: materials.versionId || base.versionId,
      contentHash: materials.contentHash || base.contentHash,
      stale: hashMoved || base.stale,
    };
    if (hashMoved) editTurnNote = "The lead pipeline changed since the last message. Check what is built before you send the pending changes.";
    pendingChanges = pendingChangesText(editState.lastResult);
  } else if (editing && playbook === "v2") {
    console.error(EDIT_OPEN_TAG);
    await closeResearch(industryState.key, industryState.set);
    return { status: 200, body: withSuggestions(EDIT_OPEN_LINE, { handoff: false, manual: true }) };
  }
  const keepEdit = async (state: EditChatState) => {
    editState = state;
    if (ready.editOpsMemory && ready.sessionId) await ready.editOpsMemory.remember(ready.userId, ready.sessionId, state);
  };
  const system = playbook === "v2"
    ? scoutPromptParts({
      context: promptContextForScout,
      websiteSummary,
      memory,
      draft: draftWithKeys(storedDraft ?? ready.draft, homework?.sequence),
      callRequest: ready.callRequest,
      shortlist,
      pipelineContext: pipelineForPrompt,
      pipelineAsBuilt,
      pendingChanges,
      editTurnNote,
      openChangeNote: continuation?.note ? guardClientText(continuation.note).text : "",
    })
    : `${buildSystemPrompt({ preRead, memory, callRequest: ready.callRequest })}${historyOn ? `\n\n${HISTORY_DATA_NOTE}` : ""}`;
  const shownWelcome = ready.continuationRequested && editing
    ? (continuation?.line || serverContinuation(null, null).line)
    : "";
  const modelMessages = withShownWelcome(
    messagesForModel(messages.length > 0 ? messages : [{ role: "user" as const, content: playbook === "v2" ? "The client has just opened Talk to Scout. Send your first message now." : OPENING }]),
    shownWelcome,
  );
  const attachSession = historyOn ? ready.sessionId : null;
  let liveDraft: ScoutDraft | null = storedDraft;
  /** The draft the client sees differs from the one at the start of this turn. Compared, not assumed. */
  let draftChanged = false;
  /** update_draft ran at least once in this turn, whether or not it changed anything. */
  let draftTouched = false;
  let modelOutcome: { finish: string; emptyReasons: string[] } | null = null;
  const alertTurn = (where: string, code: string, note = "") => reportPortalError(ready.supabase, turnCrashedReport({ where, code, note, clientId, actAsSession: actAs }));
  /** What a turn says when the model said nothing usable: true to what happened to the draft. */
  const draftedAnswer = (): ScoutTurnResult => ({
    status: 200,
    body: withEngine(withSuggestions(draftChanged ? DRAFT_UPDATED_LINE : DRAFT_NOT_APPLIED_LINE, { handoff: false, manual: false })),
  });
  let lastDefinition: HandoffSequence | null = homework?.sequence ?? null;
  const rememberReply = async (rows: Array<{ ref: string; label: string; steps: string[] }>) => {
    if (!attachSession || !ready.jobId) return;
    const line = playbook === "v2" ? V2_SAVED_LINE : savedReviewConfirmation(rows);
    const split = splitSuggestions(line);
    const content = appendDraftFence(split.reply, liveDraft);
    const job = {
      status: "done" as const,
      phase: "done" as const,
      reply: split.reply,
      suggestions: split.suggestions,
      handoff: true,
      manual: false,
      sequences: rows,
      draft: liveDraft,
      playbook,
    };
    ready.historyWritten = true;
    if (ready.settleReply) {
      await ready.settleReply({ content, suggestions: split.suggestions, job });
      return;
    }
    await recordAssistantTurn({
      supabase,
      sessionId: attachSession,
      actAs,
      clientMsgId: assistantClientMsgId(ready.jobId),
      content,
      suggestions: split.suggestions,
    });
  };
  const clientSaid = messages.filter((item) => item.role === "user").map((item) => item.content).join("\n");
  const keepExistingName = (sequence: HandoffSequence): HandoffSequence => {
    if (!editing) return sequence;
    const existing = pipelineNameFromContext(promptContextForScout);
    if (!existing) return sequence;
    return retainPipelineName(sequence, existing, clientSaid);
  };

  if (ready.sessionId && ready.saveMemory && isBuildIntent(ready.latestUser)) {
    const prior = await ready.saveMemory.recallSession(ready.userId, ready.sessionId);
    if (prior && prior.length > 0) {
      await closeResearch(industryState.key, industryState.set);
      return {
        status: 200,
        body: withSuggestions(alreadyWithTeam(prior), {
          handoff: true,
          manual: false,
          sequences: prior.map((item) => ({ ref: item.ref, label: item.label, steps: item.steps })),
        }),
      };
    }
  }

  const vocabulary = playbook === "v2" ? await getServerSeqVocabulary(supabase) : null;
  const explicitSettings = readExplicitPipelineSettings(promptContextForScout);
  const storeProfileFact = async (factKey: unknown, value: unknown, updateId: unknown) => {
    const key = typeof factKey === "string" ? factKey.trim() : "";
    const text = typeof value === "string" ? value.trim() : "";
    if (!homework || (key !== "areas_covered" && key !== "linkedin_url") || !text) return;
    const facts = { ...(homework.profileFacts ?? {}) };
    const row = { factKey: key, value: text };
    if (typeof updateId === "string" && updateId) facts[updateId] = row;
    facts[`latest:${key}`] = row;
    homework = { ...homework, profileFacts: facts };
    if (ready.sessionId && ready.homeworkMemory) await ready.homeworkMemory.remember(ready.userId, ready.sessionId, homework);
  };
  const pendingProfile = (ids: unknown, decision: unknown, value: unknown) => {
    const choice = typeof decision === "string" ? decision : "";
    if (!homework || (choice !== "confirm" && choice !== "edit")) return {};
    const facts = homework.profileFacts ?? {};
    const list = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
    const out: { area?: string; linkedin?: string } = {};
    for (const id of list) {
      const row = facts[id];
      if (!row) continue;
      const next = choice === "edit" && list.length === 1 && typeof value === "string" && value.trim() ? value.trim() : row.value;
      if (row.factKey === "areas_covered") out.area = next;
      if (row.factKey === "linkedin_url") out.linkedin = next;
    }
    return out;
  };
  const savedBox: { current: { saved: Array<{ ref: string; label: string; steps: string[] }>; submitted: boolean; duplicate: boolean } | null } = { current: null };
  let toolFailed = false;
  let blocking: string | null = null;
  let saveRefused: string | null = null;
  /** Set only when a send to the ScoutDesk team failed. It replaces whatever the model says, so a false "sent" never shows. */
  let submitFailureLine: string | null = null;
  const refuseEditSave = (tag: string) => {
    console.error(tag);
    saveRefused = EDIT_SAVE_REFUSED_LINE;
    blocking = EDIT_SAVE_REFUSED_LINE;
    toolFailed = false;
    return { ok: false as const, error: EDIT_SAVE_REFUSED_LINE };
  };
  const withEngine = (body: ScoutTurnResult["body"]): ScoutTurnResult["body"] => ({
    ...(liveDraft ? { ...body, draft: liveDraft } : body),
    ...(blocking ? { blocking } : {}),
  });
  const confirmSaved = (rows: Array<{ label?: string; ref?: string }>) => (playbook === "v2" ? V2_SAVED_LINE : savedReviewConfirmation(rows));
  let completion = "";
  try {
    completion = llm.stub
      ? stubReply(modelMessages)
      : await completeScout({
        provider: llm.provider,
        apiKey: llm.apiKey,
        model: llm.model,
        system,
        messages: modelMessages,
        effort: llm.effort,
        fetchImpl: ready.fetchImpl,
        deadlineAt,
        signal: ready.signal,
        jobLogId: hashJobId(ready.jobId || ""),
        requireTool: playbook === "v2" && !editing && clientWantsDraft(ready.latestUser) && !storedDraft && !lastDefinition ? "update_draft" : undefined,
        cancelled: ready.cancelled,
        onOutcome: (outcome) => { modelOutcome = outcome; },
        tools: vocabulary ? toolsForScoutChat(vocabulary, editing && playbook === "v2") : undefined,
        onText: hooks?.onText,
        onHeartbeat: hooks?.onHeartbeat,
        onTool: async (tool, signal) => {
          const supabase = supabaseWithSignal(ready.supabase, signal);
          const salesCallNow = { ...salesCall, supabase };
          if (editing && (tool.name === "update_draft" || tool.name === "submit_sequences")) {
            if (playbook !== "v2") return refuseEditSave(EDIT_V1_SAVE_TAG);
            console.error(EDIT_FULL_SAVE_TAG);
            return { ok: false, issues: [FULL_SAVE_ISSUE] };
          }
          if (playbook === "v2" && tool.name === "search_signals") {
            const row = asRecord(tool.input);
            const outcome = await searchSignals({
              ...salesCallNow,
              callsSoFar: searches,
              query: row?.query,
              role: row?.role,
              lane: row?.lane,
              region: row?.region,
              limit: row?.limit,
            });
            const next = countedSearch(searches, outcome.calledRpc);
            if (next !== searches && homework && ready.sessionId && ready.homeworkMemory) {
              homework = { ...homework, searches: next };
              await ready.homeworkMemory.remember(ready.userId, ready.sessionId, homework);
            }
            searches = next;
            return outcome.forModel;
          }
          if (playbook === "v2" && (tool.name === "set_industry" || tool.name === "update_draft")) {
            const key = toolIndustryKey(tool.input);
            if (tool.name === "set_industry" && !key) {
              return { ok: false, note: "Leave the industry unset unless it is one of the active keys." };
            }
            if (key) {
              industryState.key = key;
              if (!industryState.set && historyOn && isScoutSessionId(ready.sessionId)) {
                await setSessionIndustry({
                  supabase,
                  sessionId: ready.sessionId,
                  actAs,
                  industryKey: key,
                  alreadySet: false,
                });
                industryState.set = true;
              }
            }
            if (tool.name === "set_industry") return key ? { ok: true, industry_key: key } : { ok: false };
          }
          if (playbook === "v2" && tool.name === "update_draft") {
            const prior = lastDefinition;
            const patch = draftSequence(tool.input);
            const unplaced = unplacedPatchSteps(prior, patch);
            if (await ready.cancelled?.()) return { ok: false, shown: false, error: "cancelled", ...refusedDraftFields(prior, patch) };
            const sequence = keepExistingName(mergeDraftPatch(prior, patch));
            const priorRules = asRecord(asRecord(prior?.settings)?.qualification_rules);
            const priorSpec = asRecord(priorRules?.list_spec) ?? homework?.listSpec ?? null;
            const preview = await loadStepRunnability(supabase, sequence, actAs);
            const aligned = await finishAlignment(sequence, {
              supabase,
              vocabulary: vocabulary ?? undefined,
              explicitSettings,
              mode: "draft",
              previousListSpec: priorSpec,
            });
            const unplacedError = unplaced.length
              ? "I could not find " + unplaced.map((label) => '"' + label + '"').join(", ") + " in the draft. Name each existing step by its key from current_steps, or give a new step its lane and type."
              : null;
            const alignError = aligned.error ?? unplacedError;
            const issues = [...aligned.issues];
            if (alignError && !issues.includes(alignError)) issues.unshift(alignError);
            for (const line of preview.issues) {
              const shownLine = contactOrderRejected(line) ? fixBeforeSaving(line) : line;
              if (shownLine && !issues.includes(shownLine)) issues.push(shownLine);
            }
            for (const line of spendRuleLines(preview.result)) {
              if (!issues.includes(line)) issues.push(line);
            }
            const mapped = mapRunnability(preview.result);
            const runnability = mapped.length ? { runnability: mapped } : {};
            const info = mapped.some((item) => clientRunnabilityLine(item.status)) ? { notes: [CLIENT_NOT_RUNNING_LINE] } : {};
            const blockingCount = issues.filter((line) => /^fix before saving/i.test(line)).length;
            const shown = !alignError && Boolean(visibleDraft(aligned.sequence).draft);
            const keptSpec = asRecord(asRecord(asRecord(aligned.sequence.settings)?.qualification_rules)?.list_spec);
            if (Date.now() <= deadlineAt) {
              await Promise.race([
                recordDraftTool(supabase, ready.sessionId, actAs, { shown, issue_count: issues.length, blocking_count: blockingCount }),
                new Promise((resolve) => setTimeout(resolve, 4000)),
              ]);
            }
            if (alignError) return { ok: false, shown: false, error: alignError, issues, ...refusedDraftFields(prior, patch), ...info, ...runnability, ...(keptSpec ? { list_spec: keptSpec } : {}) };
            const parsed = visibleDraft(aligned.sequence);
            if (!parsed.draft) return { ok: false, shown: false, error: parsed.error, issues, ...refusedDraftFields(prior, patch), ...info, ...runnability };
            if (await ready.cancelled?.()) return { ok: false, shown: false, error: "cancelled", ...refusedDraftFields(prior, patch) };
            lastDefinition = aligned.sequence;
            if (homework && ready.sessionId && ready.homeworkMemory) {
              homework = { ...homework, sequence: aligned.sequence, ...(keptSpec ? { listSpec: keptSpec } : {}) };
              try {
                await ready.homeworkMemory.remember(ready.userId, ready.sessionId, homework);
              } catch (err) {
                // The draft is still shown. A note that was not kept only costs the next turn a re-read.
                const why = describeTurnFailure(err);
                console.error(JSON.stringify({ event: "scout_homework_not_kept", error: why.name, message: why.message }));
              }
            }
            draftTouched = true;
            // changed is what the client will see, compared with what they saw before. Not "the call returned ok".
            const visibleChanged = JSON.stringify(liveDraft) !== JSON.stringify(parsed.draft);
            // Settings the client does not see can still change. Both sides go through the same normaliser, so its own edits are not "a change".
            const settled = (definition: HandoffSequence | null) => JSON.stringify(definition ? alignHandoff(definition, { mode: "draft" }).sequence : null);
            const changed = visibleChanged || settled(prior) !== settled(aligned.sequence);
            if (visibleChanged) draftChanged = true;
            liveDraft = parsed.draft;
            hooks?.onDraft?.(parsed.draft);
            return { ok: true, shown: true, changed, ...(changed ? {} : { note: DRAFT_UNCHANGED_NOTE }), issues, draft: parsed.draft, current_steps: draftStepSummary(aligned.sequence), ...info, ...runnability, ...(keptSpec ? { list_spec: keptSpec } : {}), ...(industryState.key ? { industry_key: industryState.key } : {}) };
          }
          if (playbook === "v2" && (tool.name === "propose_memory_update" || tool.name === "confirm_memory_update")) {
            const row = asRecord(tool.input);
            if (tool.name === "propose_memory_update") {
              const built = proposeMemoryArgs({
                clientId,
                sessionId: ready.sessionId || null,
                actAs,
                factKey: row?.fact_key,
                value: row?.value,
                section: row?.section,
                clientLabel: row?.client_label,
                sequenceId: row?.sequence_id,
                confidence: row?.confidence,
                shownAs: row?.shown_as,
                source: row?.source,
                clientSummary: row?.client_summary,
                sequencePatch: row?.sequence_patch,
              });
              if (!built.args) return { ok: false, note: MEMORY_CARRY_ON };
              const noted = await proposeMemoryUpdate(supabase, built.args);
              if (noted.ok) await storeProfileFact(row?.fact_key, row?.value, noted.update_id);
              return noted;
            }
            const built = confirmMemoryArgs({
              updateIds: row?.update_ids,
              decision: row?.decision,
              value: row?.value,
              note: row?.note,
              actAs,
              staffJwt: false,
            });
            if (!built.args) return { ok: false, note: built.error || MEMORY_CARRY_ON };
            const confirmed = await confirmMemoryUpdate(supabase, built.args);
            if (confirmed.ok) await mirrorEmptyProfileFields(supabase, actAs, pendingProfile(row?.update_ids, row?.decision, row?.value));
            return confirmed;
          }
          if (playbook === "v2" && tool.name === "research_company") {
            if (researchCapped) return { ok: false, note: "Research cap reached. Do not call research_company again in this conversation." };
            const row = asRecord(tool.input);
            const research = await researchCompany({
              ...salesCallNow,
              purpose: typeof row?.purpose === "string" ? row.purpose : "chat",
              companyNumber: typeof row?.company_number === "string" ? row.company_number : null,
              name: typeof row?.name === "string" ? row.name : null,
              domain: typeof row?.domain === "string" ? row.domain : null,
            });
            if (/cap reached/i.test(String(research.forModel.note || ""))) researchCapped = true;
            return research.forModel;
          }
          if (editing && playbook === "v2" && (tool.name === "propose_edits" || tool.name === "submit_edits")) {
            const state = editState ?? emptyEditState(sequenceId);
            const rpc = (name: string, args: Record<string, unknown>) => Promise.resolve(supabase.schema("sales").rpc(name, args));
            if (tool.name === "propose_edits") {
              const proposed = await proposeSequenceEdits({
                rpc,
                state,
                toolInput: tool.input,
                actAs,
                vocabulary: vocabulary ?? undefined,
                sourceNames: editNames,
                lookup: async (ids) => resolveSignalIds(salesCallNow, ids),
              });
              await keepEdit(proposed.state);
              if (proposed.draft) {
                liveDraft = proposed.draft;
                hooks?.onDraft?.(proposed.draft);
              }
              if (Date.now() <= deadlineAt) {
                await Promise.race([
                  recordDraftTool(supabase, ready.sessionId, actAs, {
                    shown: Boolean(proposed.draft),
                    issue_count: proposed.issueCount,
                    blocking_count: 0,
                    ops: proposed.opLog,
                  }, "propose_edits"),
                  new Promise((resolve) => setTimeout(resolve, 4000)),
                ]);
              }
              console.info(JSON.stringify({ event: "scout_tool", kind: "propose_edits", op_count: proposed.opCount, ok: proposed.forModel.ok === true, issue_count: proposed.issueCount }));
              return proposed.forModel;
            }
            const submitted = await submitSequenceEdits({
              rpc,
              state,
              actAs,
              summary: typeof asRecord(tool.input)?.change_summary === "string" ? String(asRecord(tool.input)?.change_summary) : "",
              afterSubmit: async () => {
                await rememberReply([{ ref: "", label: "Lead pipeline", steps: [] }]);
              },
              onUnexpectedFailure: (failure) => {
                void reportPortalError(supabase, submitFailedReport({
                  where: `edit_ops_${failure.stage}`,
                  code: failure.sqlstate || "unknown",
                  sqlstate: failure.sqlstate,
                  versionId: failure.versionId,
                  sequenceId,
                  clientId,
                  actAsSession: actAs,
                }));
              },
              reload: async () => {
                const started = await supabase.schema("sales").rpc("start_sequence_edit", { p_sequence_id: sequenceId, p_act_as_session: actAs });
                if (started.error) return null;
                const materials = await loadEditMaterials({
                  supabase, sequenceId, actAs, context: promptContextForScout, start: started.data, startFailed: false,
                });
                if (materials.blocked || !materials.versionId || !materials.contentHash) return null;
                pipelineAsBuilt = materials.text;
                return { versionId: materials.versionId, contentHash: materials.contentHash };
              },
            });
            await keepEdit(submitted.state);
            if (submitted.submitFailure) submitFailureLine = submitted.submitFailure;
            else if (submitted.saved) submitFailureLine = null;
            if (submitted.submitLog && Date.now() <= deadlineAt) {
              await Promise.race([
                recordDraftTool(supabase, ready.sessionId, actAs, {
                  shown: submitted.saved,
                  issue_count: submitted.saved ? 0 : 1,
                  blocking_count: 0,
                  outcome: submitted.submitLog.outcome,
                  batch_id: submitted.submitLog.batchId,
                  version_id: submitted.submitLog.versionId,
                }, "submit_edits"),
                new Promise((resolve) => setTimeout(resolve, 4000)),
              ]);
            }
            if (submitted.saved) {
              savedBox.current = { saved: [{ ref: "", label: "Lead pipeline", steps: [] }], submitted: true, duplicate: false };
              blocking = null;
            }
            return submitted.forModel;
          }
          if (playbook === "v2" && tool.name !== "submit_sequences") {
            return { ok: false, note: "That action is not available on this database yet." };
          }
          if (playbook !== "v2" && editing) return refuseEditSave(EDIT_V1_SAVE_TAG);
          hooks?.onPhase?.("building");
          const sequences = sequencesFromTool(tool.input);
          let savePreview: StepRunnabilityPreview = { available: false, issues: [], result: null };
          if (playbook === "v2") {
            const issue = submitCountIssue(sequences.length);
            if (issue) {
              toolFailed = true;
              blocking = issue;
              return { ok: false, error: issue };
            }
            const aligned = await finishAlignment(sequences[0], {
              supabase,
              vocabulary: vocabulary ?? undefined,
              explicitSettings,
              mode: "save",
            });
            if (aligned.error) {
              const preview = await loadStepRunnability(supabase, sequences[0], actAs);
              const issues = [aligned.error, ...preview.issues.filter((line) => line !== aligned.error)];
              toolFailed = true;
              const mapped = mapRunnability(preview.result);
              return { ok: false, error: aligned.error, issues, ...(mapped.length ? { runnability: mapped } : {}) };
            }
            const resolved = await resolveSignalIds(salesCallNow, signalIdsIn(aligned.sequence));
            let prepared = withCoverageSnapshot(
              ensureInsolvencySources(applySignalResolution(aligned.sequence, resolved), vocabulary?.insolvency_sources_active === true),
              { listSpecUsable: aligned.listSpecUsable },
            );
            if (saveRoute(purpose) === "draft") {
              prepared = prepareEditDefinition(prepared, { explicit: explicitSettings, signalsResolved: resolved.available });
            }
            prepared = keepExistingName(prepared);
            sequences[0] = prepared;
            savePreview = await loadStepRunnability(supabase, sequences[0], actAs);
          }
          if (editing && sequences.length > 0) {
            const dropped = droppedStepKeys(storedDraftStepKeys(promptContextForScout), sequences[0]);
            if (dropped.length) return refuseEditSave(`${EDIT_STEP_DROP_TAG} keys=${dropped.join(",")}`.slice(0, 500));
          }
          if (sequences.length === 0) {
            toolFailed = true;
            blocking = "No lead pipeline was included.";
            return { ok: false, error: "No lead pipeline was included." };
          }
          const hash = handoffHash(tool.input);
          const prior = ready.sessionId && ready.saveMemory
            ? await ready.saveMemory.recall(ready.userId, ready.sessionId, hash)
            : null;
          if (prior && prior.length > 0) {
            savedBox.current = {
              saved: prior.map((item) => ({ ref: item.ref, label: item.label, steps: item.steps })),
              submitted: prior.every((item) => item.submitted),
              duplicate: true,
            };
            return {
              ok: true,
              duplicate: true,
              submitted: prior.every((item) => item.submitted),
              sequences: prior.map((item) => ({ ref: item.ref, label: item.label })),
            };
          }
          try {
            let editForSave = editSave;
            if (saveRoute(purpose) === "draft" && !editForSave && sequenceId) {
              const fresh = await reloadEditVersion();
              if (fresh) {
                editForSave = { sequenceId, expectedVersion: fresh.expectedVersion, versionId: fresh.versionId, reload: reloadEditVersion };
              }
            }
            if (saveRoute(purpose) === "draft" && !editForSave) {
              toolFailed = true;
              blocking = "This lead pipeline could not be saved from this chat. Refresh the page and try again.";
              return { ok: false, error: blocking };
            }
            const saved = await saveHandoff(
              supabase,
              clientId,
              actAs,
              sequences,
              attachSession,
              rememberReply,
              playbook === "v2" ? (sequence) => (Array.isArray(sequence.steps) ? sequence.steps.map(clientVisibleStep).filter(Boolean) : []) : undefined,
              editForSave,
            );
            const mapped = mapRunnability(saved.runnability || savePreview.result);
            const waiting = mapped.some((item) => clientRunnabilityLine(item.status));
            const warnings = waiting ? [CLIENT_NOT_RUNNING_LINE, ...saved.warnings.filter((line) => line !== CLIENT_NOT_RUNNING_LINE)] : saved.warnings;
            const engine = {
              ...(savePreview.issues.length ? { issues: savePreview.issues } : {}),
              ...(warnings.length ? { warnings } : {}),
              ...(mapped.length ? { runnability: mapped } : {}),
            };
            if (saved.submitError) {
              const fixable = /^fix before saving/i.test(saved.submitError);
              toolFailed = !fixable;
              savedBox.current = null;
              if (saved.submitFailure) submitFailureLine = saved.submitFailure;
              return { ok: false, error: saved.submitError, ...(fixable ? { issues: [saved.submitError] } : {}), ...engine };
            }
            blocking = null;
            if (saved.submitted) submitFailureLine = null;
            savedBox.current = { saved: saved.saved, submitted: saved.submitted, duplicate: false };
            if (saved.saved.length > 0) toolFailed = false;
            if (ready.sessionId && ready.saveMemory && saved.saved.length > 0) {
              const rows: SavedSequence[] = saved.saved.map((item) => ({ ...item, submitted: saved.submitted }));
              await ready.saveMemory.remember(ready.userId, ready.sessionId, hash, rows);
            }
            return {
              ok: saved.saved.length > 0,
              submitted: saved.submitted,
              sequences: saved.saved.map((item) => ({ ref: item.ref, label: item.label })),
              ...engine,
            };
          } catch (err) {
            savedBox.current = null;
            const raw = modelSaveError(err instanceof Error ? err.message : "The lead pipeline was not saved.");
            const detail = saveIssueForModel(raw) || raw;
            console.error(`Scout save was rejected: ${detail.slice(0, 1000)}`);
            const fixable = detail !== raw || /^fix before saving/i.test(detail);
            toolFailed = !fixable;
            if (!fixable) blocking = detail;
            return { ok: false, error: detail, ...(fixable ? { issues: [detail] } : {}) };
          }
        },
      });
  } catch (err) {
    if (err instanceof ScoutCallTimeout) throw err;
    const why = describeTurnFailure(err);
    console.error(JSON.stringify({
      event: "scout_turn_failed",
      where: "model_loop",
      ...(ready.jobId ? { job: hashJobId(ready.jobId) } : {}),
      error: why.name,
      status: why.status,
      message: why.message,
      draft_changed: draftChanged,
      draft_touched: draftTouched,
    }));
    await alertTurn("turn_model_error", why.code, "Draft changed this turn: " + (draftChanged ? "yes" : "no") + ".");
    await closeResearch(industryState.key, industryState.set);
    if (draftTouched && liveDraft && !saveRefused && !submitFailureLine && !blocking) return draftedAnswer();
    if (saveRefused) {
      return { status: 200, body: withEngine(withSuggestions(saveRefused, { handoff: false, manual: true })) };
    }
    if (submitFailureLine) {
      return { status: 200, body: withEngine(withSuggestions(submitFailureLine, { handoff: false, manual: false })) };
    }
    if (blocking) {
      return { status: 200, body: withEngine(withSuggestions("", { handoff: false, manual: true })) };
    }
    const done = savedBox.current;
    if (done && done.saved.length > 0 && done.submitted) {
      return {
        status: 200,
        body: withEngine(withSuggestions(done.duplicate ? alreadyWithTeam(done.saved) : confirmSaved(done.saved), {
          handoff: true,
          manual: false,
          sequences: done.saved,
        })),
      };
    }
    return { status: 502, body: { error: EMPTY_REPLY, manual: true } };
  }
  await closeResearch(industryState.key, industryState.set);

  if (saveRefused) {
    return { status: 200, body: withEngine(withSuggestions(saveRefused, { handoff: false, manual: true })) };
  }
  if (submitFailureLine) {
    return { status: 200, body: withEngine(withSuggestions(submitFailureLine, { handoff: false, manual: false })) };
  }

  if (!llm.stub) {
    const done = savedBox.current;
    const saved = done !== null && done.saved.length > 0;
    const textBefore = completion.trim().length;
    let reply = withoutUnsavedClaims(stripForClient(completion), saved, liveDraft !== null).trim();
    const textAfterClaims = reply.length;
    if (playbook === "v2") reply = guardClientText(reply).text;
    if (playbook === "v2" && editNames.length) {
      const redacted = redactSourceNames(reply, editNames);
      if (redacted.hit) console.error(EDIT_SOURCE_REDACT_TAG);
      reply = redacted.text;
    }
    const textAfter = reply.trim().length;
    console.info(JSON.stringify({
      event: "scout_turn",
      ...(ready.jobId ? { job: hashJobId(ready.jobId) } : {}),
      text_before: textBefore,
      text_after_claims: textAfterClaims,
      text_after: textAfter,
      draft: liveDraft !== null,
      playbook,
      exit: textAfter > 0 ? "model_text" : (liveDraft ? "empty_with_draft" : "empty"),
    }));
    const withDraft = (body: ScoutTurnResult["body"]): ScoutTurnResult["body"] => withEngine(body);
    const hasDraft = liveDraft !== null || storedDraft !== null || ready.draft != null;
    let spoken = replyAfterDraft(reply, hasDraft, !llm.stub);
    if ((!spoken.trim() || spoken === EMPTY_REPLY) && !blocking && !(done && done.saved.length > 0)) {
      const outcome = modelOutcome as { finish: string; emptyReasons: string[] } | null;
      const finish = outcome?.finish ?? "unknown";
      console.error(JSON.stringify({
        event: "scout_turn_failed",
        where: "no_reply",
        ...(ready.jobId ? { job: hashJobId(ready.jobId) } : {}),
        finish,
        empty_reason: outcome?.emptyReasons ?? [],
        draft_changed: draftChanged,
        draft_touched: draftTouched,
      }));
      await alertTurn(
        "turn_no_reply",
        ("empty_" + finish).slice(0, 40),
        "Why the model said nothing: " + ((outcome?.emptyReasons ?? []).join(", ") || "not recorded") + ". Draft changed this turn: " + (draftChanged ? "yes" : "no") + ".",
      );
      if (liveDraft && (draftChanged || draftTouched)) spoken = draftedAnswer().body.reply || spoken;
    }
    if (blocking) {
      return { status: 200, body: withDraft(withSuggestions(spoken, { handoff: false, manual: true })) };
    }
    if (done && done.saved.length > 0 && done.submitted) {
      return {
        status: 200,
        body: withDraft(withSuggestions(done.duplicate ? alreadyWithTeam(done.saved) : confirmSaved(done.saved), {
          handoff: true,
          manual: false,
          sequences: done.saved,
        })),
      };
    }
    if (toolFailed && !(savedBox.current && savedBox.current.saved.length > 0)) {
      reply = `${reply}\n\nScout could not save that lead pipeline. You can fill in the form instead.`.trim();
      return { status: 200, body: withDraft(withSuggestions(reply, { handoff: false, manual: true })) };
    }
    return { status: 200, body: withDraft(withSuggestions(spoken, { handoff: false, manual: false })) };
  }

  const extracted = extractHandoff(completion);
  if (extracted.sequences.length === 0) {
    return { status: 200, body: withSuggestions(replyAfterDraft(stripForClient(extracted.visible), false), { handoff: false, manual: false }) };
  }
  if (playbook !== "v2" && editing) {
    console.error(EDIT_V1_SAVE_TAG);
    return { status: 200, body: withSuggestions(EDIT_SAVE_REFUSED_LINE, { handoff: false, manual: true }) };
  }
  if (editing) {
    console.error(EDIT_FULL_SAVE_TAG);
    return { status: 200, body: withSuggestions(FULL_SAVE_ISSUE, { handoff: false, manual: true }) };
  }
  try {
    const saved = await saveHandoff(supabase, clientId, actAs, extracted.sequences, attachSession, rememberReply);
    if (saved.submitError) {
      const line = saved.submitFailure ?? stripForClient(extracted.visible);
      return {
        status: 200,
        body: {
          ...withSuggestions(line, { handoff: false, manual: !saved.submitFailure }),
        },
      };
    }
    const reply = [stripForClient(extracted.visible), saved.submitted ? CONFIRMATION : "The draft is saved. Open it and press Submit when you are ready."].filter(Boolean).join("\n\n");
    return {
      status: 200,
      body: withSuggestions(reply, {
        handoff: saved.submitted,
        manual: false,
        sequences: saved.saved,
      }),
    };
  } catch (err) {
    if (err instanceof ScoutCallTimeout) throw err;
    return {
      status: 200,
      body: withSuggestions(`${withoutUnsavedClaims(stripForClient(extracted.visible), false)}\n\nScout could not save that lead pipeline. You can fill in the form instead.`.trim(), {
        handoff: false,
        manual: true,
      }),
    };
  }
}

export async function runScoutTurn(input: {
  supabase: SupabaseClient;
  userId: string;
  body: unknown;
  env?: Record<string, string | undefined>;
  fetchImpl?: FetchImpl;
  hooks?: ScoutHooks;
  saveMemory?: SaveMemory;
  homeworkMemory?: HomeworkMemory;
  editOpsMemory?: EditOpsMemory;
  skipRateLimit?: boolean;
}): Promise<ScoutTurnResult> {
  const opened = await openScoutTurn(input);
  if ("status" in opened) return opened;
  return finishScoutTurn(opened, input.hooks);
}
