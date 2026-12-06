"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button, Field } from "@/components/ui";
import {
  LIVE_PIPELINE_DRAFT_LINE,
  STRICTNESS_NEEDS_VERSION,
  MATCH_STRICTNESS_CHOICES,
  STAFF_STRICT_KEPT_LINE,
  adjustmentNote,
  draftSourceLabel,
  isMatchStrictness,
  liveMatchReasonIssue,
  matchStrictnessExplanation,
  matchStrictnessLabel,
  matchStrictnessView,
  showDraftMatchEditor,
  showLiveDraftLine,
  showLiveMatchEditor,
  strictnessNeedsVersion,
  type MatchStrictness,
  type StaffMatchStatus,
} from "@/lib/admin/match-strictness";

export function MatchStrictnessControl({
  settings,
  internal,
  versionStatus,
  canEdit: _canEdit,
  disabled,
  live,
  draftSettings,
  draftInternal,
  newDraft,
  onSaveDraft,
  onAdjust,
}: {
  settings: Record<string, unknown>;
  internal: Record<string, unknown>;
  versionStatus: string;
  canEdit: boolean;
  disabled?: boolean;
  /** Staff card for the live adjustment. The draft value is read from the draft version, not from this card. */
  live?: StaffMatchStatus | null;
  /** Settings of a draft that is not the version on screen. */
  draftSettings?: Record<string, unknown> | null;
  draftInternal?: Record<string, unknown> | null;
  /** Shown only when a live version cannot be adjusted, and only if the page already has the action. */
  newDraft?: ReactNode;
  onSaveDraft?: (value: MatchStrictness | null, reason: string) => Promise<void>;
  onAdjust?: (value: MatchStrictness | null, reason: string) => Promise<void>;
}) {
  const onDraft = showDraftMatchEditor(versionStatus);
  const draftRecord = onDraft ? settings : (draftSettings ?? null);
  const draftView = matchStrictnessView({
    settings: draftRecord ?? settings,
    internal: onDraft ? internal : (draftInternal ?? {}),
  });
  const canAdjustLive = live?.canAdjustLive === true;
  const showDraft = draftRecord != null && (onDraft || draftSettings != null);
  const showLive = showLiveMatchEditor(versionStatus, canAdjustLive);
  const liveLine = showLiveDraftLine(versionStatus, canAdjustLive);
  const needsVersion = strictnessNeedsVersion(versionStatus, canAdjustLive) && !showDraft && !showLive;
  const readOnly = !showLive && !showDraft && !needsVersion;
  const readOnlyValue = live && !onDraft ? live.value : draftView.value;
  const readOnlySource = live && !onDraft ? live.sourceLabel : draftView.sourceLabel;

  return (
    <section className="grid gap-3" aria-label="How closely a lead must match">
      <h2 className="font-semibold">How closely a lead must match</h2>
      {showLive && live ? (
        <StrictnessEditor
          title="Live lead pipeline"
          value={live.value}
          sourceLabel={live.sourceLabel}
          note={adjustmentNote(live.adjustment)}
          reasonHint="At least 5 characters."
          saveLabel="Save on the live lead pipeline"
          clearLabel={live.adjustment?.inForce ? "Clear adjustment" : null}
          disabled={disabled}
          onCommit={onAdjust}
        />
      ) : null}
      {showDraft ? (
        <StrictnessEditor
          title="This draft"
          value={draftView.value}
          sourceLabel={draftSourceLabel(draftView.explicit)}
          note={draftView.staffKept ? STAFF_STRICT_KEPT_LINE : null}
          reasonHint="At least 5 characters."
          saveLabel="Save on this draft"
          clearLabel={draftView.explicit ? "Clear draft choice" : null}
          disabled={disabled}
          onCommit={onSaveDraft}
        />
      ) : null}
      {needsVersion ? <p className="text-sm">{STRICTNESS_NEEDS_VERSION}</p> : null}
      {readOnly ? (
        <div className="card grid gap-3 p-4">
          <p className="text-sm">Effective: {matchStrictnessLabel(readOnlyValue)}. Source: {readOnlySource}.</p>
          {live && !onDraft ? null : draftView.staffKept ? <p className="text-sm text-muted">{STAFF_STRICT_KEPT_LINE}</p> : null}
          <select className="select" value={readOnlyValue} disabled aria-label="How closely a lead must match">
            {MATCH_STRICTNESS_CHOICES.map((choice) => (
              <option key={choice.value} value={choice.value}>{choice.label}</option>
            ))}
          </select>
          <p className="text-sm text-muted">{matchStrictnessExplanation(readOnlyValue)}</p>
        </div>
      ) : null}
      {liveLine ? <p className="text-sm">{LIVE_PIPELINE_DRAFT_LINE}</p> : null}
      {liveLine && newDraft ? newDraft : null}
    </section>
  );
}

function StrictnessEditor({
  title,
  value: saved,
  sourceLabel,
  note,
  reasonHint,
  saveLabel,
  clearLabel,
  disabled,
  onCommit,
}: {
  title: string;
  value: MatchStrictness;
  sourceLabel: string;
  note: string | null;
  reasonHint: string;
  saveLabel: string;
  clearLabel: string | null;
  disabled?: boolean;
  onCommit?: (value: MatchStrictness | null, reason: string) => Promise<void>;
}) {
  const [value, setValue] = useState<MatchStrictness>(saved);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setValue(saved);
  }, [saved]);
  const locked = disabled || busy || !onCommit;

  async function commit(next: MatchStrictness | null) {
    if (!onCommit || locked) return;
    const issue = liveMatchReasonIssue(reason);
    if (issue) {
      setError(issue);
      return;
    }
    if (next !== null && !isMatchStrictness(next)) {
      setError("Choose how closely a lead must match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onCommit(next, reason.trim());
      setReason("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "That was not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card grid gap-3 p-4" aria-label={title} onSubmit={(event) => { event.preventDefault(); void commit(value); }}>
      <h3 className="font-semibold">{title}</h3>
      <p className="text-sm">Effective: {matchStrictnessLabel(saved)}. Source: {sourceLabel}.</p>
      {note ? <p className="text-sm text-muted">{note}</p> : null}
      <select
        className="select"
        value={value}
        disabled={locked}
        aria-label={title}
        onChange={(event) => {
          const next = event.target.value;
          if (isMatchStrictness(next)) setValue(next);
        }}
      >
        {MATCH_STRICTNESS_CHOICES.map((choice) => (
          <option key={choice.value} value={choice.value}>{choice.label}</option>
        ))}
      </select>
      <p className="text-sm text-muted">{matchStrictnessExplanation(value)}</p>
      <Field label="Reason" hint={reasonHint}>
        <input
          className="input"
          value={reason}
          disabled={locked}
          aria-label={`Reason for ${title}`}
          onChange={(event) => setReason(event.target.value)}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" disabled={locked}>{saveLabel}</Button>
        {clearLabel ? (
          <Button type="button" variant="ghost" disabled={locked} onClick={() => void commit(null)}>{clearLabel}</Button>
        ) : null}
      </div>
      {error ? <p className="text-sm text-warn">{error}</p> : null}
    </form>
  );
}
