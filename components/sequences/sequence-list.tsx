"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useDesk } from "@/components/desk-provider";
import { ScoutSequencePanel } from "@/components/sequences/scout-panel";
import { Button, EmptyState, Notice } from "@/components/ui";
import { formatWhen } from "@/lib/format";
import { createSequenceDraft, listSequences } from "@/lib/sequences/api";
import {
  SEQUENCE_STATUSES,
  clientMayWrite,
  displayTitle,
  leadsLine,
  linkKindLabel,
  parseCards,
  pendingLabel,
  pendingLinkLine,
  refVersion,
  canEditFlag,
} from "@/lib/sequences/model";

export function SequenceList() {
  const router = useRouter();
  const { supabase, actAsSession, profile, readOnly } = useDesk();
  const role = profile?.memberships?.[0]?.role ?? "";
  const clientId = profile?.memberships?.[0]?.client_id ?? "";
  const [status, setStatus] = useState("");
  const [cards, setCards] = useState<ReturnType<typeof parseCards>>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [scout, setScout] = useState<{ sessionId: string | null; ref: string | null } | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    void listSequences(supabase, actAsSession, {
      status: status || undefined,
      includeArchived: status === "archived",
    })
      .then((result) => {
        setCards(parseCards(result));
        setCanEdit(canEditFlag(result));
        setError(null);
      })
      .catch((err: unknown) => {
        setCards([]);
        setError(err instanceof Error ? err.message : "Sequences could not be loaded.");
      })
      .finally(() => setLoading(false));
  }, [actAsSession, status, supabase]);

  useEffect(() => {
    load();
  }, [load]);

  const writable = clientMayWrite({ role, canEdit, readOnly });

  async function addSequence() {
    if (!clientId) return;
    setCreating(true);
    setError(null);
    try {
      const result = await createSequenceDraft(supabase, actAsSession, { clientId, name: "New sequence" });
      const row = result && typeof result === "object" ? (result as Record<string, unknown>) : {};
      setScout({
        sessionId: typeof row.scout_session_id === "string" ? row.scout_session_id : "",
        ref: typeof row.ref === "string" ? row.ref : null,
      });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The sequence was not created.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl">Sequences</h1>
          <p className="mt-1 text-sm text-muted">Lead source sequences for this client. Approval puts a version live.</p>
        </div>
        {writable && clientId ? (
          <Button type="button" disabled={creating} onClick={() => void addSequence()}>
            {creating ? "Opening…" : "+ Add a lead source sequence"}
          </Button>
        ) : null}
      </div>
      <div className="flex gap-2 overflow-x-auto" role="tablist" aria-label="Status">
        {SEQUENCE_STATUSES.map((item) => (
          <button
            key={item.id || "all"}
            type="button"
            role="tab"
            aria-selected={status === item.id}
            className={status === item.id ? "btn btn-primary" : "btn btn-secondary"}
            onClick={() => setStatus(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {loading ? <p className="text-sm text-muted">Loading sequences…</p> : null}
      {!loading && !error && cards.length === 0 ? (
        <EmptyState
          title="No sequences"
          body={status ? "Nothing matches this status." : "No lead source sequences yet."}
        />
      ) : null}
      <ul className="grid gap-3">
        {cards.map((card) => {
          const pending = pendingLabel(card.pending_update_status);
          const leads = leadsLine(card);
          const linked = card.linked_sequence;
          return (
            <li key={card.sequence_id || card.ref}>
              <Link href={`/sequences/${card.ref || card.sequence_id}`} className="card block p-4 hover:outline hover:outline-1 hover:outline-copper">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="font-serif text-2xl">{displayTitle(card)}</h2>
                  <span className="rounded-full bg-moss px-2 py-1 text-xs text-pine">{card.status_label}</span>
                </div>
                {card.client_label && card.name && card.client_label !== card.name ? <p className="text-sm text-muted">{card.name}</p> : null}
                {card.audience_summary ? <p className="mt-2 text-sm">{card.audience_summary}</p> : null}
                <p className="mt-3 text-sm text-muted">
                  {card.step_count} {card.step_count === 1 ? "step" : "steps"}
                  {card.last_edited_at ? ` · Edited ${formatWhen(card.last_edited_at)}` : ""}
                  {card.last_edited_by ? ` by ${card.last_edited_by}` : ""}
                </p>
                <p className="mt-1 text-xs text-muted">{refVersion(card)}</p>
                {pending ? <p className="mt-2 text-sm">Pending update: {pending.replace(/^Update /, "")}</p> : null}
                {linked ? (
                  <p className="mt-1 text-sm">
                    {linkKindLabel(linked.kind)}: {linked.client_label || linked.name || linked.ref}
                  </p>
                ) : null}
                {pendingLinkLine(card.pending_link) ? <p className="mt-1 text-sm">{pendingLinkLine(card.pending_link)}</p> : null}
                {leads ? <p className="mt-1 text-sm">{leads}</p> : null}
              </Link>
            </li>
          );
        })}
      </ul>
      {scout && clientId ? (
        <ScoutSequencePanel
          clientId={clientId}
          session={actAsSession}
          supabase={supabase}
          scoutSessionId={scout.sessionId}
          sequenceRef={scout.ref}
          onClose={() => { setScout(null); load(); }}
          onCreated={(ref) => router.push(`/sequences/${ref}`)}
        />
      ) : null}
    </div>
  );
}
