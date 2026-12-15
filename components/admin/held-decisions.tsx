"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { readActAsCookie } from "@/lib/act-as";
import { AdminApiError, adminDecideHeldLead, adminGetLead } from "@/lib/admin/api";
import { readHeldResearch } from "@/lib/admin/held-research";
import {
  heldConfirm,
  heldDecisionDone,
  heldDecisionError,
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

/**
 * The queue row has no research decision, so each held card reads the lead once.
 * The open lead reuses that decision instead of asking again.
 */
const heldDecisionCache = new Map<string, string | null>();

export function cachedHeldDecision(leadId: string): string | null | undefined {
  return heldDecisionCache.has(leadId) ? heldDecisionCache.get(leadId) ?? null : undefined;
}

/** Mark as fit / Redo message, then the Send back and Reject actions a held lead already has.
 * The note is collected in the confirmation step, so the button can sit on the card. */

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
  onSendBack?: () => void;
  onReject?: () => void;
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
    setNoteError(null);
    setPending(next);
  }

  async function confirm() {
    if (!pending) return;
    const problem = heldNoteError(note);
    setNoteError(problem);
    if (problem) return;
    const choice = pending;
    setWorking(true);
    try {
      await adminDecideHeldLead(supabase, { leadId, decision: choice, note, actAs: readActAsCookie() });
      heldDecisionCache.delete(leadId);
      setPending(null);
      setNote("");
      onToast("good", heldDecisionDone(choice));
      onDecided();
    } catch (err) {
      const code = err instanceof AdminApiError ? err.code : null;
      const message = err instanceof Error ? err.message : "That was not saved.";
      if (heldRpcMissing(code, message)) onRpcMissing();
      setPending(null);
      onToast("danger", heldDecisionError(code, message));
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-2">
      {offered && !kind ? (
        <p className="text-sm text-muted">
          No research decision on this lead. Reject it, or resolve it in{" "}
          <Link href="/admin/company-checks" className="underline">company checks</Link>.
        </p>
      ) : null}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {offered && kind === "fit" ? (
          <Button className="min-h-11 sm:col-span-2" disabled={busy || working} onClick={() => ask("fit")}>Mark as fit</Button>
        ) : null}
        {offered && kind === "redraft" ? (
          <Button className="min-h-11 sm:col-span-2" disabled={busy || working} onClick={() => ask("redraft")}>Redo message</Button>
        ) : null}
        {signoff ? (
          <Button className="min-h-11" variant="secondary" disabled={busy || working} onClick={onSendBack}>Send back</Button>
        ) : null}
        {signoff ? (
          <Button className="min-h-11" variant="danger" disabled={busy || working} onClick={onReject}>Reject</Button>
        ) : null}
      </div>
      {pending ? (
        <ConfirmDialog
          message={heldConfirm(pending, company)}
          busy={working}
          onCancel={() => {
            if (working) return;
            setPending(null);
            setNoteError(null);
          }}
          onConfirm={() => void confirm()}
        >
          <div className="mt-3">
            <Field label="Note" hint="The agents see this. At least 5 characters." error={noteError}>
              <textarea
                className="textarea min-h-24"
                maxLength={2000}
                placeholder="Why? (the agents see this)"
                value={note}
                onChange={(event) => {
                  setNote(event.target.value);
                  if (noteError) setNoteError(null);
                }}
              />
            </Field>
          </div>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** Mark as fit or Redo message on the held card, before the lead is opened. */
export function HeldCardActions({
  leadId,
  company,
  decision: given,
  busy,
  rpcMissing,
  onRpcMissing,
  onDecided,
  onToast,
}: {
  leadId: string;
  company: string;
  /** Pass this when the decision is already known. Otherwise the card reads the lead. */
  decision?: string | null;
  busy: boolean;
  rpcMissing: boolean;
  onRpcMissing: () => void;
  onDecided: () => void;
  onToast: (tone: "good" | "danger", text: string) => void;
}) {
  const { supabase, whoami } = useAdmin();
  const offered = heldDecisionsEnabled() && heldDecisionRole(whoami.role) && !rpcMissing;
  const [decision, setDecision] = useState<string | null | undefined>(
    given !== undefined ? given : cachedHeldDecision(leadId),
  );
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!offered) return;
    if (given !== undefined) {
      setDecision(given);
      return;
    }
    const cached = cachedHeldDecision(leadId);
    if (cached !== undefined) {
      setDecision(cached);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setLoadError(null);
    void adminGetLead(supabase, leadId, controller.signal)
      .then((data) => {
        const next = readHeldResearch(data).decision;
        heldDecisionCache.set(leadId, next);
        if (!cancelled) setDecision(next);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "";
        if (/abort/i.test(message)) return;
        setLoadError("Could not load the held action. Open the lead and try again.");
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [offered, given, leadId, supabase]);

  if (!offered) return null;
  if (loadError) return <p className="text-sm text-danger">{loadError}</p>;
  if (decision === undefined) return <p className="text-sm text-muted">Loading the held action…</p>;
  return (
    <HeldDrawerActions
      leadId={leadId}
      company={company}
      decision={decision}
      signoff={false}
      busy={busy}
      rpcMissing={rpcMissing}
      onRpcMissing={onRpcMissing}
      onDecided={onDecided}
      onToast={onToast}
    />
  );
}

/** The same Mark as fit / Redo message actions, on the lead page. Success returns to the review queue. */
export function HeldLeadPageActions({
  leadId,
  company,
  decision,
}: {
  leadId: string;
  company: string;
  decision: string | null;
}) {
  const router = useRouter();
  const [rpcMissing, setRpcMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="grid min-w-0 gap-3">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <HeldDrawerActions
        leadId={leadId}
        company={company}
        decision={decision}
        signoff={false}
        busy={false}
        rpcMissing={rpcMissing}
        onRpcMissing={() => setRpcMissing(true)}
        onDecided={() => router.push("/admin/review")}
        onToast={(tone, text) => {
          if (tone === "danger") setError(text);
        }}
      />
    </div>
  );
}
