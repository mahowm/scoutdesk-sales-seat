"use client";

import { useEffect, useState } from "react";
import { Button, Field } from "@/components/ui";
import {
  intakeClientLine,
  intakeEditIssue,
  intakeStaffNote,
  wholeIntake,
  STAFF_INTAKE_MAX,
  type PipelineIntake,
} from "@/lib/sequences/intake";

export function IntakeLine({ intake, staff = false }: { intake?: PipelineIntake | null; staff?: boolean }) {
  if (!intake) return null;
  const note = staff ? intakeStaffNote(intake) : null;
  return (
    <div className="mt-1 text-sm">
      <p>{intakeClientLine(intake)}</p>
      {note ? <p className="text-xs text-muted">{note}</p> : null}
    </div>
  );
}

export function IntakeEditor({
  intake,
  disabled,
  onSave,
}: {
  intake: PipelineIntake;
  disabled?: boolean;
  onSave: (limit: number, reason: string) => Promise<void>;
}) {
  const [limit, setLimit] = useState(String(intake.dailyLimit));
  useEffect(() => {
    setLimit(String(intake.dailyLimit));
  }, [intake.dailyLimit]);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const issue = intakeEditIssue(limit, reason);
    if (issue) {
      setError(issue);
      return;
    }
    const next = wholeIntake(limit.trim(), STAFF_INTAKE_MAX);
    if (next === null) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(next, reason.trim());
      setReason("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The daily limit was not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mt-2 grid gap-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="New leads a day">
          <input
            className="input w-28"
            inputMode="numeric"
            value={limit}
            disabled={disabled || busy}
            aria-label="New leads a day"
            onChange={(event) => setLimit(event.target.value)}
          />
        </Field>
        <Field label="Reason">
          <input
            className="input w-64"
            value={reason}
            disabled={disabled || busy}
            aria-label="Reason for the daily limit"
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        <Button type="submit" variant="secondary" disabled={disabled || busy}>Save limit</Button>
      </div>
      {error ? <p className="text-sm text-warn">{error}</p> : null}
    </form>
  );
}
