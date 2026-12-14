"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { PipelineThread } from "@/components/sequences/pipeline-thread";
import { readActAsCookie } from "@/lib/act-as";
import { useAdmin } from "@/components/admin/context";
import { StepEditor } from "@/components/sequences/step-editor";
import { StaffActionsPanel } from "@/components/admin/staff-actions";
import { AdminPage } from "@/components/admin/ui";
import { Button, Field, Notice } from "@/components/ui";
import { loadHeldSteps, loadVersionBuildPlan } from "@/lib/admin/build-plan";
import { pipelineClientView, type PipelineClientView } from "@/lib/admin/pipeline-list";
import {
  adminApproveSequence,
  adminRejectSequence,
  adminRequestChanges,
  adminSequenceReview,
  setDailyIntakeLimit,
  setDraftMatchStrictness,
  setMatchStrictness,
  staffPauseSequence,
  staffResumeSequence,
  staffSaveDraft,
  staffSubmitForApproval,
  staffWithdrawVersion,
} from "@/lib/admin/sequence-staff";
import { HiddenSetupPanel, StaffSetupDetail } from "@/components/admin/staff-setup";
import {
  asStaffSteps,
  definitionForStaffSave,
  editBeforeApproving,
  newDraftLabel,
  openDraftForEdit,
  parseStaffSteps,
  removalReasonIssue,
  signalChainIssue,
  withConfirmingGate,
  withoutTrigger,
  withTriggerEdit,
  withTriggerRestored,
  reviewInternalSettings,
  reviewRawSettings,
  staffEditMode,
  REMOVAL_REASON_MAX,
  type StaffDraftCalls,
  type StaffRemoval,
  type StaffStep,
} from "@/lib/admin/staff-pipeline";
import { REVIEW_REASONS, reviewDecisionIssue } from "@/lib/scout/v2/review";
import { MatchStrictnessControl } from "@/components/admin/match-strictness";
import { CompanyFilterPanel } from "@/components/admin/company-filter";
import { filterPayload, loadCompanyFilter, type CompanyFilterState } from "@/lib/admin/company-filter";
import {
  draftVersionSettings,
  parseDraftMatchWrite,
  parseStaffMatchStrictness,
  staffMatchFromSetter,
  type StaffMatchStatus,
} from "@/lib/admin/match-strictness";
import { INSOLVENCY_INACTIVE_LINE, INSOLVENCY_STEP_KEY } from "@/lib/scout/v2/pipeline-settings";
import { plainEnrolRefusal, plainQueueRequest, plainSecretLine } from "@/lib/admin/staff-wording";
import { staffKeyLine, staffQueueRequests } from "@/lib/scout/v2/setup";
import { BuildPlanList, RunnabilityStatusChip } from "@/components/admin/runnability-notice";
import { RemovalTicks, SequenceDiffList } from "@/components/admin/sequence-diff";
import { IntakeEditor, IntakeLine } from "@/components/sequences/intake-line";
import { parseSeqDiff, removalsAcknowledged, type SeqDiffView } from "@/lib/sequences/edit-guard";
import { intakeFromStaffSave, type PipelineIntake } from "@/lib/sequences/intake";
import { mapRunnability, withPlainStepReasons, type StepRunnabilityInfo } from "@/lib/scout/v2/pipeline-settings";
import { loadVersionRunnability, spendRuleLines } from "@/lib/scout/v2/runnability";
import { getSeqVocabulary } from "@/lib/scout/v2/vocabulary";
import {
  loadVersionSourceCoverage,
  readStoredCoverage,
  staffChoiceRows,
  staffCoverageBanner,
  targetListReadback,
  type ThinCoverage,
} from "@/lib/scout/v2/coverage";
import {
  APPROVAL_GOES_LIVE,
  contactOrderIssue,
  diffLines,
  displayTitle,
  parseCard,
  parseVersion,
  refVersion,
  setupTasks,
  staffMay,
  staffSourceLines,
  type DiffLine,
  type SequenceStep,
} from "@/lib/sequences/model";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function SequenceReview({ versionId, listHref = "/admin/lead-pipelines" }: { versionId: string; listHref?: string }) {
  const { supabase, whoami } = useAdmin();
  const router = useRouter();
  const gates = staffMay(whoami.can, whoami.role);
  const [title, setTitle] = useState("Lead pipeline");
  const [clientView, setClientView] = useState<PipelineClientView | null>(null);
  const [refLine, setRefLine] = useState("");
  const [sequenceId, setSequenceId] = useState("");
  const [status, setStatus] = useState("");
  const [versionStatus, setVersionStatus] = useState("");
  const [expectedVersion, setExpectedVersion] = useState(0);
  const [baseSteps, setBaseSteps] = useState<SequenceStep[]>([]);
  const [steps, setSteps] = useState<StaffStep[]>([]);
  const [savedSteps, setSavedSteps] = useState<StaffStep[]>([]);
  const [rawSettings, setRawSettings] = useState<Record<string, unknown>>({});
  const [savedInternal, setSavedInternal] = useState<Record<string, unknown>>({});
  const [editedInternal, setEditedInternal] = useState<Record<string, Record<string, unknown>>>({});
  const [removals, setRemovals] = useState<StaffRemoval[]>([]);
  const [removing, setRemoving] = useState<{ key: string; reason: string } | null>(null);
  const [sequenceRaw, setSequenceRaw] = useState<Record<string, unknown>>({});
  const [confirmPull, setConfirmPull] = useState(false);
  const [gateIssue, setGateIssue] = useState<string | null>(null);
  const [savedSettings, setSavedSettings] = useState<Record<string, unknown>>({});
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [internal, setInternal] = useState<Record<string, unknown>>({});
  const [liveCoverage, setLiveCoverage] = useState<ThinCoverage | "unknown" | null>(null);
  const [snapshot, setSnapshot] = useState<ThinCoverage | null>(null);
  const [insolvencySourcesActive, setInsolvencySourcesActive] = useState(false);
  const [filterRead, setFilterRead] = useState<CompanyFilterState | null>(null);
  const [runnability, setRunnability] = useState<Record<string, unknown> | null>(null);
  const [buildPlan, setBuildPlan] = useState<StepRunnabilityInfo[] | null>(null);
  const [heldByStep, setHeldByStep] = useState<Record<string, number>>({});
  const [intake, setIntake] = useState<PipelineIntake | null>(null);
  const [liveMatch, setLiveMatch] = useState<StaffMatchStatus | null>(null);
  const [pendingDraft, setPendingDraft] = useState<{ settings: Record<string, unknown>; internal: Record<string, unknown> } | null>(null);
  const [reviewRaw, setReviewRaw] = useState<unknown[]>([]);
  const [diff, setDiff] = useState<DiffLine[]>([]);
  const [stepDiff, setStepDiff] = useState<SeqDiffView>({ steps: [], removals: [], summary: "" });
  const [tickedRemovals, setTickedRemovals] = useState<string[]>([]);
  const [showSources, setShowSources] = useState(false);
  const [tab, setTab] = useState<"review" | "chats">("review");
  const [canDecide, setCanDecide] = useState(false);
  const [own, setOwn] = useState(false);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [stepKey, setStepKey] = useState("");
  const [liveBy, setLiveBy] = useState("");
  const [tasks, setTasks] = useState("");
  const [pauseReason, setPauseReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** Feedback for the edit and save buttons, shown next to them so it is never off screen. */
  const [editNote, setEditNote] = useState<{ area: "edit" | "save" | "decision"; text: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const loadGen = useRef(0);

  const load = useCallback(() => {
    const ticket = ++loadGen.current;
    return adminSequenceReview(supabase, versionId)
      .then((result) => {
        if (ticket !== loadGen.current) return;
        const row = asRecord(result);
        const card = parseCard(row.sequence);
        const review = parseVersion(row.review_version);
        const base = parseVersion(row.base_version);
        const sequence = asRecord(row.sequence);
        setClientView(pipelineClientView(sequence));
        const nextSequenceId = typeof sequence.sequence_id === "string" ? sequence.sequence_id : card?.sequence_id || "";
        setSequenceId(nextSequenceId);
        setIntake(card?.intake ?? null);
        setLiveMatch(parseStaffMatchStrictness(sequence));
        setPendingDraft(draftVersionSettings(row, review?.status || ""));
        setStatus(typeof sequence.status === "string" ? sequence.status : card?.status || "");
        setTitle(card ? displayTitle(card) : "Lead pipeline");
        setRefLine(card ? refVersion(card) : "");
        setReviewRaw(Array.isArray(asRecord(row.review_version).steps) ? asRecord(row.review_version).steps as unknown[] : []);
        const reviewVersion = asRecord(row.review_version);
        const hidden = reviewInternalSettings(reviewVersion);
        setInternal(hidden);
        setSavedInternal(hidden);
        setRawSettings(reviewRawSettings(reviewVersion));
        setSavedSettings(reviewRawSettings(reviewVersion));
        setSequenceRaw(sequence);
        setEditedInternal({});
        setRemovals([]);
        setRemoving(null);
        setConfirmPull(false);
        setGateIssue(null);
        setSnapshot(readStoredCoverage(reviewVersion));
        setLiveCoverage(null);
        void loadVersionSourceCoverage(supabase, versionId).then((next) => setLiveCoverage(next));
        void loadVersionRunnability(supabase, versionId).then((next) => setRunnability(next));
        void loadVersionBuildPlan(supabase, versionId).then((next) => setBuildPlan(next));
        void loadHeldSteps(supabase, nextSequenceId || null).then((rows) => {
          const counts: Record<string, number> = {};
          for (const row of rows) {
            if (nextSequenceId && row.sequenceId && row.sequenceId !== nextSequenceId) continue;
            counts[row.stepKey] = (counts[row.stepKey] ?? 0) + row.heldLeads;
          }
          setHeldByStep(counts);
        });
        void getSeqVocabulary(supabase).then((vocabulary) => setInsolvencySourcesActive(vocabulary.insolvency_sources_active));
        setFilterRead(null);
        if (nextSequenceId) {
          // The engine's labels, and the filter in force with its source. A failed read keeps the plain names.
          void loadCompanyFilter(supabase, { sequenceId: nextSequenceId })
            .then((next) => { if (ticket === loadGen.current) setFilterRead(next); })
            .catch(() => undefined);
        }
        if (review) {
          const staffSteps = parseStaffSteps(reviewVersion.steps);
          setSteps(staffSteps);
          setSavedSteps(staffSteps);
          setSettings(review.settings);
          setVersionStatus(review.status);
          setExpectedVersion(review.version);
        }
        setBaseSteps(base?.steps ?? []);
        setDiff(diffLines(row.client_diff || row.diff));
        setStepDiff(parseSeqDiff(row.diff ?? row.client_diff));
        setTickedRemovals([]);
        setCanDecide(row.can_decide !== false);
        setOwn(row.is_own_submission === true);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "This review could not be opened."));
  }, [supabase, versionId]);

  useEffect(() => {
    setError(null);
    setEditNote(null);
    load();
  }, [load]);

  const mayApprove = gates.approve && canDecide && versionStatus === "awaiting_approval";
  const mayEdit = gates.edit && (versionStatus === "draft" || versionStatus === "changes_requested");
  const editMode = staffEditMode({ canEdit: gates.edit, versionStatus, sequenceStatus: status });
  const dirty = JSON.stringify(steps) !== JSON.stringify(savedSteps)
    || JSON.stringify(internal) !== JSON.stringify(savedInternal)
    || JSON.stringify(rawSettings) !== JSON.stringify(savedSettings)
    || Object.keys(editedInternal).length > 0
    || removals.length > 0;
  const saveIssue = gateIssue ?? signalChainIssue(rawSettings) ?? (mayEdit ? contactOrderIssue(steps) : null);
  const staffCalls: StaffDraftCalls = {
    withdraw: (id, withdrawNote) => staffWithdrawVersion(supabase, id, withdrawNote),
    save: (input) => staffSaveDraft(supabase, input),
  };

  function draftDefinition(mode: "carry" | "explicit") {
    return definitionForStaffSave({ steps, settings: rawSettings, internalSettings: internal, mode, editedInternal, removals });
  }

  function goTo(nextVersionId: string, done: string) {
    setMessage(done);
    if (nextVersionId && nextVersionId !== versionId) router.push(`/admin/lead-pipelines/${encodeURIComponent(nextVersionId)}`);
    else void load();
  }

  async function saveDraft(send: boolean) {
    setBusy(true);
    setError(null);
    setEditNote(null);
    try {
      const saved = asRecord(await staffSaveDraft(supabase, {
        sequenceId,
        expectedVersion,
        definition: draftDefinition("carry"),
        changeSummary: removals.length ? `Admin edit. Removed: ${removals.map((item) => `${item.key} (${item.reason.trim()})`).join("; ")}`.slice(0, 1000) : "Admin edit",
      }));
      const savedId = typeof saved.version_id === "string" && saved.version_id ? saved.version_id : versionId;
      if (!send) {
        goTo(savedId, "Draft saved.");
        return;
      }
      try {
        await staffSubmitForApproval(supabase, savedId, "Sent by admin");
      } catch (err) {
        setEditNote({ area: "save", text: `The draft was saved, but it was not sent for approval. ${err instanceof Error ? err.message : ""}`.trim() });
        if (savedId !== versionId) router.push(`/admin/lead-pipelines/${encodeURIComponent(savedId)}`);
        else void load();
        return;
      }
      goTo(savedId, "Sent for approval. You can approve it now.");
    } catch (err) {
      setEditNote({ area: "save", text: err instanceof Error ? err.message : "That was not saved." });
    } finally {
      setBusy(false);
    }
  }

  async function pullBackForEdits() {
    setBusy(true);
    setError(null);
    setEditNote(null);
    try {
      const opened = await editBeforeApproving(staffCalls, { versionId, version: expectedVersion, sequenceId, definition: draftDefinition("explicit") });
      setConfirmPull(false);
      goTo(opened.versionId, "Pulled back for edits. Change it, then save and send it for approval.");
    } catch (err) {
      setEditNote({ area: "edit", text: err instanceof Error ? err.message : "That could not be opened for edits." });
      setConfirmPull(false);
      void load();
    } finally {
      setBusy(false);
    }
  }

  async function openNewDraft() {
    setBusy(true);
    setError(null);
    setEditNote(null);
    try {
      const opened = await openDraftForEdit(staffCalls, {
        sequence: sequenceRaw,
        currentVersionId: versionId,
        fallbackVersion: expectedVersion,
        sequenceId,
        definition: draftDefinition("explicit"),
      });
      goTo(opened.versionId, opened.existing ? "This lead pipeline already has an open version. It is opened here." : "Draft opened. Change it, then save and send it for approval.");
    } catch (err) {
      setEditNote({ area: "edit", text: err instanceof Error ? err.message : "The draft could not be opened." });
    } finally {
      setBusy(false);
    }
  }

  function removeStep(key: string) {
    if (!savedSteps.some((step) => step.key === key)) {
      setSteps((current) => current.filter((step) => step.key !== key));
      setRawSettings((current) => withoutTrigger(current, key));
      setEditedInternal((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
      return;
    }
    setRemoving({ key, reason: "" });
  }

  async function decide(action: () => Promise<unknown>, done: string, area: "top" | "decision" = "top") {
    setBusy(true);
    setError(null);
    setEditNote(null);
    try {
      await action();
      setMessage(done);
      load();
    } catch (err) {
      const text = err instanceof Error ? err.message : "That was not saved.";
      if (area === "decision") setEditNote({ area: "decision", text });
      else setError(text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminPage title={title} description={refLine || "Review this version against the one that is live."}>
      <Link href={listHref} className="text-sm text-muted">Back to lead pipelines</Link>
      {clientView ? (
        <p className="text-sm">
          <Link href={clientView.href} className="font-semibold underline">{clientView.name}</Link>
          {clientView.creator ? <span className="text-muted"> · {clientView.creator}</span> : null}
        </p>
      ) : null}
      {sequenceId ? <StaffActionsPanel entityType="pipeline" entityId={sequenceId} /> : null}
      <div className="flex gap-2" role="tablist" aria-label="Lead pipeline">
        <button type="button" role="tab" aria-selected={tab === "review"} className={tab === "review" ? "btn btn-primary" : "btn btn-secondary"} onClick={() => setTab("review")}>Review</button>
        <button type="button" role="tab" aria-selected={tab === "chats"} className={tab === "chats" ? "btn btn-primary" : "btn btn-secondary"} onClick={() => setTab("chats")}>Scout chats</button>
      </div>
      {tab === "chats" && sequenceId ? (
        <PipelineThread supabase={supabase} sequenceId={sequenceId} actAsSession={readActAsCookie()} staff />
      ) : null}
      {tab === "chats" ? null : <>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {message ? <Notice tone="good">{message}</Notice> : null}
      {own ? <Notice>You submitted this. You can still approve it.</Notice> : null}
      <p className="text-sm">{APPROVAL_GOES_LIVE}</p>

      {gates.pause && sequenceId ? (
        <div className="flex flex-wrap items-center gap-2">
          <input className="input w-56" placeholder="Reason" value={pauseReason} onChange={(event) => setPauseReason(event.target.value)} aria-label="Pause reason" />
          {status === "live" ? (
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void decide(() => staffPauseSequence(supabase, sequenceId, pauseReason), "Paused.")}>Pause</Button>
          ) : null}
          {status === "paused" ? (
            <Button type="button" disabled={busy} onClick={() => void decide(() => staffResumeSequence(supabase, sequenceId, pauseReason), "Resumed.")}>Resume</Button>
          ) : null}
        </div>
      ) : null}

      {editMode !== "none" ? (
        <section className="card grid gap-2 p-4" aria-label={editMode === "new_draft" ? "Edit lead pipeline" : editMode === "edit" ? "Edit draft" : "Edit before approving"}>
          {editNote?.area === "edit" ? <div role="alert"><Notice tone="danger">{editNote.text}</Notice></div> : null}
          {editMode === "edit_before_approving" ? (
            confirmPull ? (
              <>
                <p className="text-sm">This pulls this version back into an editable draft and closes any open client Scout chat on it. You can then edit it, send it for approval and approve it.</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" disabled={busy} onClick={() => void pullBackForEdits()}>{busy ? "Opening…" : "Pull back and edit"}</Button>
                  <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirmPull(false)}>Cancel</Button>
                </div>
              </>
            ) : (
              <div>
                <Button type="button" variant="secondary" disabled={busy || !sequenceId} onClick={() => setConfirmPull(true)}>Edit before approving</Button>
              </div>
            )
          ) : null}
          {editMode === "new_draft" ? (
            <>
              <p className="text-sm text-muted">Opens an editable draft from this version, or the draft that is already open. The live version keeps running until the new one is approved.</p>
              <div>
                <Button type="button" disabled={busy || !sequenceId} onClick={() => void openNewDraft()}>{busy ? "Opening…" : newDraftLabel(status)}</Button>
              </div>
            </>
          ) : null}
          {editMode === "edit" ? (
            <>
              <p className="text-sm text-muted">This is a draft. Change it below, then save it or send it for approval.</p>
              <div>
                <Button type="button" variant="secondary" onClick={() => document.getElementById("edit-draft")?.scrollIntoView({ behavior: "smooth", block: "start" })}>Go to save and send</Button>
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      <div className="flex items-center justify-between gap-3">
        <h2 className="font-serif text-2xl">Against the live version</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={showSources} onChange={(event) => setShowSources(event.target.checked)} />
          Show sources
        </label>
      </div>
      {stepDiff.steps.length > 0 ? <SequenceDiffList summary={stepDiff.summary} steps={stepDiff.steps} /> : null}
      {diff.length > 0 ? (
        <ul className="text-sm text-muted">
          {(stepDiff.steps.length > 0 ? diff.filter((line) => line.kind === "link") : diff).map((line) => (
            <li key={`${line.kind}-${line.text}`}>{line.kind === "link" ? line.text : `${line.kind}: ${line.text}`}</li>
          ))}
        </ul>
      ) : stepDiff.steps.length > 0 ? null : <p className="text-sm text-muted">No labelled changes.</p>}
      {spendRuleLines(runnability).map((line) => <Notice key={line} tone="warn">{line}</Notice>)}
      {buildPlan ? <BuildPlanList steps={withPlainStepReasons(buildPlan, runnability)} heldByStep={heldByStep} /> : null}
      {intake && sequenceId ? (
        <section className="card grid gap-2 p-4">
          <h2 className="font-semibold">New leads a day</h2>
          <IntakeLine intake={intake} staff />
          <IntakeEditor
            intake={intake}
            disabled={busy}
            onSave={async (limit, reason) => {
              const returned = await setDailyIntakeLimit(supabase, { sequenceId, limit, reason });
              setIntake((current) => current ? intakeFromStaffSave(current, limit, reason, returned) : current);
              setMessage("Daily limit saved.");
              await load();
              setIntake((current) => current && current.dailyLimit !== limit ? intakeFromStaffSave(current, limit, reason, null) : current);
            }}
          />
        </section>
      ) : null}
      <PipelineStaffSummary
        settings={settings}
        internal={internal}
        live={liveCoverage}
        snapshot={snapshot}
        insolvencySourcesActive={insolvencySourcesActive || !steps.some((step) => step.key === INSOLVENCY_STEP_KEY)}
        steps={steps}
        companyFilter={filterRead}
        isLiveVersion={versionStatus === "live"}
      />
      {versionStatus ? (
        <MatchStrictnessControl
          settings={settings}
          internal={internal}
          versionStatus={versionStatus}
          canEdit={gates.edit}
          disabled={busy}
          live={liveMatch}
          draftSettings={pendingDraft?.settings ?? null}
          draftInternal={pendingDraft?.internal ?? null}
          onAdjust={async (value, reason) => {
            if (!sequenceId) throw new Error("That lead pipeline could not be found.");
            const returned = await setMatchStrictness(supabase, { sequenceId, value, reason });
            const next = staffMatchFromSetter(returned);
            if (next) setLiveMatch(next);
            await load();
            setMessage(value === null ? "Adjustment cleared." : "Saved on the live lead pipeline.");
          }}
          onSaveDraft={async (value, reason) => {
            if (!sequenceId) throw new Error("That lead pipeline could not be found.");
            const returned = await setDraftMatchStrictness(supabase, { sequenceId, value, reason });
            const written = parseDraftMatchWrite(returned);
            await load();
            if (written?.version != null) setExpectedVersion(written.version);
            if (written) {
              setSettings((current) => {
                const pipeline = current.pipeline_settings && typeof current.pipeline_settings === "object"
                  ? { ...(current.pipeline_settings as Record<string, unknown>) }
                  : {};
                if (written.after) pipeline.match_strictness = written.after;
                else delete pipeline.match_strictness;
                return { ...current, pipeline_settings: pipeline };
              });
            }
            setMessage(value === null ? "Draft choice cleared." : "Saved on this draft.");
          }}
        />
      ) : null}
      {sequenceId ? <CompanyFilterPanel supabase={supabase} scope={{ sequenceId }} disabled={busy} /> : null}
      <div className="grid gap-3 lg:grid-cols-2">
        <StepColumn title="Live" steps={baseSteps} raw={[]} showSources={false} insolvencySourcesActive={insolvencySourcesActive} statuses={[]} />
        <StepColumn title="This version" steps={steps} raw={reviewRaw} showSources={showSources} insolvencySourcesActive={insolvencySourcesActive} statuses={buildPlan && buildPlan.length > 0 ? buildPlan : mapRunnability(runnability)} />
      </div>

      <HiddenSetupPanel
        internalSettings={internal}
        settings={rawSettings}
        editable={mayEdit}
        disabled={busy}
        onApply={(next) => setInternal(next)}
      />
      <StaffSetupDetail
        key={versionId}
        steps={steps}
        settings={rawSettings}
        editable={mayEdit}
        disabled={busy}
        onGateChange={(change) => setRawSettings((current) => withConfirmingGate(current, change))}
        onGateIssue={setGateIssue}
        onApply={(key, next) => {
          if (next.role !== undefined || next.angle !== undefined) {
            setRawSettings((current) => withTriggerEdit(current, key, { role: next.role, angle: next.angle }));
          }
          setSteps((current) => current.map((step) => step.key === key
            ? {
              ...step,
              client_settings: next.clientSettings,
              internal: { ...next.internal, ...(step.internal?.readiness !== undefined ? { readiness: step.internal.readiness } : {}), ...(step.internal?.sources !== undefined ? { sources: step.internal.sources } : {}) },
            }
            : step));
          setEditedInternal((current) => ({ ...current, [key]: next.internal }));
          setMessage("Applied. Save the draft to keep it.");
        }}
      />

      {mayEdit ? (
        <section id="edit-draft" className="grid scroll-mt-4 gap-3">
          <h2 className="font-serif text-2xl">Edit draft</h2>
          <StepEditor steps={steps} disabled={busy} onChange={(next) => setSteps(asStaffSteps(next))} onRemove={removeStep} />
          {removing ? (
            <div className="card grid gap-2 p-3">
              <Field
                label={`Why remove ${steps.find((step) => step.key === removing.key)?.client_label || "this step"}?`}
                hint={`Required. 5 to ${REMOVAL_REASON_MAX} characters. Kept with the change.`}
                error={removing.reason && removalReasonIssue(removing.reason) ? removalReasonIssue(removing.reason) : null}
              >
                <textarea className="textarea" value={removing.reason} maxLength={REMOVAL_REASON_MAX} onChange={(event) => setRemoving({ ...removing, reason: event.target.value })} aria-label="Reason for removing the step" />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="danger"
                  disabled={busy || removalReasonIssue(removing.reason) !== null}
                  onClick={() => {
                    setSteps((current) => current.filter((step) => step.key !== removing.key));
                    setRawSettings((current) => withoutTrigger(current, removing.key));
                    setRemovals((current) => [...current.filter((item) => item.key !== removing.key), { key: removing.key, reason: removing.reason.trim() }]);
                    setRemoving(null);
                  }}
                >
                  Remove step
                </Button>
                <Button type="button" variant="ghost" onClick={() => setRemoving(null)}>Keep it</Button>
              </div>
            </div>
          ) : null}
          {removals.length > 0 ? (
            <ul className="grid gap-1 text-sm">
              {removals.map((item) => {
                const original = savedSteps.find((step) => step.key === item.key);
                return (
                  <li key={item.key} className="flex flex-wrap items-center gap-2">
                    <span>Removing {original?.client_label || item.key}: {item.reason}</span>
                    <button
                      type="button"
                      className="text-copper underline"
                      onClick={() => {
                        setRemovals((current) => current.filter((row) => row.key !== item.key));
                        if (original) setSteps((current) => current.some((step) => step.key === item.key) ? current : [...current, original]);
                        setRawSettings((current) => withTriggerRestored(current, savedSettings, item.key));
                      }}
                    >
                      Undo
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {saveIssue ? <Notice tone="danger">{saveIssue}</Notice> : null}
          {editNote?.area === "save" ? <div role="alert"><Notice tone="danger">{editNote.text}</Notice></div> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" disabled={busy || !dirty || !sequenceId || saveIssue !== null} onClick={() => void saveDraft(false)}>
              Save draft
            </Button>
            <Button type="button" disabled={busy || !sequenceId || steps.length === 0 || saveIssue !== null} onClick={() => void saveDraft(true)}>
              Save and send for approval
            </Button>
          </div>
        </section>
      ) : null}

      {mayApprove ? (
        <section className="card grid gap-3 p-4">
          <h2 className="font-serif text-2xl">Decision</h2>
          <Field label="Note" hint="Optional for approval. Required when you ask for changes or reject.">
            <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
          <Field label="Step" hint="Optional. Which step the change is about.">
            <select className="select" value={stepKey} onChange={(event) => setStepKey(event.target.value)}>
              <option value="">Whole lead pipeline</option>
              {steps.map((step) => <option key={step.key} value={step.key}>{step.client_label}</option>)}
            </select>
          </Field>
          <Field label="Go live by" hint="Optional. A date we record. Nothing waits on it.">
            <input className="input" type="date" value={liveBy} onChange={(event) => setLiveBy(event.target.value)} />
          </Field>
          <Field label="Setup tasks" hint="Optional. One task on each line.">
            <textarea className="textarea" value={tasks} onChange={(event) => setTasks(event.target.value)} />
          </Field>
          <Field label="Reason" hint="Required when you ask for changes or reject. These are not the lead-reject reasons.">
            <select className="select" value={reason} onChange={(event) => setReason(event.target.value)} aria-label="Review reason">
              <option value="">Choose a reason</option>
              {REVIEW_REASONS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </Field>
          {stepDiff.removals.length > 0 ? (
            <RemovalTicks
              items={stepDiff.removals}
              ticked={tickedRemovals}
              onToggle={(id) => setTickedRemovals((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])}
            />
          ) : null}
          {editNote?.area === "decision" ? <div role="alert"><Notice tone="danger">{editNote.text}</Notice></div> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy || !removalsAcknowledged(stepDiff.removals, tickedRemovals)} onClick={() => void decide(() => adminApproveSequence(supabase, {
              versionId,
              note,
              liveBy: liveBy || null,
              setupTasks: setupTasks(tasks) ?? null,
              acknowledgeRemovals: stepDiff.removals.length > 0 ? stepDiff.removals.map((item) => item.id) : undefined,
            }), "Approved. This version is live.", "decision")}
            >
              Approve and go live
            </Button>
            <Button type="button" variant="secondary" disabled={busy || reviewDecisionIssue({ action: "changes", reason, note }) !== null} onClick={() => void decide(() => adminRequestChanges(supabase, { versionId, note: note.trim(), stepKey: stepKey || null, reason }), "Sent back for changes.", "decision")}>
              Ask for changes
            </Button>
            <Button type="button" variant="danger" disabled={busy || reviewDecisionIssue({ action: "reject", reason, note }) !== null} onClick={() => void decide(() => adminRejectSequence(supabase, { versionId, reason, note: note.trim() }), "Rejected.", "decision")}>
              Reject
            </Button>
          </div>
        </section>
      ) : (
        <p className="text-sm text-muted">
          {!gates.approve ? "You cannot approve lead pipelines." : !canDecide ? "You cannot decide this version." : "This version is not waiting for a decision."}
        </p>
      )}
      </>}
    </AdminPage>
  );
}

function PipelineStaffSummary({
  settings,
  internal,
  live,
  snapshot,
  insolvencySourcesActive,
  steps,
  companyFilter,
  isLiveVersion,
}: {
  steps: Array<{ key?: string }>;
  /** sales.admin_company_filter for this lead pipeline. Its effective filter is the live version's. */
  companyFilter: CompanyFilterState | null;
  isLiveVersion: boolean;
  settings: Record<string, unknown>;
  internal: Record<string, unknown>;
  live: ThinCoverage | "unknown" | null;
  snapshot: ThinCoverage | null;
  insolvencySourcesActive: boolean;
}) {
  const rules = settings.qualification_rules && typeof settings.qualification_rules === "object"
    ? settings.qualification_rules as Record<string, unknown>
    : null;
  const hasChoices = !!settings.pipeline_settings && typeof settings.pipeline_settings === "object";
  const rows = hasChoices ? staffChoiceRows(settings, internal, steps, {
    effective: isLiveVersion && companyFilter ? { ...filterPayload(companyFilter.effective), source: companyFilter.source } : undefined,
    labels: companyFilter ?? undefined,
  }) : [];
  const list = targetListReadback(rules?.list_spec);
  const note = internal.coverage && typeof internal.coverage === "object" ? (internal.coverage as Record<string, unknown>).note : null;
  const banner = staffCoverageBanner({
    live,
    snapshot,
    scoutNote: typeof note === "string" ? note : null,
    insolvencySourcesActive,
    listCodes: Array.isArray((rules?.list_spec as Record<string, unknown> | undefined)?.sic_prefixes)
      ? ((rules?.list_spec as Record<string, unknown>).sic_prefixes as unknown[]).filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [],
    matchStrictness: hasChoices && typeof (settings.pipeline_settings as Record<string, unknown>).match_strictness === "string"
      ? (settings.pipeline_settings as Record<string, unknown>).match_strictness as string
      : null,
  });
  if (!banner && rows.length === 0 && list.length === 0 && insolvencySourcesActive) return null;
  return (
    <section className="grid gap-3" aria-label="Lead pipeline choices">
      {banner ? (
        <Notice tone={banner.tone}>
          <p>{banner.text}</p>
          {banner.note ? <p className="mt-1">{banner.note}</p> : null}
          {banner.snapshotNote ? <p className="mt-1">{banner.snapshotNote}</p> : null}
        </Notice>
      ) : null}
      {!banner && !insolvencySourcesActive ? <Notice tone="warn"><p>{INSOLVENCY_INACTIVE_LINE}</p></Notice> : null}
      <dl className="grid gap-2 text-sm">
        {rows.map((row) => (
          <div key={row.label}>
            <dt className="font-semibold">{row.label}</dt>
            <dd>{row.value}{row.flag ? ` · ${row.flag}` : ""}</dd>
          </div>
        ))}
      </dl>
      {list.length ? (
        <div className="text-sm">
          <p className="font-semibold">Target list</p>
          <ul className="mt-1 grid gap-1 text-muted">
            {list.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function StepColumn({
  title,
  steps,
  raw,
  showSources,
  insolvencySourcesActive,
  statuses,
}: {
  title: string;
  steps: SequenceStep[];
  raw: unknown[];
  showSources: boolean;
  insolvencySourcesActive: boolean;
  statuses: StepRunnabilityInfo[];
}) {
  return (
    <section className="card p-4">
      <h3 className="font-serif text-xl">{title}</h3>
      {steps.length === 0 ? <p className="mt-2 text-sm text-muted">No steps.</p> : null}
      <ol className="mt-3 grid gap-3">
        {steps.map((step) => {
          const sources = showSources ? staffSourceLines(raw.find((item) => {
            const row = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
            return row?.key === step.key;
          })) : [];
          const rawStep = raw.find((item) => {
            const row = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
            return row?.key === step.key;
          });
          const queues = staffQueueRequests(rawStep);
          const dormant = !insolvencySourcesActive && step.key === INSOLVENCY_STEP_KEY;
          const status = statuses.find((item) => item.step_key === step.key);
          return (
            <li key={step.key}>
              <p className="text-sm font-semibold">{step.client_label}{status ? <> <RunnabilityStatusChip status={status.status} team={status.team} /></> : null}</p>
              {dormant ? <p className="text-xs text-warn">Not yet active. Not connected.</p> : null}
              {dormant ? null : queues.map((badge, index) => {
                const award = badge.queueRequest ? plainEnrolRefusal(badge.queueRequest) : null;
                const queue = badge.queueRequest ? plainQueueRequest(badge.queueRequest) : null;
                const queueText = award || queue || (badge.queueRequest && !/custom:|\|/.test(badge.queueRequest) ? `queue ${badge.queueRequest}` : badge.queueId && !/custom:|\|/.test(badge.queueId) ? `queue ${badge.queueId}` : "");
                const key = plainSecretLine(staffKeyLine(badge) || "");
                return (
                <p key={`${badge.queueId || badge.queueRequest || "queue"}-${index}`} className="text-xs text-warn">
                  Needs a build
                  {badge.connectionStatus ? ` · ${badge.connectionStatus.replaceAll("_", " ")}` : ""}
                  {queueText ? ` · ${queueText}` : ""}
                  {badge.queueStatus ? ` · ${badge.queueStatus.replaceAll("_", " ")}` : ""}
                  {key ? ` · ${key}` : ""}
                </p>
                );
              })}
              {!dormant && sources.length > 0 ? <p className="text-xs text-muted">{sources.join(" · ")}</p> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
