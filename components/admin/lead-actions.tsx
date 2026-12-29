"use client";

import { useState } from "react";
import { canLeadActions, canPublish, canSignoff, type AdminCan } from "@/lib/admin/access";
import { adminLeadAction, adminPublishLead, adminSignoffLead } from "@/lib/admin/api";
import { leadPageRelease, releaseLabel, releaseLead, releaseSteps, type ReworkStage } from "@/lib/admin/signoff";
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
  alreadyApproved = false,
  published = false,
}: {
  leadId: string;
  clientName?: string | null;
  onDone?: () => void;
  includeSignoff?: boolean;
  includePublish?: boolean;
  /** A held lead keeps Send back and Reject, and hides Approve and Publish. */
  held?: boolean;
  /** Approved, and still waiting for an admin to publish. */
  alreadyApproved?: boolean;
  /** Already with the client. Approve and Publish stay hidden. */
  published?: boolean;
}) {
  const { supabase, whoami } = useAdmin();
  const can: AdminCan = whoami.can;
  const { ask, dialog } = useActionConfirm();
  const [note, setNote] = useState("");
  const [reworkStage, setReworkStage] = useState<ReworkStage>("draft_card");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [approvedHere, setApprovedHere] = useState(false);
  const release = leadPageRelease({
    canSignoff: canSignoff(can),
    canPublish: canPublish(can),
    held,
    approved: alreadyApproved || approvedHere,
    published,
  });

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

  function signoff(decision: "revise" | "reject") {
    if (note.trim().length < 5) {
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
      "Sign-off recorded.",
    );
  }

  function startRelease() {
    const steps = releaseSteps(release);
    if (!steps.length) return;
    const go = () => {
      void (async () => {
        setBusy(true);
        setError(null);
        setMessage(null);
        const outcome = await releaseLead({
          steps,
          approve: () => adminSignoffLead(supabase, { leadId, decision: "approve" }),
          publish: () => adminPublishLead(supabase, leadId),
        });
        if (outcome.approvedOnly) setApprovedHere(true);
        if (outcome.ok) {
          setMessage(outcome.message);
          setNote("");
        } else {
          setError(outcome.message);
        }
        if (outcome.ok || outcome.approvedOnly) onDone?.();
        setBusy(false);
      })();
    };
    if (steps.includes("publish")) {
      ask("publish", go, clientName);
      return;
    }
    go();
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
      {includePublish && release === "publish" ? (
        <Button className="min-h-11" disabled={busy} onClick={startRelease}>
          Publish
        </Button>
      ) : null}
      {includeSignoff ? (
        canSignoff(can) ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {release === "approve" || (release === "approve_and_publish" && includePublish) ? (
              <Button className="min-h-11 sm:col-span-2" disabled={busy} onClick={startRelease}>
                {releaseLabel(release)}
              </Button>
            ) : null}
            <Button className="min-h-11" variant="secondary" disabled={busy} onClick={() => signoff("revise")}>
              Send back
            </Button>
            <Button className="min-h-11" variant="danger" disabled={busy} onClick={() => signoff("reject")}>
              Reject
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted">Sign-off is not available for your role.</p>
        )
      ) : null}
      {includeSignoff && canSignoff(can) ? <ReworkStageChoice value={reworkStage} onChange={setReworkStage} /> : null}
      <Field label="Note" hint="At least 5 characters for anything other than approve.">
        <textarea className="textarea min-h-20" value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      {canLeadActions(can) ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Button className="min-h-11" variant="secondary" disabled={busy} onClick={() => leadAction("stop")}>
            Stop
          </Button>
          <Button className="min-h-11" variant="secondary" disabled={busy} onClick={() => leadAction("reopen")}>
            Reopen
          </Button>
          <Button className="min-h-11" variant="secondary" disabled={busy} onClick={() => leadAction("undo_rejection")}>
            Undo rejection
          </Button>
          <Button className="min-h-11" variant="secondary" disabled={busy} onClick={() => leadAction("requeue_phones")}>
            Re-check phones
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted">Lead actions are not available for your role.</p>
      )}
    </div>
  );
}
