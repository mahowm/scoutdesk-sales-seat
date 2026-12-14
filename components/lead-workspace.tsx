"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  companiesHouseUrl,
  ensureFirstMessageCompliance,
  fitLinkedInConnectNote,
  safeHttpUrl,
  safeLinkedInProfileUrl,
} from "@/lib/compliance";
import { GlanceIcons } from "@/components/admin/glance-icons";
import { ContactHeld } from "@/components/contact-held";
import { LinkedInBackground } from "@/components/linkedin-background";
import { contractLines, glanceForBrief, rankedContacts, textList } from "@/lib/sales/brief";
import { draftRevealsContact, fetchFitStatus, glanceForFit, textRevealsContact, type ContactState, type FitStatus } from "@/lib/sales/fit";
import { listLeadGlance } from "@/lib/sales/list-glance";
import { formatGbp, formatWhen, stageLabel, titleCaseKey } from "@/lib/format";
import { BRAND_NAME } from "@/lib/brand";
import { dateInputToTimestamp, notifyTasksChanged } from "@/lib/sales/task-due";
import type { BdmTask } from "@/lib/sales/types";
import type { ReactNode } from "react";
import { pickerReasons, type FeedbackReasonLoad } from "@/lib/sales/feedback-reasons";
import { useFeedbackReasons } from "@/lib/sales/use-feedback-reasons";
import { FEEDBACK_CATEGORIES, outcomeActionsFor, REASON_OPTIONS, STAFF_REVIEW_CATEGORIES } from "@/lib/sales/outcomes";
import { labelledHandsets, officeSwitchboards } from "@/lib/sales/phones";
import {
  allocationHint,
  allocationLabel,
  allocationTone,
  collectDrafts,
  collectSignals,
  companyFacts,
  companySummary,
  WHY_THIS_MATTERS,
  contactById,
  emailHiddenReason,
  emailWithheldByFilter,
  personName,
  phoneHiddenReason,
  staffVerifiedEmail,
  unfilledPlaceholders,
  visibleEmail,
  type DraftView,
} from "@/lib/sales/present";
import { markSentResult } from "@/lib/sales/mark-sent";
import { NOT_KNOWN, companyFactRows, companyStatusLabel, contactNote, leadCompanyFacts, warningBadges } from "@/lib/sales/enrichment";
import { ContactNoteLine, WarningBadges } from "@/components/lead-enrichment";
import { stageMovedTitle } from "@/lib/sales/stage-move";
import type { Contact, LeadDetail, OutcomeEvent } from "@/lib/sales/types";
import type { ContactNote } from "@/lib/sales/enrichment";
import { seatStore, type SeatOutcome } from "@/lib/seat/store";
import { listSenders, senderById } from "@/lib/sender";
import type { SenderId } from "@/lib/sender/types";
import { useDesk } from "@/components/desk-provider";
import { Button, cx, EmptyState, Field, Notice } from "@/components/ui";

export function LeadWorkspace({ publishedLeadId }: { publishedLeadId: string }) {
  const { sales, profile, readOnly, supabase, actAsSession } = useDesk();
  const reasonLoad = useFeedbackReasons(supabase);
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [tasks, setTasks] = useState<BdmTask[]>([]);
  const [outcomes, setOutcomes] = useState<SeatOutcome[]>([]);
  const [fit, setFit] = useState<FitStatus | "pending">("pending");

  function reloadSeat() {
    if (!profile) return;
    const userId = profile.user_id;
    setOutcomes(seatStore.listOutcomes(userId, publishedLeadId));
    void sales.listTasks().then((rows) => {
      setTasks((rows ?? []).filter((task) => task.published_lead_id === publishedLeadId));
    }).catch(() => setTasks([]));
  }

  async function reloadLead() {
    const next = await sales.getLead(publishedLeadId);
    setLead(next);
    return next;
  }

  useEffect(() => {
    let cancelled = false;
    if (!profile) return;
    reloadSeat();
    void sales
      .getLead(publishedLeadId)
      .then((next) => {
        if (!cancelled) setLead(next);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Could not load this lead.";
        if (/not found/i.test(message)) setMissing(true);
        else setError(message);
      });
    return () => {
      cancelled = true;
    };
    // reloadSeat reads the current profile id; the lead id is the page identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sales, publishedLeadId, profile]);

  useEffect(() => {
    if (!lead?.lead_id) return;
    let cancelled = false;
    setFit("pending");
    void fetchFitStatus(supabase, lead.lead_id, actAsSession).then((status) => {
      if (!cancelled) setFit(status);
    });
    return () => {
      cancelled = true;
    };
  }, [lead?.lead_id, supabase, actAsSession]);

  if (!profile) return null;
  const userId = profile.user_id;
  if (missing) {
    return <EmptyState title="Lead not found" body="It may have been withdrawn, or it is outside the clients you can see." />;
  }
  if (error) return <Notice tone="danger">{error}</Notice>;
  if (!lead) return <p className="text-muted">Loading the lead…</p>;

  const contacts: ContactState = fit === "fit" ? "open" : fit === "pending" ? "pending" : "held";
  const drafts = collectDrafts(lead);
  const placeholders = unfilledPlaceholders(lead, drafts);
  const state = lead.lead_state ?? "published";

  async function record(input: {
    event: OutcomeEvent;
    reasonCode?: string | null;
    note?: string | null;
    dealValueGbp?: number | null;
    occurredAt?: string | null;
    personId?: string | null;
    followUpAt?: string | null;
  }) {
    const result = await sales.recordOutcome({ publishedLeadId, ...input });
    const marked = markSentResult(result, new Date().toISOString());
    if (!marked.ok) throw new Error(marked.message);
    const person = contactById(lead as LeadDetail, input.personId ?? null);
    try {
      seatStore.addOutcome({
        userId,
        publishedLeadId,
        event: input.event,
        at: marked.at,
        note: input.note ?? null,
        personName: contacts === "open" && person ? personName(person.name) : null,
        leadState: result.lead_state ?? null,
      });
      reloadSeat();
    } catch {
      // The outcome is already stored. A local mirror must not look like a failed send.
    }
    try {
      await reloadLead();
    } catch {
      // Same: the write succeeded even if the lead refresh did not.
    }
    return { ...result, sent_at: marked.at };
  }

  return (
    <div className="grid gap-6">
      <Link href="/leads" className="text-sm text-muted hover:text-ink">
        Back to leads
      </Link>
      {lead.locked ? (
        <Notice tone="warn">
          The time on this lead has ended. Contact details and drafts stay hidden. You can still record an opt-out or bad data.
        </Notice>
      ) : null}
      {lead.is_current === false ? (
        <Notice>A newer version of this lead has been published. You are looking at version {lead.version}.</Notice>
      ) : null}
      {placeholders.length > 0 ? (
        <Notice tone="warn">
          These placeholders are still in the drafts: {placeholders.join(", ")}. Fill your profile before you send.
        </Notice>
      ) : null}
      {readOnly ? <Notice>This act-as session is read only. Outcomes and feedback stay disabled.</Notice> : null}

      <LeadBrief
        lead={lead}
        contacts={contacts}
        interactive
        readOnly={readOnly}
        onRecord={record}
        onFeedback={async (draft, payload) => {
          const result = await sales.giveDraftFeedback({
            publishedLeadId,
            personId: draft.personId,
            asset: draft.asset === "overall" ? "overall" : draft.asset,
            ...payload,
          });
          if (!result.applied) throw new Error(result.error || result.detail || "Feedback was not saved.");
          return result.needs_staff_review === true;
        }}
        activity={
          <div className="grid gap-4">
            <OutcomePanel
              state={state}
              locked={Boolean(lead.locked)}
              readOnly={readOnly}
              contacts={contacts === "open" ? lead.contacts ?? [] : []}
              reasonLoad={reasonLoad}
              onRecord={record}
            />
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="card p-4">
                <h2 className="font-serif text-2xl">Recorded here</h2>
                <ol className="mt-4 grid gap-3">
                  <li className="border-l-2 border-line pl-3">
                    <p className="font-semibold">{stageLabel(state)}</p>
                    <p className="text-sm text-muted">{formatWhen(lead.state_changed_at)}</p>
                  </li>
                  {outcomes.map((outcome) => (
                    <li key={outcome.id} className="border-l-2 border-copper pl-3">
                      <p className="font-semibold">
                        {outcome.event === "stage_moved" && outcome.fromState && outcome.leadState
                          ? stageMovedTitle(outcome.fromState, outcome.leadState)
                          : titleCaseKey(outcome.event)}
                      </p>
                      <p className="text-sm text-muted">
                        {formatWhen(outcome.at)}
                        {contacts === "open" && outcome.personName ? ` · ${outcome.personName}` : ""}
                        {outcome.leadState ? ` · now ${stageLabel(outcome.leadState)}` : ""}
                      </p>
                      {outcome.note ? <p className="text-sm">{outcome.note}</p> : null}
                    </li>
                  ))}
                </ol>
              </div>
              <SeatPanel
                tasks={tasks}
                readOnly={readOnly}
                onAddTask={async (title, dueOn) => {
                  const result = await sales.createTask({
                    leadId: publishedLeadId,
                    title,
                    dueAt: dueOn ? dateInputToTimestamp(dueOn) : null,
                  });
                  if (!result.applied) throw new Error(result.error || "The task was not saved.");
                  notifyTasksChanged();
                  reloadSeat();
                }}
                onToggleTask={async (taskId, done) => {
                  const result = await sales.updateTask({ taskId, status: done ? "done" : "open" });
                  if (!result.applied) throw new Error(result.error || "The task was not updated.");
                  notifyTasksChanged();
                  reloadSeat();
                }}
                onSnooze={async (taskId, until) => {
                  const result = await sales.updateTask({ taskId, snoozedUntil: dateInputToTimestamp(until) });
                  if (!result.applied) throw new Error(result.error || "The task was not snoozed.");
                  notifyTasksChanged();
                  reloadSeat();
                }}
              />
            </div>
          </div>
        }
      />
    </div>
  );
}

type FeedbackPayload = {
  rating: number | null;
  thumbs: "up" | "down" | null;
  categories: string[];
  comment: string | null;
  suggestedRewrite: string | null;
  applyAsPreference: boolean;
  preferenceText: string | null;
};

type RecordInput = {
  event: OutcomeEvent;
  reasonCode?: string | null;
  note?: string | null;
  dealValueGbp?: number | null;
  occurredAt?: string | null;
  personId?: string | null;
};

export function LeadBrief({
  lead,
  contacts = "pending",
  interactive = false,
  readOnly = true,
  showStaffNotes = false,
  warnings = [],
  activity = null,
  onRecord,
  onFeedback,
}: {
  lead: LeadDetail;
  /** Personal contact details stay hidden unless this is open. */
  contacts?: ContactState;
  interactive?: boolean;
  readOnly?: boolean;
  showStaffNotes?: boolean;
  warnings?: string[];
  activity?: ReactNode;
  onRecord?: (input: RecordInput) => Promise<unknown>;
  onFeedback?: (draft: DraftView, payload: FeedbackPayload) => Promise<boolean>;
}) {
  const drafts = collectDrafts(lead).filter((draft) => contacts === "open" || !draftRevealsContact(draft));
  const placeholders = unfilledPlaceholders(lead, drafts);
  const signals = collectSignals(lead).filter((signal) => !textList(lead.why_now).includes(signal.text) && !textList(lead.talking_points).includes(signal.text));
  const facts = companyFacts(lead.company_card).filter((fact) => contacts === "open" || !/email|linkedin/i.test(fact.label));
  const summary = companySummary(lead.company_card);
  const companyFacts0 = leadCompanyFacts(lead);
  const factRows = companyFactRows(companyFacts0);
  const badges = warningBadges(lead);
  const note = contactNote(lead);
  const kindLine = [companyFacts0?.entityLabel && companyFacts0.entityLabel !== NOT_KNOWN ? companyFacts0.entityLabel : null, companyStatusLabel(companyFacts0)].filter(Boolean).join(" · ");
  const switchboards = lead.locked ? [] : officeSwitchboards(lead);
  const sources = sourceLinks(lead);
  const people = contacts === "open" ? rankedContacts(lead) : [];
  const points = textList(lead.talking_points);
  const suggested = textList(lead.suggested_message).filter((line) => contacts === "open" || !textRevealsContact(line));
  const briefing = textList(lead.why_now);
  const contract = contractLines(lead);
  const counts = glanceForFit(glanceForBrief(lead, listLeadGlance(lead as unknown as Record<string, unknown>).counts), contacts === "open");
  const tone = allocationTone(lead.allocation?.days_left, Boolean(lead.allocation?.released_at));
  const state = lead.lead_state ?? "published";
  const companyVisible = Boolean(summary) || facts.length > 0 || factRows.length > 0 || switchboards.length > 0;
  const whyVisible = briefing.length > 0 || signals.length > 0 || sources.length > 0 || points.length > 0;
  const pointsVisible = points.length > 0 || suggested.length > 0;
  const outreachVisible = drafts.length > 0;
  const sections = [
    { id: "glance", label: "At a glance" },
    whyVisible ? { id: "why", label: "Why now" } : null,
    companyVisible ? { id: "company", label: "Company" } : null,
    contacts === "held" || people.length ? { id: "people", label: "Who to contact" } : null,
    pointsVisible ? { id: "points", label: "Talking points" } : null,
    outreachVisible ? { id: "outreach", label: "Outreach" } : null,
    activity ? { id: "activity", label: "Activity" } : null,
  ].filter((item): item is { id: string; label: string } => Boolean(item));

  return (
    <div className="grid gap-6">
      <nav className="sticky top-0 z-10 -mx-4 flex gap-2 overflow-x-auto bg-paper/95 px-4 py-2 backdrop-blur md:-mx-8 md:px-8" aria-label="Lead sections">
        {sections.map((section) => (
          <a key={section.id} href={`#${section.id}`} className="shrink-0 rounded-full border border-line bg-card px-3 py-2 text-sm font-semibold">
            {section.label}
          </a>
        ))}
      </nav>
      {warnings.length > 0 ? <Notice tone="warn">{warnings.join(" ")}</Notice> : null}
      {placeholders.length > 0 ? (
        <Notice tone="warn">These placeholders are still in the drafts: {placeholders.join(", ")}.</Notice>
      ) : null}
      <section id="glance" className="scroll-mt-16 grid gap-3">
        <h2 className="font-serif text-3xl">{lead.company_name || "Company"}</h2>
        {lead.headline ? <p className="text-lg text-ink-soft">{lead.headline}</p> : null}
        {kindLine ? <p className="text-sm text-muted">{kindLine}</p> : null}
        <WarningBadges badges={badges} />
        <div className="flex flex-wrap gap-2">
          <span className="rounded-full bg-ink px-3 py-1 text-sm text-paper">{stageLabel(state)}</span>
          <span className={cx("rounded-full px-3 py-1 text-sm font-semibold", tone === "urgent" || tone === "closed" ? "bg-danger-bg text-danger" : tone === "watch" ? "bg-warn-bg text-warn" : "bg-moss text-pine")}>
            {allocationLabel(lead.allocation?.days_left, Boolean(lead.allocation?.released_at))}
            {allocationHint(tone) ? ` · ${allocationHint(tone)}` : ""}
          </span>
        </div>
        {contract.length > 0 ? (
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            {contract.map((line) => (
              <div key={line.label}>
                <dt className="text-xs uppercase tracking-wide text-muted">{line.label}</dt>
                <dd>{line.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {lead.branch_name ? <p className="text-sm">Nearest branch · {lead.branch_name}</p> : null}
        {contacts === "open" ? <GlanceIcons counts={counts} profiles={[]} /> : counts.switchboards ? <GlanceIcons counts={counts} profiles={[]} personal={false} /> : null}
      </section>
      {whyVisible ? (
        <section id="why" className="scroll-mt-16 grid gap-3">
          <h2 className="font-serif text-2xl">Why now</h2>
          {briefing.map((line) => <p key={line} className="text-ink-soft">{line}</p>)}
          {points.length > 0 ? (
            <div>
              <h3 className="text-sm font-semibold">{WHY_THIS_MATTERS}</h3>
              <ul className="mt-1 grid gap-1 text-sm">{points.map((point) => <li key={point}>{point}</li>)}</ul>
            </div>
          ) : null}
          {signals.map((signal) => (
            <div key={`${signal.text}${signal.source ?? ""}`} className="rounded-lg bg-paper px-3 py-2 text-sm">
              <p>{signal.text}</p>
              {signal.source ? <SourceLink href={signal.source} /> : null}
            </div>
          ))}
          {sources.length > 0 ? (
            <ul className="grid gap-1 text-sm">
              {sources.map((source) => (
                <li key={source.href}>
                  <a className="text-copper underline-offset-2 hover:underline" href={source.href} target="_blank" rel="noreferrer">{source.label}</a>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      {companyVisible ? (
        <section id="company" className="scroll-mt-16 card grid gap-3 p-4">
          <h2 className="font-serif text-2xl">Company</h2>
          {summary ? <p className="text-ink-soft">{summary}</p> : null}
          {facts.length > 0 || factRows.length > 0 ? (
            <dl className="grid gap-2 text-sm">
              {factRows.map((fact) => (
                <div key={fact.label}>
                  <dt className="text-xs uppercase tracking-wide text-muted">{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
              {facts.map((fact) => (
                <div key={fact.label}>
                  <dt className="text-xs uppercase tracking-wide text-muted">{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {switchboards.length > 0 ? (
            <div>
              <h3 className="text-sm font-semibold">Office switchboard</h3>
              <ul className="mt-1 grid gap-1 text-sm">{switchboards.map((number) => <li key={number}>{number}</li>)}</ul>
              <p className="mt-1 text-xs text-muted">Company number, not a personal direct line.</p>
            </div>
          ) : null}
        </section>
      ) : null}
      {contacts === "held" ? (
        <section id="people" className="scroll-mt-16 grid gap-3">
          <h2 className="font-serif text-2xl">Who to contact</h2>
          <ContactHeld state="held" />
        </section>
      ) : null}
      {people.length > 0 ? (
        <section id="people" className="scroll-mt-16 grid gap-3">
          <h2 className="font-serif text-2xl">Who to contact</h2>
          {people.map((contact, index) => (
            <ContactCard
              key={contact.person_id ?? index}
              contact={contact}
              emailNote={note}
              locked={Boolean(lead.locked)}
              readOnly={readOnly}
              interactive={interactive}
              showStaffNotes={showStaffNotes}
              onOptOut={onRecord ? () => onRecord({ event: "opted_out", personId: contact.person_id }) : undefined}
              onBadData={onRecord ? (reasonCode, note) => onRecord({ event: "bad_data", personId: contact.person_id, reasonCode, note }) : undefined}
            />
          ))}
        </section>
      ) : null}
      {pointsVisible ? (
        <section id="points" className="scroll-mt-16 grid gap-3">
          <h2 className="font-serif text-2xl">Talking points</h2>
          {points.length > 0 ? <ul className="grid gap-2 text-sm">{points.map((point) => <li key={point} className="rounded-lg bg-paper px-3 py-2">{point}</li>)}</ul> : null}
          {suggested.map((line) => <p key={line} className="text-ink-soft">{line}</p>)}
        </section>
      ) : null}
      {outreachVisible ? (
        <section id="outreach" className="scroll-mt-16 grid gap-3">
          <h2 className="font-serif text-2xl">Outreach</h2>
          <p className="text-sm text-muted">You review every draft and send it yourself. Placeholders are highlighted.</p>
          {drafts.map((draft) => (
            <DraftCard
              key={draft.id}
              draft={draft}
              lead={lead}
              readOnly={readOnly}
              interactive={interactive}
              onFeedback={onFeedback ? (payload) => onFeedback(draft, payload) : undefined}
              onMarkSent={interactive && onRecord && draft.personId ? () => onRecord({ event: "contacted", personId: draft.personId, note: `${draft.title} sent by the seat holder.` }) : undefined}
            />
          ))}
        </section>
      ) : null}
      {activity ? (
        <section id="activity" className="scroll-mt-16 grid gap-3">
          <h2 className="font-serif text-2xl">Activity</h2>
          {activity}
        </section>
      ) : null}
    </div>
  );
}

function Highlighted({ text }: { text: string }) {
  const parts = text.split(/(\[[^\]]+\]|\{\{[^}]+\}\})/g);
  return (
    <>
      {parts.map((part, index) =>
        part.startsWith("[") || part.startsWith("{{") ? (
          <mark key={index} className="rounded bg-warn-bg px-0.5 text-warn">{part}</mark>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

function sourceLinks(lead: LeadDetail): { href: string; label: string }[] {
  const links: { href: string; label: string }[] = [];
  for (const raw of lead.public_source_urls ?? []) {
    const href = safeHttpUrl(raw);
    if (href) links.push({ href, label: href.replace(/^https?:\/\//, "") });
  }
  const house = companiesHouseUrl(lead.companies_house_number);
  if (house) links.push({ href: house, label: "Companies House" });
  return links;
}

function SourceLink({ href }: { href: string }) {
  const safe = safeHttpUrl(href);
  if (!safe) return <p className="mt-1 text-xs text-muted">{href}</p>;
  return (
    <a className="mt-1 block text-xs text-copper underline-offset-2 hover:underline" href={safe} target="_blank" rel="noreferrer">
      {safe.replace(/^https?:\/\//, "")}
    </a>
  );
}

function ContactCard({
  contact,
  emailNote,
  locked,
  readOnly,
  interactive = true,
  showStaffNotes = false,
  onOptOut,
  onBadData,
}: {
  contact: Contact;
  emailNote: ContactNote | null;
  locked: boolean;
  readOnly: boolean;
  interactive?: boolean;
  showStaffNotes?: boolean;
  onOptOut?: () => Promise<unknown>;
  onBadData?: (reason: string, note: string | null) => Promise<unknown>;
}) {
  const [reason, setReason] = useState("bounced");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const seatEmail = locked ? null : visibleEmail(contact);
  const email = seatEmail ?? (showStaffNotes && !locked && !emailWithheldByFilter(contact) ? staffVerifiedEmail(contact) : null);
  const handsets = locked ? [] : labelledHandsets(contact);
  const profileUrl = locked ? null : safeLinkedInProfileUrl(contact.linkedin_url);
  const name = personName(contact.name);
  const title = typeof contact.job_title === "string" ? contact.job_title : null;

  async function run(label: string, action: () => Promise<unknown>) {
    setBusy(label);
    setProblem(null);
    setMessage(null);
    try {
      await action();
      setMessage(label === "opt-out" ? "Opt-out recorded." : "Bad data recorded.");
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "That was not recorded.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{name}</h3>
          <p className="text-sm text-muted">{[title, contact.persona].filter(Boolean).join(" · ")}</p>
        </div>
        {contact.opted_out ? <span className="rounded-full bg-danger-bg px-2 py-1 text-xs text-danger">Opted out</span> : null}
      </div>
      <dl className="mt-3 grid gap-2 text-sm">
        <div>
          <dt className="text-muted">Email</dt>
          <dd>
            {email ?? (locked ? "Hidden because the lead has expired." : emailHiddenReason(contact))}
            {locked ? null : <ContactNoteLine note={emailNote} />}
            {showStaffNotes && contact.email_status ? <span className="mt-1 block text-muted">Verification · {contact.email_status}</span> : null}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Phone</dt>
          <dd>
            {locked ? (
              "Hidden because the lead has expired."
            ) : handsets.length > 0 ? (
              <ul className="grid gap-1">
                {handsets.map((item) => (
                  <li key={`${item.label}-${item.text}`}>{item.label} · {item.text}</li>
                ))}
              </ul>
            ) : (
              phoneHiddenReason(contact) ?? "No direct line to show."
            )}
          </dd>
        </div>
        <div>
          <dt className="text-muted">LinkedIn</dt>
          <dd>
            {profileUrl ? (
              <a className="btn btn-secondary" href={profileUrl} target="_blank" rel="noreferrer">
                Open profile
              </a>
            ) : (
              <button type="button" className="btn btn-secondary text-muted" disabled>
                No LinkedIn link
              </button>
            )}
            </dd>
        </div>
      </dl>
      <LinkedInBackground value={contact.linkedin_context} showStaff={showStaffNotes} />
      {interactive && onOptOut && onBadData && !contact.opted_out && contact.person_id ? (
        <div className="mt-4 grid gap-3 border-t border-line pt-3">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              disabled={readOnly || busy !== null}
              onClick={() => {
                if (window.confirm(`Record an opt-out for ${name}? This stops further contact.`)) {
                  void run("opt-out", onOptOut);
                }
              }}
            >
              Record opt-out
            </Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
            <Field label="Bad data">
              <select className="select" value={reason} onChange={(event) => setReason(event.target.value)}>
                {REASON_OPTIONS.bad_data.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </Field>
            <Button
              variant="secondary"
              disabled={readOnly || busy !== null}
              onClick={() => void run("bad-data", () => onBadData(reason, note.trim() || null))}
            >
              Report bad data
            </Button>
          </div>
          {reason === "bounced" ? (
            <p className="text-xs text-muted">Bounced suppresses that email address.</p>
          ) : null}
          <input
            className="input"
            placeholder="Optional note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      ) : null}
      {message ? <p className="mt-2 text-sm text-pine">{message}</p> : null}
      {problem ? <p className="mt-2 text-sm text-danger">{problem}</p> : null}
    </article>
  );
}

function DraftCard({
  draft,
  lead,
  readOnly,
  interactive = true,
  onFeedback,
  onMarkSent,
}: {
  draft: DraftView;
  lead: LeadDetail;
  readOnly: boolean;
  interactive?: boolean;
  onFeedback?: (payload: {
    rating: number | null;
    thumbs: "up" | "down" | null;
    categories: string[];
    comment: string | null;
    suggestedRewrite: string | null;
    applyAsPreference: boolean;
    preferenceText: string | null;
  }) => Promise<boolean>;
  onMarkSent?: () => Promise<unknown>;
}) {
  const contact = contactById(lead, draft.personId);
  const email = contact ? visibleEmail(contact) : null;
  const prepared =
    draft.asset === "linkedin_connect"
      ? { text: fitLinkedInConnectNote(draft.body) }
      : draft.firstMessage
        ? ensureFirstMessageCompliance(draft.body)
        : { text: draft.body, appended: false };
  const [senderId, setSenderId] = useState<SenderId>("own_mailbox");
  const [sendMessage, setSendMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rating, setRating] = useState<number | null>(null);
  const [thumbs, setThumbs] = useState<"up" | "down" | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [rewrite, setRewrite] = useState("");
  const [remember, setRemember] = useState(false);
  const [preference, setPreference] = useState("");
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  async function copyText(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return false;
    }
  }

  async function openMailbox() {
    setBusy(true);
    setSendMessage(null);
    try {
      const sender = senderById(senderId);
      const result = await sender.prepare({
        to: email,
        subject: draft.subject || `Hello${lead.company_name ? ` — ${lead.company_name}` : ""}`,
        body: prepared.text,
        publishedLeadId: lead.published_lead_id,
        personId: draft.personId,
      });
      if (!result.ok) {
        setSendMessage(result.error);
        return;
      }
      if (result.href) window.location.href = result.href;
      const bits = [
        result.copied ? "Message copied." : "Clipboard was blocked. Select the message and copy it.",
        email ? (result.bodyInHref ? "Your mail app is opening with the message." : "The message is long, so your mail app opens with the subject only. Paste the body.") : "The address is hidden, so the mail app was left closed.",
      ];
      setSendMessage(bits.join(" "));
    } finally {
      setBusy(false);
    }
  }

  async function copyNote() {
    const copied = await copyText(prepared.text);
    setSendMessage(copied ? "Note copied. Paste it into LinkedIn yourself." : "Clipboard was blocked. Select the note and copy it.");
  }

  function toggleCategory(value: string) {
    setCategories((current) => (current.includes(value) ? current.filter((item) => item !== value) : [...current, value]));
  }

  async function saveFeedback() {
    if (!rating && !thumbs && categories.length === 0 && !comment.trim() && !rewrite.trim()) {
      setFeedbackMessage("Add a rating, a thumbs vote, a category, or a comment.");
      return;
    }
    if (remember && !preference.trim() && !comment.trim()) {
      setFeedbackMessage("Write the preference you want remembered.");
      return;
    }
    if (!onFeedback) return;
    setBusy(true);
    setFeedbackMessage(null);
    try {
      const review = await onFeedback({
        rating,
        thumbs,
        categories,
        comment: comment.trim() || null,
        suggestedRewrite: rewrite.trim() || null,
        applyAsPreference: remember,
        preferenceText: remember ? preference.trim() || comment.trim() || null : null,
      });
      setFeedbackMessage(review ? `Saved, and flagged for ${BRAND_NAME} staff to review.` : "Feedback saved.");
    } catch (err) {
      setFeedbackMessage(err instanceof Error ? err.message : "Feedback was not saved.");
    } finally {
      setBusy(false);
    }
  }

  const staffReview = categories.some((category) => STAFF_REVIEW_CATEGORIES.has(category));

  return (
    <article className="card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">
          {draft.title}
          {draft.personName ? <span className="font-normal text-muted"> · {draft.personName}</span> : null}
        </h3>
        <span className="text-xs uppercase tracking-wide text-muted">{draft.channel}</span>
      </div>
      {draft.subject ? <p className="mt-3 text-sm"><span className="text-muted">Subject · </span>{draft.subject}</p> : null}
      <pre className="mt-3 whitespace-pre-wrap rounded-xl bg-paper p-3 font-sans text-sm"><Highlighted text={prepared.text} /></pre>
      {draft.asset === "linkedin_connect" ? (
        <p className="mt-2 text-xs text-muted">{prepared.text.length}/300</p>
      ) : null}
      <Button className="mt-3" variant="secondary" onClick={() => void copyNote()}>Copy</Button>
      {interactive ? (
      <>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {draft.channel === "email" ? (
          <>
            <label className="text-sm text-muted">
              Sender
              <select
                className="select ml-2 w-auto"
                value={senderId}
                onChange={(event) => setSenderId(event.target.value as SenderId)}
              >
                {listSenders().map((sender) => (
                  <option key={sender.id} value={sender.id}>
                    {sender.label}
                  </option>
                ))}
              </select>
            </label>
            <Button disabled={busy} onClick={() => void openMailbox()}>
              {senderId === "own_mailbox" ? "Copy and open in my mailbox" : "Try mock sender"}
            </Button>
          </>
        ) : null}
        {draft.channel === "linkedin" ? (
          <Button disabled={busy} onClick={() => void copyNote()}>
            Copy note
          </Button>
        ) : null}
        {draft.channel === "call" || draft.channel === "note" ? (
          <Button variant="secondary" onClick={() => void copyNote()}>
            Copy
          </Button>
        ) : null}
        {onMarkSent ? (
          <Button
            variant="secondary"
            disabled={readOnly || busy || Boolean(sentAt)}
            onClick={() => {
              setBusy(true);
              setSendError(null);
              void onMarkSent()
                .then((result) => {
                  const at = result && typeof result === "object" && "sent_at" in result && typeof result.sent_at === "string"
                    ? result.sent_at
                    : new Date().toISOString();
                  setSentAt(at);
                  setSendMessage("Marked as sent.");
                })
                .catch((err: unknown) => setSendError(err instanceof Error ? err.message : "The outcome was not recorded."))
                .finally(() => setBusy(false));
            }}
          >
            {sentAt ? `Sent · ${formatWhen(sentAt)}` : busy ? "Recording…" : "Mark sent"}
          </Button>
        ) : null}
      </div>
      {sendMessage ? <div className="mt-2"><Notice tone="good">{sendMessage}</Notice></div> : null}
      {sendError ? <div className="mt-2"><Notice tone="danger">{sendError}</Notice></div> : null}

      <div className="mt-4 grid gap-3 border-t border-line pt-3">
        <p className="text-sm font-semibold">Draft feedback</p>
        <div className="flex flex-wrap gap-2">
          <Button variant={thumbs === "up" ? "primary" : "secondary"} onClick={() => setThumbs(thumbs === "up" ? null : "up")}>
            Thumbs up
          </Button>
          <Button variant={thumbs === "down" ? "primary" : "secondary"} onClick={() => setThumbs(thumbs === "down" ? null : "down")}>
            Thumbs down
          </Button>
          {[1, 2, 3, 4, 5].map((score) => (
            <button
              key={score}
              className={cx("btn", rating === score ? "btn-primary" : "btn-secondary")}
              onClick={() => setRating(rating === score ? null : score)}
              aria-label={`Rating ${score}`}
            >
              {score}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {FEEDBACK_CATEGORIES.map((category) => (
            <button
              key={category.value}
              className={cx("btn", categories.includes(category.value) ? "btn-primary" : "btn-secondary")}
              onClick={() => toggleCategory(category.value)}
              aria-pressed={categories.includes(category.value)}
            >
              {category.label}
            </button>
          ))}
        </div>
        {staffReview ? <p className="text-xs text-warn">Inaccurate, compliance, and wrong-contact notes are flagged for staff.</p> : null}
        <textarea className="textarea" placeholder="Comment" value={comment} onChange={(event) => setComment(event.target.value)} />
        <textarea className="textarea" placeholder="Suggested rewrite, optional" value={rewrite} onChange={(event) => setRewrite(event.target.value)} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          Remember this as a preference
        </label>
        {remember ? (
          <input
            className="input"
            placeholder="Preference text, if it differs from the comment"
            value={preference}
            onChange={(event) => setPreference(event.target.value)}
          />
        ) : null}
        <Button variant="secondary" disabled={readOnly || busy} onClick={() => void saveFeedback()}>
          Save feedback
        </Button>
        {feedbackMessage ? <p className="text-sm">{feedbackMessage}</p> : null}
      </div>
      </>
      ) : null}
    </article>
  );
}

function OutcomePanel({
  state,
  locked,
  readOnly,
  contacts,
  reasonLoad,
  onRecord,
}: {
  state: string;
  locked: boolean;
  readOnly: boolean;
  contacts: Contact[];
  reasonLoad: FeedbackReasonLoad | null;
  onRecord: (input: {
    event: OutcomeEvent;
    reasonCode?: string | null;
    note?: string | null;
    dealValueGbp?: number | null;
    occurredAt?: string | null;
    personId?: string | null;
    followUpAt?: string | null;
  }) => Promise<unknown>;
}) {
  const actions = outcomeActionsFor(state, locked);
  const [event, setEvent] = useState<OutcomeEvent | null>(actions[0]?.id ?? null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [value, setValue] = useState("");
  const [when, setWhen] = useState("");
  const [personId, setPersonId] = useState(contacts[0]?.person_id ?? "");
  const [followUp, setFollowUp] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const reasons =
    event === "rejected" || event === "lost"
      ? pickerReasons(reasonLoad, event, REASON_OPTIONS[event] ?? [])
      : event
        ? REASON_OPTIONS[event]
        : undefined;
  const reasonsPending = (event === "rejected" || event === "lost") && reasonLoad === null;

  async function submit() {
    if (!event) return;
    if (value.trim() && (Number.isNaN(Number(value)) || Number(value) < 0)) {
      setMessage("Deal value needs to be a number, zero or more.");
      return;
    }
    if (reasons && !reason) {
      setMessage("Choose a reason.");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await onRecord({
        event,
        reasonCode: reason || null,
        note: note.trim() || null,
        dealValueGbp: value.trim() ? Number(value) : null,
        occurredAt: when ? new Date(when).toISOString() : null,
        personId: personId || null,
        followUpAt: followUp ? `${followUp}T12:00:00.000Z` : null,
      });
      setMessage(followUp ? "Outcome recorded, with a follow-up." : "Outcome recorded.");
      setFollowUp("");
      setNote("");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "The outcome was not recorded.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-4">
      <h2 className="font-serif text-2xl">Outcomes</h2>
      {actions.length === 0 ? (
        <p className="mt-2 text-sm text-muted">Stage changes are closed. Opt-out and bad data stay available on each contact.</p>
      ) : (
        <div className="mt-3 grid gap-3">
          <div className="flex flex-wrap gap-2">
            {actions.map((action) => (
              <button
                key={action.id}
                className={cx("btn", event === action.id ? "btn-primary" : "btn-secondary")}
                onClick={() => {
                  setEvent(action.id);
                  setReason("");
                  setMessage(null);
                }}
              >
                {action.label}
              </button>
            ))}
          </div>
          {event ? <p className="text-sm text-muted">{actions.find((action) => action.id === event)?.hint}</p> : null}
          {reasons ? (
            <Field label="Reason">
              <select className="select" value={reason} onChange={(event) => setReason(event.target.value)}>
                <option value="">Choose a reason</option>
                {reasons.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          {event === "sale_done" ? (
            <Field label="Deal value (GBP)">
              <input className="input" inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} />
            </Field>
          ) : null}
          {contacts.length > 0 ? (
            <Field label="Contact, if this is about one person">
              <select className="select" value={personId} onChange={(event) => setPersonId(event.target.value)}>
                <option value="">Whole lead</option>
                {contacts.map((contact) => (
                  <option key={contact.person_id} value={contact.person_id}>
                    {personName(contact.name)}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Field label="Follow up on" hint="Optional. Saves a follow-up task on this lead.">
            <input className="input" type="date" value={followUp} onChange={(event) => setFollowUp(event.target.value)} />
          </Field>
          <Field label="When" hint="Leave blank to use now.">
            <input className="input" type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} />
          </Field>
          <Field label="Note">
            <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} />
          </Field>
          <Button disabled={readOnly || busy || !event || reasonsPending} onClick={() => void submit()}>
            {busy ? "Recording…" : "Record outcome"}
          </Button>
          {value && Number.isNaN(Number(value)) ? <p className="text-sm text-danger">Deal value needs to be a number.</p> : null}
          {message ? <p className="text-sm">{message}</p> : null}
          {value && !Number.isNaN(Number(value)) && event === "sale_done" ? (
            <p className="text-xs text-muted">Will record {formatGbp(Number(value))}.</p>
          ) : null}
        </div>
      )}
    </section>
  );
}

function SeatPanel({
  tasks,
  readOnly,
  onAddTask,
  onToggleTask,
  onSnooze,
}: {
  tasks: BdmTask[];
  readOnly: boolean;
  onAddTask: (title: string, dueOn: string | null) => Promise<void>;
  onToggleTask: (taskId: string, done: boolean) => Promise<void>;
  onSnooze: (taskId: string, until: string) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="card p-4">
      <h2 className="font-serif text-2xl">Tasks</h2>
      <p className="mt-1 text-sm text-muted">Saved to your account. A read-only act-as session cannot change them.</p>
      <form
        className="mt-3 flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!title.trim()) return;
          setError(null);
          void onAddTask(title.trim(), due || null).then(() => {
            setTitle("");
            setDue("");
          }).catch((err: unknown) => setError(err instanceof Error ? err.message : "The task was not saved."));
        }}
      >
        <input className="input min-w-40 flex-1" placeholder="Task" value={title} onChange={(event) => setTitle(event.target.value)} />
        <input className="input w-auto" type="date" value={due} onChange={(event) => setDue(event.target.value)} />
        <Button type="submit" disabled={readOnly}>Add task</Button>
      </form>
      {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
      <ul className="mt-3 grid gap-2">
        {tasks.map((task) => (
          <li key={task.task_id} className="flex flex-wrap items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={task.status === "done"}
              disabled={readOnly || !task.can_edit}
              onChange={(event) => void onToggleTask(task.task_id, event.target.checked).catch((err: unknown) => setError(err instanceof Error ? err.message : "The task was not updated."))}
              aria-label={`Done: ${task.title}`}
            />
            <span className={task.status === "done" ? "text-muted line-through" : ""}>
              {task.title}
              {task.effective_due_at ? <span className="text-muted"> · due {task.effective_due_at.slice(0, 10)}</span> : null}
              {task.status === "snoozed" ? <span className="text-muted"> · snoozed</span> : null}
            </span>
            {task.status !== "done" && task.can_edit ? (
              <button
                type="button"
                className="btn btn-ghost px-2 text-xs"
                disabled={readOnly}
                onClick={() => {
                  const next = new Date();
                  next.setUTCDate(next.getUTCDate() + 1);
                  const day = next.toISOString().slice(0, 10);
                  void onSnooze(task.task_id, day).catch((err: unknown) => setError(err instanceof Error ? err.message : "The task was not snoozed."));
                }}
              >
                Snooze
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
