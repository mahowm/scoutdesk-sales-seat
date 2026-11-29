"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ensureFirstMessageCompliance, safeLinkedInProfileUrl } from "@/lib/compliance";
import { londonDate, stageLabel } from "@/lib/format";
import { allocationLabel, isOpenLead, queueCandidates, type QueuePerson } from "@/lib/sales/present";
import type { LeadDetail, LeadSummary } from "@/lib/sales/types";
import { seatStore } from "@/lib/seat/store";
import { useDesk } from "@/components/desk-provider";
import { Button, EmptyState, Notice } from "@/components/ui";

const DAILY_CAP = 10;
const SCAN_LIMIT = 15;

export function LinkedInQueue() {
  const { sales, profile, readOnly } = useDesk();
  const [people, setPeople] = useState<QueuePerson[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const today = londonDate();

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;
    const userId = profile.user_id;
    void (async () => {
      try {
        const leads = await sales.listLeads();
        const open = [...(leads ?? [])].filter((lead) => isOpenLead(lead)).sort(byDaysLeft);
        const scanned = open.slice(0, SCAN_LIMIT);
        const details = (
          await Promise.all(
            scanned.map(async (lead) => {
              try {
                return await sales.getLead(lead.published_lead_id);
              } catch {
                return null;
              }
            }),
          )
        ).filter((lead): lead is LeadDetail => Boolean(lead));
        if (cancelled) return;
        const sent = new Set(seatStore.linkedInSentIds(userId));
        const available = queueCandidates(scanned, details).filter((person) => !sent.has(person.personId));
        const pinned = seatStore.queuePin(userId, today) ?? [];
        const byId = new Map(available.map((person) => [person.personId, person]));
        const queue: QueuePerson[] = [];
        for (const personId of pinned) {
          const person = byId.get(personId);
          if (person) queue.push(person);
        }
        const chosen = new Set(queue.map((person) => person.personId));
        for (const person of available) {
          if (queue.length >= DAILY_CAP) break;
          if (chosen.has(person.personId)) continue;
          queue.push(person);
          chosen.add(person.personId);
        }
        const capped = queue.slice(0, DAILY_CAP);
        seatStore.setQueuePin(userId, today, capped.map((person) => person.personId));
        setPeople(capped);
        if (open.length > SCAN_LIMIT) {
          setNote(`Today's queue is drawn from the ${SCAN_LIMIT} open leads closest to their allocation deadline. ${open.length - SCAN_LIMIT} other open leads were left for later.`);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not build the queue.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sales, profile, today]);

  if (!profile) return null;
  const userId = profile.user_id;

  async function markSent(person: QueuePerson) {
    setBusyId(person.personId);
    setError(null);
    try {
      const result = await sales.recordOutcome({
        publishedLeadId: person.publishedLeadId,
        event: "contacted",
        personId: person.personId,
        note: "LinkedIn note copied and sent by the seat holder.",
      });
      if (!result.applied) throw new Error(result.error || "Contacted was not recorded.");
      seatStore.markLinkedInSent(userId, person.personId);
      seatStore.addOutcome({
        userId,
        publishedLeadId: person.publishedLeadId,
        event: "contacted",
        at: new Date().toISOString(),
        note: "LinkedIn note sent by the seat holder.",
        personName: person.name,
        leadState: result.lead_state ?? null,
      });
      setPeople((current) => (current ?? []).filter((item) => item.personId !== person.personId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record that this was sent.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="grid gap-5">
      <header>
        <h1 className="font-serif text-4xl">LinkedIn queue</h1>
        <p className="mt-2 max-w-2xl text-muted">
          Up to {DAILY_CAP} people for {today}. Copy the note, open their profile, and send it yourself in LinkedIn.
          ScoutDesk does not log in to LinkedIn and does not send the note.
        </p>
      </header>
      {note ? <Notice>{note}</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {readOnly ? <Notice>This act-as session is read only, so Mark sent stays disabled.</Notice> : null}
      {people === null && !error ? <p className="text-muted">Building today's queue…</p> : null}
      {people && people.length === 0 ? (
        <EmptyState
          title="The queue is clear"
          body="No unsent LinkedIn notes turned up in the open leads checked today. Mark sent only after you have pasted the note in LinkedIn."
        />
      ) : null}
      <ol className="grid gap-3">
        {(people ?? []).map((person, index) => {
          const prepared = ensureFirstMessageCompliance(person.note);
          const profileUrl = safeLinkedInProfileUrl(person.profileUrl);
          return (
            <li key={person.personId} className="card p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                {index + 1} of {people?.length ?? 0}
              </p>
              <h2 className="mt-1 font-serif text-2xl">{person.name}</h2>
              <p className="text-sm text-muted">
                {[person.jobTitle, person.company].filter(Boolean).join(" · ")} · {stageLabel(person.leadState)} ·{" "}
                {allocationLabel(person.daysLeft)}
              </p>
              <pre className="mt-3 whitespace-pre-wrap rounded-xl bg-paper p-3 font-sans text-sm">{prepared.text}</pre>
              <p className="mt-2 text-xs text-muted">
                {prepared.appended
                  ? "A transparency line and opt-out were added. Keep them in the note you paste."
                  : "The note already includes an opt-out. Leave that line in."}
              </p>
              {person.overLimit || prepared.text.length > 300 ? (
                <p className="mt-1 text-xs text-warn">LinkedIn caps a connection note at 300 characters. Shorten it there, and keep the opt-out.</p>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(prepared.text)
                      .then(() => setNote("Note copied. Paste it into LinkedIn yourself."))
                      .catch(() => setError("Clipboard was blocked. Select the note and copy it."));
                  }}
                >
                  Copy note
                </Button>
                {profileUrl ? (
                  <a className="btn btn-secondary" href={profileUrl} target="_blank" rel="noreferrer">
                    Open profile
                  </a>
                ) : (
                  <span className="text-sm text-muted">No LinkedIn profile link on this contact.</span>
                )}
                <Button variant="secondary" disabled={readOnly || busyId === person.personId} onClick={() => void markSent(person)}>
                  {busyId === person.personId ? "Recording…" : "Mark sent"}
                </Button>
                <Link className="btn btn-ghost" href={`/leads/${person.publishedLeadId}`}>
                  Open lead
                </Link>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function byDaysLeft(a: LeadSummary, b: LeadSummary) {
  return (a.allocation_days_left ?? 9999) - (b.allocation_days_left ?? 9999);
}
