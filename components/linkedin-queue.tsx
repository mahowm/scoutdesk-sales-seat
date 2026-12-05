"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fitLinkedInConnectNote, safeLinkedInProfileUrl } from "@/lib/compliance";
import { formatWhen, londonDate, stageLabel } from "@/lib/format";
import { markSentResult } from "@/lib/sales/mark-sent";
import { allocationLabel, isOpenLead, queueCandidates, type QueuePerson } from "@/lib/sales/present";
import type { LeadDetail, LeadSummary } from "@/lib/sales/types";
import { seatStore } from "@/lib/seat/store";
import { ContactHeld } from "@/components/contact-held";
import { useDesk } from "@/components/desk-provider";
import { Button, EmptyState, Notice } from "@/components/ui";
import { contactsOpen, fetchFitStatuses } from "@/lib/sales/fit";

const DAILY_CAP = 10;
const SCAN_LIMIT = 15;

export function LinkedInQueue({ embedded = false }: { embedded?: boolean }) {
  const { sales, profile, readOnly, supabase, actAsSession } = useDesk();
  const [people, setPeople] = useState<QueuePerson[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState<Record<string, string>>({});
  const [success, setSuccess] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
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
        const fit = await fetchFitStatuses(supabase, details.map((lead) => lead.lead_id), actAsSession);
        if (cancelled) return;
        const allowed = details.filter((lead) => contactsOpen(fit.get(lead.lead_id)));
        setHeld(details.some((lead) => !contactsOpen(fit.get(lead.lead_id))));
        const sent = new Set(seatStore.linkedInSentIds(userId));
        const available = queueCandidates(scanned, allowed).filter((person) => !sent.has(person.personId));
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
          setNote(`These are the ${SCAN_LIMIT} open leads that need a reply soonest. ${open.length - SCAN_LIMIT} other open leads were left for later.`);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not build the queue.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sales, profile, today, supabase, actAsSession]);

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
      const marked = markSentResult(result, new Date().toISOString());
      if (!marked.ok) throw new Error(marked.message);
      try {
        seatStore.markLinkedInSent(userId, person.personId);
        seatStore.addOutcome({
          userId,
          publishedLeadId: person.publishedLeadId,
          event: "contacted",
          at: marked.at,
          note: "LinkedIn note sent by the seat holder.",
          personName: person.name,
          leadState: result.lead_state ?? null,
        });
      } catch {
        // The outcome is already stored.
      }
      setSentAt((current) => ({ ...current, [person.personId]: marked.at }));
      setSuccess(`Marked as sent · ${person.name}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record that this was sent.");
    } finally {
      setBusyId(null);
    }
  }

  if (embedded && people && people.length === 0 && !held) return null;

  return (
    <div className="grid gap-5">
      {embedded && people && people.length > 0 ? <h2 className="font-serif text-2xl">LinkedIn messages</h2> : null}
      {embedded ? null : (
        <header>
          <h1 className="font-serif text-4xl">LinkedIn messages</h1>
          {people && people.length > 0 ? (
            <p className="mt-2 max-w-2xl text-muted">Your LinkedIn messages for today, ready to review and send.</p>
          ) : null}
        </header>
      )}
      {note ? <Notice>{note}</Notice> : null}
      {success ? <Notice tone="good">{success}</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {readOnly ? <Notice>This act-as session is read only, so Mark sent stays disabled.</Notice> : null}
      {people === null && !error ? <p className="text-muted">Building today's queue…</p> : null}
      {held ? <ContactHeld state="held" /> : null}
      {people && people.length === 0 && !held ? (
        <EmptyState
          title="You're clear for today"
          body="New notes will show up here when they're ready to review and send."
        />
      ) : null}
      <ol className="grid gap-3">
        {(people ?? []).map((person, index) => {
          const noteText = fitLinkedInConnectNote(person.note);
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
              <pre className="mt-3 whitespace-pre-wrap rounded-xl bg-paper p-3 font-sans text-sm">{noteText}</pre>
              <p className="mt-2 text-xs text-muted">{noteText.length}/300</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(noteText)
                      .then(() => setNote("Copied. Open their profile and send when you're ready."))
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
                  <button type="button" className="btn btn-secondary text-muted" disabled>
                    No LinkedIn link
                  </button>
                )}
                <Button variant="secondary" disabled={readOnly || busyId === person.personId || Boolean(sentAt[person.personId])} onClick={() => void markSent(person)}>
                  {sentAt[person.personId] ? `Sent · ${formatWhen(sentAt[person.personId])}` : busyId === person.personId ? "Recording…" : "Mark sent"}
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
