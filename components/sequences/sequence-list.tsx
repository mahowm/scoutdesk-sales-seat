"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { BRAND_NAME } from "@/lib/brand";
import { useDesk } from "@/components/desk-provider";
import { ScoutChat } from "@/components/sequences/scout-chat";
import { ScoutSequencePanel } from "@/components/sequences/scout-panel";
import { SequenceCounts } from "@/components/sequences/sequence-counts";
import { Button, EmptyState, Notice } from "@/components/ui";
import { formatWhen } from "@/lib/format";
import { listSequences } from "@/lib/sequences/api";
import {
  SEQUENCE_STATUSES,
  clientMayWrite,
  displayTitle,
  linkKindLabel,
  parseCards,
  pendingLabel,
  pendingLinkLine,
  refVersion,
  startModeLabel,
  canEditFlag,
} from "@/lib/sequences/model";
import { IntakeLine } from "@/components/sequences/intake-line";
import { clientSetupLine } from "@/lib/scout/v2/setup";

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
  const [chat, setChat] = useState(false);
  const [manual, setManual] = useState(false);
  const params = useSearchParams();
  const askedForScout = useRef(false);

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
        setError(err instanceof Error ? err.message : "Lead pipelines could not be loaded.");
      })
      .finally(() => setLoading(false));
  }, [actAsSession, status, supabase]);

  useEffect(() => {
    load();
  }, [load]);

  const writable = clientMayWrite({ role, canEdit, readOnly });

  useEffect(() => {
    if (askedForScout.current || params.get("scout") !== "1" || !writable || !clientId) return;
    askedForScout.current = true;
    setManual(false);
    setChat(true);
  }, [params, writable, clientId]);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl">Lead pipelines</h1>
          <p className="mt-1 text-sm text-muted">Scout is your {BRAND_NAME} assistant. Tell it what you sell and it drafts how we find your leads.</p>
        </div>
        {writable && clientId ? (
          <div className="flex flex-col items-end gap-2">
            <Button type="button" onClick={() => { setManual(false); setChat(true); }}>Start a new lead pipeline</Button>
            <button type="button" className="text-sm text-muted underline" onClick={() => { setChat(false); setManual(true); }}>
              Prefer to fill in a form?
            </button>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Status">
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
      {loading ? <p className="text-sm text-muted">Loading lead pipelines…</p> : null}
      {!loading && !error && cards.length === 0 ? (
        <EmptyState
          title="No lead pipelines"
          body={status ? "Nothing matches this status." : "Tell Scout what you sell. It drafts how we find your leads, then a person checks it before anything goes live."}
        />
      ) : null}
      <ul className="grid gap-3">
        {cards.map((card) => {
          const pending = pendingLabel(card.pending_update_status);
          const linked = card.linked_sequence;
          return (
            <li key={card.sequence_id || card.ref} className="card p-4">
              <Link href={`/lead-pipelines/${card.ref || card.sequence_id}`} className="block hover:text-ink">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="font-serif text-2xl">{displayTitle(card)}</h2>
                  <span className="rounded-full bg-moss px-2 py-1 text-xs text-pine">{card.status_label}</span>
                </div>
                {card.client_label && card.name && card.client_label !== card.name ? <p className="text-sm text-muted">{card.name}</p> : null}
                {startModeLabel(card.start_mode) ? <p className="mt-1 text-xs text-muted">{startModeLabel(card.start_mode)}</p> : null}
                {clientSetupLine({ setting_up: card.setting_up, setup_estimate: card.setup_estimate }) ? (
                  <p className="mt-1 text-sm text-muted">{clientSetupLine({ setting_up: card.setting_up, setup_estimate: card.setup_estimate })}</p>
                ) : null}
                <IntakeLine intake={card.intake} />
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
              </Link>
              <SequenceCounts card={card} />
            </li>
          );
        })}
      </ul>
      {chat && clientId ? (
        <ScoutChat
          supabase={supabase}
          userId={profile?.user_id || ""}
          clientId={clientId}
          actAsSession={actAsSession}
          phone={profile?.profile?.phone}
          onClose={() => setChat(false)}
          onManual={() => { setChat(false); setManual(true); }}
          onSaved={() => load()}
          startNew
        />
      ) : null}
      {manual && clientId ? (
        <ScoutSequencePanel
          clientId={clientId}
          session={actAsSession}
          supabase={supabase}
          scoutSessionId={null}
          sequenceRef={null}
          onClose={() => setManual(false)}
          onCreated={(ref) => router.push(`/lead-pipelines/${ref}`)}
        />
      ) : null}
    </div>
  );
}
