"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useDesk } from "@/components/desk-provider";
import { IntakeLine } from "@/components/sequences/intake-line";
import { PipelineStepStatus } from "@/components/sequences/step-status";
import { PipelineThread } from "@/components/sequences/pipeline-thread";
import { SequenceCounts } from "@/components/sequences/sequence-counts";
import { StepEditor } from "@/components/sequences/step-editor";
import { Button, Field, Notice } from "@/components/ui";
import { formatWhen } from "@/lib/format";
import { clientDefinition, removalReasonIssue } from "@/lib/sequences/edit-guard";
import { presentStepSaveFailure, STEP_SAVE_FAILED } from "@/lib/sequences/save-error";
import {
  archiveSequence,
  commentSequence,
  createSequenceDraft,
  diffSequenceVersion,
  getSequence,
  listSequences,
  pauseSequence,
  resumeSequence,
  saveSequenceDraft,
  setSequenceLink,
  startSequenceEdit,
  submitSequence,
  withdrawSequence,
} from "@/lib/sequences/api";
import {
  APPROVAL_GOES_LIVE,
  LIVE_KEEPS_RUNNING,
  archiveAllowed,
  clientMayWrite,
  diffLines,
  displayTitle,
  linkKindLabel,
  needsLiveEditFirst,
  parseCard,
  parseCards,
  parseComments,
  parseEvents,
  parseVersion,
  LINK_WITHDRAW_FIRST,
  linkResultNotice,
  pendingLabel,
  pendingLinkLine,
  refVersion,
  stepsEditable,
  settingLabel,
  settingValueLabel,
  clientSequenceSettings,
  suggestedLink,
  type DiffLine,
  type SequenceCard,
  type SequenceStep,
} from "@/lib/sequences/model";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function SequenceDetail({ sequenceRef }: { sequenceRef: string }) {
  const router = useRouter();
  const { supabase, actAsSession, profile, readOnly } = useDesk();
  const role = profile?.memberships?.[0]?.role ?? "";
  const [card, setCard] = useState<SequenceCard | null>(null);
  const [steps, setSteps] = useState<SequenceStep[]>([]);
  const [savedSteps, setSavedSteps] = useState<SequenceStep[]>([]);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [savedSettings, setSavedSettings] = useState<Record<string, unknown>>({});
  const [stepReasons, setStepReasons] = useState<Record<string, string>>({});
  const [settingReasons, setSettingReasons] = useState<Record<string, string>>({});
  const [removeKey, setRemoveKey] = useState<string | null>(null);
  const [removeReason, setRemoveReason] = useState("");
  const [versionId, setVersionId] = useState("");
  const [expectedVersion, setExpectedVersion] = useState(0);
  const [versionStatus, setVersionStatus] = useState<string | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [others, setOthers] = useState<SequenceCard[]>([]);
  const [events, setEvents] = useState<ReturnType<typeof parseEvents>>([]);
  const [comments, setComments] = useState<ReturnType<typeof parseComments>>([]);
  const [diff, setDiff] = useState<DiffLine[] | null>(null);
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [audience, setAudience] = useState("");
  const [linkTo, setLinkTo] = useState("");
  const [linkKind, setLinkKind] = useState("leads_sold_to");
  const [linkBack, setLinkBack] = useState(false);
  const [submitNote, setSubmitNote] = useState("");
  const [pauseReason, setPauseReason] = useState("");
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [stepSaveError, setStepSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void getSequence(supabase, actAsSession, sequenceRef)
      .then((result) => {
        const row = asRecord(result);
        const nextCard = parseCard(row.sequence);
        const latest = parseVersion(row.latest_version) ?? parseVersion(row.live_version);
        setCard(nextCard);
        setCanEdit(row.can_edit === true);
        setEvents(parseEvents(row.events));
        setComments(parseComments(row.comments));
        if (nextCard) {
          setName(nextCard.name);
          setLabel(nextCard.client_label);
          setAudience(nextCard.audience_summary);
          setLinkTo(nextCard.linked_sequence?.ref || "");
          setLinkKind(nextCard.linked_sequence?.kind || "leads_sold_to");
        }
        if (latest) {
          setSteps(latest.steps);
          setSavedSteps(latest.steps);
          const nextSettings = clientSequenceSettings(latest.settings);
          setSettings(nextSettings);
          setSavedSettings(nextSettings);
          setStepReasons({});
          setSettingReasons({});
          setRemoveKey(null);
          setVersionId(latest.version_id);
          setExpectedVersion(latest.version);
          setVersionStatus(latest.status || null);
        }
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "This lead pipeline could not be opened."));
  }, [actAsSession, sequenceRef, supabase]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    void listSequences(supabase, actAsSession, { includeArchived: false })
      .then((result) => setOthers(parseCards(result).filter((item) => item.ref !== sequenceRef)))
      .catch(() => setOthers([]));
  }, [actAsSession, sequenceRef, supabase]);

  const writable = clientMayWrite({ role, canEdit, readOnly }) && Boolean(card);
  const editable = writable && card ? stepsEditable(versionStatus, card.status) : false;
  const suggestion = suggestedLink(settings);
  const clientId = profile?.memberships?.[0]?.client_id ?? "";
  const showLiveBanner = Boolean(
    card && (card.status === "live" || card.status === "paused") && (card.pending_update_status || versionStatus === "draft" || versionStatus === "changes_requested"),
  );

  async function saveIdentity(next: { name?: string; label?: string; audience?: string }) {
    if (!card || !writable) return;
    setBusy(true);
    setError(null);
    try {
      await saveSequenceDraft(supabase, actAsSession, {
        sequenceId: card.sequence_id,
        expectedVersion,
        definition: null,
        name: next.name ?? null,
        clientLabel: next.label ?? null,
        audience: next.audience ?? null,
      });
      setNotice("Saved.");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The name was not saved.");
    } finally {
      setBusy(false);
    }
  }

  async function saveSteps() {
    if (!card || !writable) return;
    setBusy(true);
    setError(null);
    setStepSaveError(null);
    try {
      let version = expectedVersion;
      if (needsLiveEditFirst(versionStatus, card.status)) {
        const started = asRecord(await startSequenceEdit(supabase, actAsSession, card.sequence_id));
        if (typeof started.version === "number") version = started.version;
        setNotice(LIVE_KEEPS_RUNNING);
      }
      const built = clientDefinition({
        steps,
        settings,
        savedSteps,
        savedSettings,
        stepReasons,
        settingReasons,
      });
      if ("error" in built) {
        setStepSaveError(built.error);
        setBusy(false);
        return;
      }
      const saved = await saveSequenceDraft(supabase, actAsSession, {
        sequenceId: card.sequence_id,
        expectedVersion: version,
        definition: built.definition,
      });
      const failure = presentStepSaveFailure({ data: saved, steps });
      if (failure) {
        setStepSaveError(failure.text);
        if (failure.reload) load();
        return;
      }
      setNotice("Steps saved. Submit them when you want this version reviewed.");
      load();
    } catch (err) {
      const failure = presentStepSaveFailure({ thrown: err, steps });
      setStepSaveError(failure?.text || STEP_SAVE_FAILED);
      if (failure?.reload) load();
    } finally {
      setBusy(false);
    }
  }

  async function saveLink(input: { linked: string | null; kind: string; linkBack: boolean }) {
    if (!card) return;
    setBusy(true);
    setError(null);
    try {
      const result = await setSequenceLink(supabase, actAsSession, { sequenceId: card.sequence_id, ...input });
      setNotice(linkResultNotice(result));
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The link was not saved.");
    } finally {
      setBusy(false);
    }
  }

  async function startSuggested() {
    if (!card || !suggestion || !clientId) return;
    setBusy(true);
    setError(null);
    try {
      const result = await createSequenceDraft(supabase, actAsSession, {
        clientId,
        name: suggestion.client_label,
        clientLabel: suggestion.client_label,
        linked: card.ref,
        linkKind: suggestion.link_kind,
        linkBack: true,
      });
      const row = result && typeof result === "object" ? (result as Record<string, unknown>) : {};
      const ref = typeof row.ref === "string" ? row.ref : "";
      if (ref) router.push(`/lead-pipelines/${ref}`);
      else setNotice("Draft started.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The draft was not started.");
    } finally {
      setBusy(false);
    }
  }

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setNotice(done);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That was not saved.");
    } finally {
      setBusy(false);
    }
  }

  if (!card && error) {
    return (
      <div className="grid gap-3">
        <Link href="/lead-pipelines" className="text-sm text-muted">All lead pipelines</Link>
        <Notice tone="danger">{error}</Notice>
      </div>
    );
  }
  if (!card) return <p className="text-sm text-muted">Loading this lead pipeline…</p>;

  const dirty = JSON.stringify(steps) !== JSON.stringify(savedSteps);

  return (
    <div className="grid gap-4">
      <Link href="/lead-pipelines" className="text-sm text-muted">All lead pipelines</Link>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl">{displayTitle(card)}</h1>
          <p className="mt-1 text-sm text-muted">{refVersion(card)} · {card.status_label}</p>
          <SequenceCounts card={card} />
          <IntakeLine intake={card.intake} />
        </div>
        {writable ? (
          <div className="flex flex-wrap gap-2">
            {card.status === "live" ? (
              <>
                <input className="input w-48" placeholder="Reason" value={pauseReason} onChange={(event) => setPauseReason(event.target.value)} aria-label="Pause reason" />
                <Button type="button" variant="secondary" disabled={busy} onClick={() => void run(() => pauseSequence(supabase, actAsSession, card.sequence_id, pauseReason), "Paused.")}>Pause</Button>
              </>
            ) : null}
            {card.status === "paused" ? (
              <Button type="button" disabled={busy} onClick={() => void run(() => resumeSequence(supabase, actAsSession, card.sequence_id, pauseReason), "Resumed.")}>Resume</Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              disabled={busy || !archiveAllowed(card.status)}
              onClick={() => void run(() => archiveSequence(supabase, actAsSession, card.sequence_id, pauseReason), "Archived.")}
            >
              Archive
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted">Read only.</p>
        )}
      </header>
      {card.sequence_id ? <PipelineStepStatus sequenceId={card.sequence_id} /> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {notice ? <Notice tone="good">{notice}</Notice> : null}
      {showLiveBanner ? <Notice tone="warn">{LIVE_KEEPS_RUNNING}</Notice> : null}
      {card.status === "live" && !archiveAllowed(card.status) ? null : null}
      {!archiveAllowed(card.status) && writable ? <p className="text-sm text-muted">Pause it before archiving.</p> : null}

      <section className="card grid gap-3 p-4">
        <p className="text-sm text-muted">Name, label and who it is for save straight away, including while a version is waiting for approval.</p>
        <Field label="Name">
          <input className="input" value={name} disabled={!writable || busy} onChange={(event) => setName(event.target.value)} onBlur={() => { if (name.trim() && name !== card.name) void saveIdentity({ name }); }} />
        </Field>
        <Field label="Label">
          <input className="input" value={label} disabled={!writable || busy} onChange={(event) => setLabel(event.target.value)} onBlur={() => { if (label !== card.client_label) void saveIdentity({ label }); }} />
        </Field>
        <Field label="Who it is for">
          <textarea className="textarea" value={audience} disabled={!writable || busy} onChange={(event) => setAudience(event.target.value)} onBlur={() => { if (audience !== card.audience_summary) void saveIdentity({ audience }); }} />
        </Field>
        <details className="grid gap-2">
          <summary className="cursor-pointer text-sm font-semibold">Advanced</summary>
        <Field label="Linked lead pipeline" hint="Most clients leave this blank.">
          <div className="flex flex-wrap gap-2">
            <select
              className="select"
              value={linkTo}
              disabled={!writable || busy}
              onChange={(event) => {
                const next = event.target.value;
                setLinkTo(next);
                void saveLink({ linked: next || null, kind: linkKind, linkBack });
              }}
            >
              <option value="">None</option>
              {others.map((item) => (
                <option key={item.ref} value={item.ref}>{item.client_label || item.name || item.ref}</option>
              ))}
            </select>
            <select
              className="select"
              value={linkKind}
              disabled={!writable || busy || !linkTo}
              onChange={(event) => {
                const next = event.target.value;
                setLinkKind(next);
                void saveLink({ linked: linkTo, kind: next, linkBack });
              }}
            >
              <option value="leads_sold_to">{linkKindLabel("leads_sold_to")}</option>
              <option value="feeds">{linkKindLabel("feeds")}</option>
              <option value="related">{linkKindLabel("related")}</option>
            </select>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={linkBack}
                disabled={!writable || busy || !linkTo}
                onChange={(event) => {
                  const next = event.target.checked;
                  setLinkBack(next);
                  if (linkTo) void saveLink({ linked: linkTo, kind: linkKind, linkBack: next });
                }}
              />
              Link back
            </label>
          </div>
          {versionStatus === "awaiting_approval" ? <p className="text-sm text-muted">{LINK_WITHDRAW_FIRST}</p> : null}
          {pendingLinkLine(card.pending_link) ? <p className="text-sm">{pendingLinkLine(card.pending_link)}</p> : null}
        </Field>
        </details>
        {suggestion ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-moss px-3 py-2 text-sm text-pine">
            <span>Suggested partner lead pipeline: {suggestion.client_label}</span>
            {writable ? (
              <Button type="button" variant="secondary" disabled={busy || !clientId} onClick={() => void startSuggested()}>Start this draft</Button>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="grid gap-3">
        <h2 className="font-serif text-2xl">Steps</h2>
        <StepEditor
          steps={steps}
          disabled={!editable || busy}
          onChange={setSteps}
          startMode={card?.start_mode}
          onRemove={(key) => {
            if (!savedSteps.some((step) => step.key === key)) {
              setSteps(steps.filter((step) => step.key !== key));
              return;
            }
            setRemoveKey(key);
            setRemoveReason(stepReasons[key] ?? "");
            setError(null);
          }}
        />
        {removeKey ? (
          <form
            className="card grid gap-2 p-4"
            onSubmit={(event) => {
              event.preventDefault();
              const issue = removalReasonIssue(removeReason);
              if (issue) {
                setError(issue);
                return;
              }
              setStepReasons({ ...stepReasons, [removeKey]: removeReason.trim() });
              setSteps(steps.filter((step) => step.key !== removeKey));
              setRemoveKey(null);
              setRemoveReason("");
              setError(null);
            }}
          >
            <Field label="Why is this step leaving the lead pipeline?" hint="5 to 500 characters.">
              <input className="input" value={removeReason} onChange={(event) => setRemoveReason(event.target.value)} aria-label="Reason for removing the step" />
            </Field>
            <Button type="submit">Remove step</Button>
          </form>
        ) : null}
        {Object.entries(settings).some(([key, value]) => key !== "suggested_link" && typeof value === "string") ? (
          <div className="card grid gap-2 p-4">
            <h3 className="font-semibold">Settings</h3>
            {Object.entries(settings).filter((entry): entry is [string, string] => entry[0] !== "suggested_link" && typeof entry[1] === "string").map(([key, value]) => (
              <Field key={key} label={settingLabel(key)}>
                {key === "start_mode" || key === "watchlist_action" ? (
                  <p className="text-sm">{settingValueLabel(key, value)}</p>
                ) : (
                  <input
                    className="input"
                    value={value}
                    disabled={!editable || busy}
                    onChange={(event) => setSettings({ ...settings, [key]: event.target.value })}
                  />
                )}
              </Field>
            ))}
            {Object.entries(savedSettings).flatMap(([key, value]) => {
              if (key === "suggested_link" || typeof value !== "string" || !value.trim()) return [];
              const current = settings[key];
              if (typeof current === "string" && current.trim()) return [];
              return [key];
            }).map((key) => (
              <Field key={`${key}-reason`} label={`Why clear ${settingLabel(key)}?`} hint="5 to 500 characters.">
                <input
                  className="input"
                  value={settingReasons[key] ?? ""}
                  disabled={!editable || busy}
                  aria-label={`Reason for clearing ${settingLabel(key)}`}
                  onChange={(event) => setSettingReasons({ ...settingReasons, [key]: event.target.value })}
                />
              </Field>
            ))}
          </div>
        ) : null}
        {editable ? (
          <div className="grid gap-2">
            {stepSaveError ? <Notice tone="danger">{stepSaveError}</Notice> : null}
            <Button type="button" disabled={busy || !dirty} onClick={() => void saveSteps()}>{busy ? "Saving…" : "Save steps"}</Button>
          </div>
        ) : null}
      </section>

      {writable && (versionStatus === "draft" || versionStatus === "changes_requested" || versionStatus === "awaiting_approval") ? (
        <section className="card grid gap-3 p-4">
          <h2 className="font-serif text-2xl">Approval</h2>
          <p className="text-sm">{APPROVAL_GOES_LIVE}</p>
          {versionStatus === "awaiting_approval" ? (
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void run(() => withdrawSequence(supabase, actAsSession, versionId, submitNote), "Withdrawn.")}>Withdraw</Button>
          ) : (
            <>
              <Field label="Note for the reviewer" hint="Optional.">
                <textarea className="textarea" value={submitNote} onChange={(event) => setSubmitNote(event.target.value)} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={busy || steps.length === 0} onClick={() => void run(() => submitSequence(supabase, actAsSession, versionId, submitNote), "Submitted for approval.")}>Submit for approval</Button>
                <Button type="button" variant="secondary" disabled={busy} onClick={() => void run(() => withdrawSequence(supabase, actAsSession, versionId, submitNote), "Withdrawn.")}>Withdraw</Button>
              </div>
            </>
          )}
        </section>
      ) : null}

      <PipelineThread
        supabase={supabase}
        sequenceId={card.sequence_id}
        actAsSession={actAsSession}
        userId={profile?.user_id || ""}
        clientId={card.client_id}
        phone={profile?.profile?.phone}
      />

      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif text-2xl">Changes</h2>
          <Button
            type="button"
            variant="secondary"
            disabled={!versionId || busy}
            onClick={() => void diffSequenceVersion(supabase, actAsSession, versionId).then((result) => setDiff(diffLines(result))).catch((err: unknown) => setError(err instanceof Error ? err.message : "The comparison could not be loaded."))}
          >
            Compare with the live version
          </Button>
        </div>
        {diff ? (
          diff.length === 0 ? <p className="text-sm text-muted">No changes against the live version.</p> : (
            <ul className="card grid gap-2 p-4 text-sm">
              {diff.map((line) => <li key={`${line.kind}-${line.text}`}>{line.kind === "link" ? line.text : `${line.kind}: ${line.text}`}</li>)}
            </ul>
          )
        ) : null}
      </section>

      <section className="grid gap-3">
        <h2 className="font-serif text-2xl">History</h2>
        {pendingLabel(card.pending_update_status) ? <p className="text-sm">{pendingLabel(card.pending_update_status)}</p> : null}
        {events.length === 0 && comments.length === 0 ? <p className="text-sm text-muted">No comments yet.</p> : null}
        <ul className="grid gap-2">
          {events.map((event) => (
            <li key={event.id} className="text-sm">
              <span className="font-semibold">{event.action}</span>
              {event.actor ? ` · ${event.actor}` : ""}
              {event.at ? ` · ${formatWhen(event.at)}` : ""}
              {event.note ? <span className="block text-muted">{event.note}</span> : null}
            </li>
          ))}
          {comments.map((item) => (
            <li key={item.id} className="card p-3 text-sm">
              <p>{item.body}</p>
              <p className="mt-1 text-xs text-muted">{[item.author, item.at ? formatWhen(item.at) : ""].filter(Boolean).join(" · ")}</p>
            </li>
          ))}
        </ul>
        {writable ? (
          <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); if (!comment.trim()) return; void run(() => commentSequence(supabase, actAsSession, { sequenceId: card.sequence_id, body: comment.trim(), versionId }), "Comment added.").then(() => setComment("")); }}>
            <Field label="Comment">
              <textarea className="textarea" value={comment} onChange={(event) => setComment(event.target.value)} />
            </Field>
            <Button type="submit" variant="secondary" disabled={busy || comment.trim().length < 1}>Add comment</Button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
