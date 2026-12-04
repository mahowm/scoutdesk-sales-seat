"use client";

import { useState } from "react";
import Link from "next/link";
import { AdminApiError, adminDecideHeldLead } from "@/lib/admin/api";
import {
  heldConfirm,
  heldDecisionDone,
  heldDecisionKind,
  heldDecisionRole,
  heldDecisionsEnabled,
  heldNoteError,
  heldRpcMissing,
  type HeldDecisionKind,
} from "@/lib/admin/held-decisions";
import { useAdmin } from "@/components/admin/context";
import { ConfirmDialog } from "@/components/admin/confirm";
import { Button, Field, Notice } from "@/components/ui";

/** Mark as fit / Redo message, then the Send back and Reject actions a held lead already has. */
export function HeldDrawerActions({
  leadId,
  company,
  decision,
  signoff,
  busy,
  rpcMissing,
  onRpcMissing,
  onSendBack,
  onReject,
  onDecided,
  onToast,
}: {
  leadId: string;
  company: string;
  decision: string | null;
  signoff: boolean;
  busy: boolean;
  rpcMissing: boolean;
  onRpcMissing: () => void;
  onSendBack: () => void;
  onReject: () => void;
  onDecided: () => void;
  onToast: (tone: "good" | "danger", text: string) => void;
}) {
  const { supabase, whoami } = useAdmin();
  const kind = heldDecisionKind(decision);
  const offered = heldDecisionsEnabled() && heldDecisionRole(whoami.role) && !rpcMissing;
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [pending, setPending] = useState<HeldDecisionKind | null>(null);
  const [working, setWorking] = useState(false);

  function ask(next: HeldDecisionKind) {
    const problem = heldNoteError(note);
    setNoteError(problem);
    if (problem) return;
    setPending(next);
  }

  async function confirm() {
    if (!pending) return;
    const choice = pending;
    setWorking(true);
    try {
      await adminDecideHeldLead(supabase, { leadId, decision: choice, note });
      setPending(null);
      setNote("");
      onToast("good", heldDecisionDone(choice));
      onDecided();
    } catch (err) {
      const code = err instanceof AdminApiError ? err.code : null;
      const message = err instanceof Error ? err.message : "That was not saved.";
      if (heldRpcMissing(code, message)) onRpcMissing();
      setPending(null);
      onToast("danger", message);
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-3">
      {offered && kind ? (
        <Field label="Note" error={noteError}>
          <textarea
            className="textarea"
            maxLength={2000}
            placeholder="Why? (the agents see this)"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
      ) : null}
      {offered && !kind ? (
        <p className="text-sm text-muted">
          No research decision on this lead. Reject it, or resolve it in{" "}
          <Link href="/admin/company-checks" className="underline">company checks</Link>.
        </p>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {offered && kind === "fit" ? (
          <Button className="w-full sm:w-auto" disabled={busy || working} onClick={() => ask("fit")}>Mark as fit</Button>
        ) : null}
        {offered && kind === "redraft" ? (
          <Button className="w-full sm:w-auto" disabled={busy || working} onClick={() => ask("redraft")}>Redo message</Button>
        ) : null}
        {signoff ? (
          <Button className="w-full sm:w-auto" variant="secondary" disabled={busy || working} onClick={onSendBack}>Send back</Button>
        ) : null}
        {signoff ? (
          <Button className="w-full sm:w-auto" variant="danger" disabled={busy || working} onClick={onReject}>Reject</Button>
        ) : null}
      </div>
      {pending ? (
        <ConfirmDialog
          message={heldConfirm(pending, company)}
          busy={working}
          onCancel={() => setPending(null)}
          onConfirm={() => void confirm()}
        />
      ) : null}
    </div>
  );
}
