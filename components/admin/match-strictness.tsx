"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button, Field } from "@/components/ui";
import {
  LIVE_PIPELINE_DRAFT_LINE,
  MATCH_STRICTNESS_CHOICES,
  STAFF_STRICT_KEPT_LINE,
  adjustmentNote,
  isMatchStrictness,
  liveMatchReasonIssue,
  matchStrictnessEditorMode,
  matchStrictnessExplanation,
  matchStrictnessLabel,
  matchStrictnessReasonIssue,
  matchStrictnessView,
  showLiveDraftLine,
  type MatchStrictness,
  type StaffMatchStatus,
} from "@/lib/admin/match-strictness";

export function MatchStrictnessControl({
  settings,
  internal,
  versionStatus,
  canEdit,
  disabled,
  live,
  newDraft,
  onSave,
  onAdjust,
}: {
  settings: Record<string, unknown>;
  internal: Record<string, unknown>;
  versionStatus: string;
  canEdit: boolean;
  disabled?: boolean;
  /** Staff card for the live version. Drafts ignore it and keep their own value. */
  live?: StaffMatchStatus | null;
  /** Shown only when a live version cannot be adjusted, and only if the page already has the action. */
  newDraft?: ReactNode;
  onSave: (value: MatchStrictness, reason: string) => Promise<void>;
  onAdjust?: (value: MatchStrictness | null, reason: string) => Promise<void>;
}) {
  const draftView = matchStrictnessView({ settings, internal });
  const canAdjustLive = live?.canAdjustLive === true;
  const mode = matchStrictnessEditorMode({ versionStatus, canEdit, canAdjustLive });
  const liveStatus = versionStatus === "live" || versionStatus === "approved" ? live ?? null : null;
  const effective = liveStatus ? liveStatus.value : draftView.value;
  const sourceLabel = liveStatus ? liveStatus.sourceLabel : draftView.sourceLabel;
  const note = liveStatus ? adjustmentNote(liveStatus.adjustment) : null;
  const [value, setValue] = useState<MatchStrictness>(effective);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setValue(effective);
  }, [effective]);

  const writable = mode === "draft" || mode === "live";
  const locked = !writable || disabled || busy;
  const liveLine = showLiveDraftLine(versionStatus, canAdjustLive);

  async function commit(next: MatchStrictness | null) {
    if (!writable || (mode === "live" && !canAdjustLive)) return;
    const issue = mode === "live" ? liveMatchReasonIssue(reason) : matchStrictnessReasonIssue(reason);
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
      if (mode === "live") {
        if (!onAdjust) return;
        await onAdjust(next, reason.trim());
      } else if (next !== null) {
        await onSave(next, reason.trim());
      }
      setReason("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "That was not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card grid gap-3 p-4" aria-label="How closely a lead must match">
      <h2 className="font-semibold">How closely a lead must match</h2>
      <p className="text-sm">Effective: {matchStrictnessLabel(effective)}. Source: {sourceLabel}.</p>
      {note ? <p className="text-sm text-muted">{note}</p> : null}
      {!liveStatus && draftView.staffKept ? <p className="text-sm text-muted">{STAFF_STRICT_KEPT_LINE}</p> : null}
      <select
        className="select"
        value={value}
        disabled={locked}
        aria-label="How closely a lead must match"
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
      {liveLine ? <p className="text-sm">{LIVE_PIPELINE_DRAFT_LINE}</p> : null}
      {liveLine && newDraft ? newDraft : null}
      {writable ? (
        <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); void commit(value); }}>
          <Field label="Reason" hint={mode === "live" ? "At least 5 characters." : undefined}>
            <input
              className="input"
              value={reason}
              disabled={locked}
              aria-label="Reason for how closely a lead must match"
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" disabled={locked}>Save choice</Button>
            {mode === "live" && liveStatus?.adjustment?.inForce ? (
              <Button type="button" variant="ghost" disabled={locked} onClick={() => void commit(null)}>Clear adjustment</Button>
            ) : null}
          </div>
          {error ? <p className="text-sm text-warn">{error}</p> : null}
        </form>
      ) : null}
    </section>
  );
}
