"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { readActAsCookie } from "@/lib/act-as";
import { AdminApiError, adminDecideHeldLead } from "@/lib/admin/api";
import { cachedHeldLeadPayload, forgetHeldLeadPayload, heldLeadGeneration, loadHeldLead } from "@/lib/admin/held-lead-load";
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
 * The queue row has no research decision, so a held card reads the lead once it is near the screen.
 * The open lead reuses that read instead of asking again.
 */
export function cachedHeldDecision(leadId: string): string | null | undefined {
  const payload = cachedHeldLeadPayload(leadId);
  if (!payload) return undefined;
  return readHeldResearch(payload).decision;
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
      forgetHeldLeadPayload(leadId);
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
  refreshKey = 1,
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
  /** Changes when the review queue refreshes, so the card drops details from the previous load. */
  refreshKey?: number;
  busy: boolean;
  rpcMissing: boolean;
  onRpcMissing: () => void;
  onDecided: () => void;
  onToast: (tone: "good" | "danger", text: string) => void;
}) {
  const { supabase, whoami } = useAdmin();
  const offered = heldDecisionsEnabled() && heldDecisionRole(whoami.role) && !rpcMissing;
  const slot = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [decision, setDecision] = useState<string | null | undefined>(
    given !== undefined ? given : cachedHeldDecision(leadId),
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const node = slot.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNear(true);
    }, { rootMargin: "240px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [leadId]);

  useEffect(() => {
    setDecision(given !== undefined ? given : undefined);
    setLoadError(null);
    setRetry(0);
  }, [leadId, refreshKey, given]);

  useEffect(() => {
    if (!offered || !near || refreshKey === 0) return;
    if (given !== undefined) {
      setDecision(given);
      return;
    }
    const cached = cachedHeldDecision(leadId);
    if (cached !== undefined && retry === 0) {
      setDecision(cached);
      return;
    }
    let cancelled = false;
    const started = heldLeadGeneration();
    setLoadError(null);
    void loadHeldLead(supabase, leadId)
      .then((data) => {
        if (cancelled || started !== heldLeadGeneration()) return;
        setDecision(readHeldResearch(data).decision);
      })
      .catch(() => {
        if (cancelled || started !== heldLeadGeneration()) return;
        setLoadError("Could not load the held action.");
      });
    return () => {
      cancelled = true;
    };
  }, [offered, near, given, leadId, supabase, refreshKey, retry]);

  if (!offered) return null;
  return (
    <div ref={slot} className="min-h-11">
      {loadError ? (
        <div className="flex min-h-11 flex-wrap items-center gap-2">
          <p className="text-sm text-danger">{loadError}</p>
          <button type="button" className="btn btn-secondary min-h-11" onClick={() => setRetry((value) => value + 1)}>
            Try again
          </button>
        </div>
      ) : null}
      {!loadError && decision === undefined ? (
        <p className="flex min-h-11 items-center text-sm text-muted">Loading the held action…</p>
      ) : null}
      {!loadError && decision !== undefined ? (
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
      ) : null}
    </div>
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
