"use client";

import { useState } from "react";
import { canLeadActions, canPublish, canSignoff, type AdminCan } from "@/lib/admin/access";
import { adminLeadAction, adminPublishLead, adminSignoffLead } from "@/lib/admin/api";
import type { ReworkStage } from "@/lib/admin/signoff";
import { useAdmin } from "@/components/admin/context";
import { useActionConfirm } from "@/components/admin/confirm";
import { ReworkStageChoice } from "@/components/admin/rework-stage";
import { Button, Field, Notice } from "@/components/ui";

export function LeadActions({
  leadId,
  clientName = null,
  onDone,
  includeSignoff = true,
  includePublish = true,
  held = false,
}: {
  leadId: string;
  clientName?: string | null;
  onDone?: () => void;
  includeSignoff?: boolean;
  includePublish?: boolean;
  /** A held lead keeps Send back and Reject, and hides Approve and Publish. */
  held?: boolean;
}) {
  const { supabase, whoami } = useAdmin();
  const can: AdminCan = whoami.can;
  const { ask, dialog } = useActionConfirm();
  const [note, setNote] = useState("");
  const [reworkStage, setReworkStage] = useState<ReworkStage>("draft_card");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await action();
      setMessage(success);
      setNote("");
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That was not saved.");
    } finally {
      setBusy(false);
    }
  }

  function signoff(decision: "approve" | "revise" | "reject") {
    if (decision !== "approve" && note.trim().length < 5) {
      setError("A note of at least 5 characters is required.");
      return;
    }
    void run(
      () => adminSignoffLead(supabase, {
        leadId,
        decision,
        note: note.trim() || undefined,
        reworkStage: decision === "revise" ? reworkStage : undefined,
      }),
      decision === "approve" ? "Approved. This does not publish the lead." : "Sign-off recorded.",
    );
  }

  function leadAction(action: "stop" | "reopen" | "undo_rejection" | "requeue_phones") {
    if (note.trim().length < 5) {
      setError("A note of at least 5 characters is required.");
      return;
    }
    const go = () => void run(() => adminLeadAction(supabase, { leadId, action, note: note.trim() }), "Lead action recorded.");
    if (action === "requeue_phones") {
      ask("requeue_phones", go);
      return;
    }
    go();
  }

  return (
    <div className="card grid gap-3 p-4">
      {dialog}
      {includeSignoff || includePublish ? <h2 className="font-serif text-2xl">Actions</h2> : <h2 className="font-serif text-2xl">Other actions</h2>}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {message ? <Notice tone="good">{message}</Notice> : null}
      <Field label="Note">
        <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      {includeSignoff && canSignoff(can) ? <ReworkStageChoice value={reworkStage} onChange={setReworkStage} /> : null}
      {includeSignoff ? (
        canSignoff(can) ? (
          <div className="flex flex-wrap gap-2">
            {held ? null : (
              <Button disabled={busy} onClick={() => signoff("approve")}>
                Approve
              </Button>
            )}
            <Button variant="secondary" disabled={busy} onClick={() => signoff("revise")}>
              Send back
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => signoff("reject")}>
              Reject
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted">Sign-off is not available for your role.</p>
        )
      ) : null}
      {includePublish && canPublish(can) && !held ? (
        <Button
          disabled={busy}
          onClick={() => ask("publish", () => void run(() => adminPublishLead(supabase, leadId), "Published."), clientName)}
        >
          Publish
        </Button>
      ) : null}
      {canLeadActions(can) ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => leadAction("stop")}>
            Stop
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => leadAction("reopen")}>
            Reopen
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => leadAction("undo_rejection")}>
            Undo rejection
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => leadAction("requeue_phones")}>
            Re-check phones
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted">Lead actions are not available for your role.</p>
      )}
    </div>
  );
}
