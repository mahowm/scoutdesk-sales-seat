"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Button, Field, Notice } from "@/components/ui";
import { scoutCreateSequence, createSequenceDraft } from "@/lib/sequences/api";
import { SCOUT_HANDOFF_EVENT } from "@/lib/sequences/model";

type HandoffDetail = { clientId?: string; handoff?: unknown };

/**
 * Scout's conversation is owned elsewhere. This panel is the hook:
 * create_sequence_draft opens it, and a `sd-scout-handoff` event calls scout_create_sequence.
 */
export function ScoutSequencePanel({
  clientId,
  session,
  supabase,
  scoutSessionId: initialSession,
  sequenceRef,
  onClose,
  onCreated,
}: {
  clientId: string;
  session: string | null;
  supabase: SupabaseClient;
  scoutSessionId: string | null;
  sequenceRef: string | null;
  onClose: () => void;
  onCreated: (ref: string) => void;
}) {
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [audience, setAudience] = useState("");
  const [scoutSessionId, setScoutSessionId] = useState<string | null>(initialSession);
  const [ref, setRef] = useState<string | null>(sequenceRef);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    function onHandoff(event: Event) {
      const detail = (event as CustomEvent<HandoffDetail>).detail;
      if (!detail?.handoff) return;
      if (detail.clientId && detail.clientId !== clientId) return;
      setBusy(true);
      setError(null);
      void scoutCreateSequence(supabase, session, clientId, detail.handoff)
        .then((result) => {
          const row = result && typeof result === "object" ? (result as Record<string, unknown>) : {};
          const nextRef = typeof row.ref === "string" ? row.ref : "";
          const nextSession = typeof row.scout_session_id === "string" ? row.scout_session_id : scoutSessionId;
          if (nextSession) setScoutSessionId(nextSession);
          if (nextRef) {
            setRef(nextRef);
            setNotice("Scout handed this lead pipeline over.");
            onCreated(nextRef);
          }
        })
        .catch((err: unknown) => setError(err instanceof Error ? err.message : "Scout could not save this lead pipeline."))
        .finally(() => setBusy(false));
    }
    window.addEventListener(SCOUT_HANDOFF_EVENT, onHandoff);
    return () => window.removeEventListener(SCOUT_HANDOFF_EVENT, onHandoff);
  }, [clientId, onCreated, scoutSessionId, session, supabase]);

  async function createDraft(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError("Give the lead pipeline a name.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await createSequenceDraft(supabase, session, {
        clientId,
        name: name.trim(),
        clientLabel: label.trim(),
        audience: audience.trim(),
      });
      const row = result && typeof result === "object" ? (result as Record<string, unknown>) : {};
      setScoutSessionId(typeof row.scout_session_id === "string" ? row.scout_session_id : "");
      setRef(typeof row.ref === "string" ? row.ref : null);
      setNotice("Draft opened. Scout can hand the steps over from here.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The lead pipeline was not created.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col gap-4 overflow-y-auto border-l border-line bg-paper p-4 shadow-xl" aria-label="Scout">
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-serif text-2xl">Scout</h2>
        <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {notice ? <Notice tone="good">{notice}</Notice> : null}
      {scoutSessionId == null ? (
        <form onSubmit={(event) => void createDraft(event)} className="grid gap-3">
          <Field label="Name"><input className="input" value={name} onChange={(event) => setName(event.target.value)} required /></Field>
          <Field label="Label" hint="Optional. The name people see on the card.">
            <input className="input" value={label} onChange={(event) => setLabel(event.target.value)} />
          </Field>
          <Field label="Who it is for" hint="Optional.">
            <textarea className="textarea" value={audience} onChange={(event) => setAudience(event.target.value)} />
          </Field>
          <Button type="submit" disabled={busy}>{busy ? "Opening…" : "Open draft"}</Button>
        </form>
      ) : (
        <div className="card grid gap-3 p-4">
          <p className="font-semibold">Scout is ready for this lead pipeline.</p>
          <p className="text-sm text-muted">
            The conversation itself opens with Scout. When Scout hands the lead pipeline over, this panel saves it.
          </p>
          {ref ? <p className="text-sm text-muted">{ref}</p> : null}
          <p className="text-xs text-muted" data-scout-session={scoutSessionId || ""}>A Scout session is open for this draft.</p>
          {ref ? <Button type="button" onClick={() => onCreated(ref)}>Open the lead pipeline</Button> : null}
        </div>
      )}
    </aside>
  );
}
