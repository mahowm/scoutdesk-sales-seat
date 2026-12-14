import { findPlaceholders } from "../compliance";
import { directLine, directLineNote } from "./phones";
import type { AssetBundle, Contact, LeadDetail, LeadSummary } from "@/lib/sales/types";

export const OPEN_STAGES = ["published", "accepted", "in_outreach", "meeting_arranged"] as const;

export const ALL_STAGES = [
  "published",
  "accepted",
  "in_outreach",
  "meeting_arranged",
  "won",
  "lost",
  "rejected",
  "expired",
] as const;

const VERIFIED_EMAIL = new Set(["provider_verified", "published"]);

export type AllocationTone = "calm" | "watch" | "urgent" | "closed";

/**
 * Warnings use days remaining: 80 days or fewer is a watch, 60 days or fewer is urgent.
 */
export function allocationTone(
  daysLeft: number | null | undefined,
  released = false,
): AllocationTone {
  if (released) return "closed";
  if (daysLeft == null) return "calm";
  if (daysLeft <= 0) return "closed";
  if (daysLeft <= 60) return "urgent";
  if (daysLeft <= 80) return "watch";
  return "calm";
}

export function allocationLabel(
  daysLeft: number | null | undefined,
  released = false,
): string {
  if (released) return "Allocation released";
  if (daysLeft == null) return "No expiry set";
  if (daysLeft <= 0) return "Allocation ended";
  if (daysLeft === 1) return "1 day left";
  return `${daysLeft} days left`;
}

export function allocationHint(tone: AllocationTone): string | null {
  if (tone === "watch") return "80-day warning";
  if (tone === "urgent") return "60-day warning";
  if (tone === "closed") return "Window closed";
  return null;
}

type ChannelContact = {
  email?: string | null;
  email_status?: string | null;
  email_withheld_reason?: string | null;
  phone?: unknown;
  phones?: unknown;
  phone_status?: string | null;
  phone_type?: string | null;
  phone_kind?: string | null;
  is_switchboard?: boolean | null;
  opted_out?: boolean | null;
};

/**
 * The address the engine returned for a verified contact. Since 0189 the engine
 * keeps an address back only when the lead's company filter says so
 * (`email_withheld_reason`), so `email_permitted = false` no longer hides it.
 */
export function visibleEmail(contact: ChannelContact): string | null {
  if (contact.opted_out) return null;
  const email = contact.email?.trim();
  if (!email) return null;
  if (!VERIFIED_EMAIL.has(contact.email_status ?? "")) return null;
  return email;
}

export function visiblePhone(contact: ChannelContact): string | null {
  return directLine(contact);
}

/** A verified address from a contact point. Does not apply the company-type email gate. */
export function staffVerifiedEmail(contact: ChannelContact): string | null {
  if (contact.opted_out) return null;
  const email = contact.email?.trim();
  if (!email) return null;
  const status = contact.email_status ?? "";
  if (/unverified|not_verified|withheld/i.test(status)) return null;
  if (/verified|published|clear/i.test(status)) return email;
  return null;
}

/** True when the lead's company filter holds the address back (individual or unknown company type). */
export function emailWithheldByFilter(contact: Pick<ChannelContact, "email_withheld_reason">): boolean {
  return contact.email_withheld_reason === "not_corporate_subscriber" || contact.email_withheld_reason === "company_type_unknown";
}

export function emailHiddenReason(contact: ChannelContact): string | null {
  if (visibleEmail(contact)) return null;
  if (contact.opted_out) return "Opted out. The address stays hidden.";
  if (contact.email_withheld_reason === "not_verified" || contact.email_status === "unverified") {
    return "Email stays hidden until it is verified.";
  }
  if (contact.email_withheld_reason === "not_corporate_subscriber") {
    return "Email held back: this is a partnership or sole trader, and emails here go to limited companies only.";
  }
  if (contact.email_withheld_reason === "company_type_unknown") {
    return "Email held back until we have confirmed what type of company this is.";
  }
  if (contact.email_withheld_reason === "opted_out_or_suppressed" || contact.email_status === "opted_out") {
    return "Email stays hidden because the address is suppressed.";
  }
  if (!contact.email && (contact.email_status === "none" || !contact.email_status)) {
    return "No email on file.";
  }
  return "Email stays hidden.";
}

export function phoneHiddenReason(contact: ChannelContact): string | null {
  return directLineNote(contact);
}

export function asText(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

export function personName(value: unknown): string {
  const direct = asText(value);
  if (direct) return direct;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const full = asText(record.full_name) ?? asText(record.name);
    if (full) return full;
    const parts = [asText(record.first_name), asText(record.last_name)].filter(
      (part): part is string => Boolean(part),
    );
    if (parts.length) return parts.join(" ");
  }
  return "Unnamed contact";
}

export type Signal = { text: string; source?: string };

function pushSignal(out: Signal[], value: unknown) {
  const text = asText(value);
  if (text) {
    out.push({ text });
    return;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const record = value as Record<string, unknown>;
  const body =
    asText(record.text) ??
    asText(record.point) ??
    asText(record.summary) ??
    asText(record.headline) ??
    asText(record.signal);
  if (!body) return;
  const source = asText(record.source) ?? asText(record.source_url) ?? asText(record.url) ?? undefined;
  out.push({ text: body, source });
}

function pushMany(out: Signal[], value: unknown) {
  if (Array.isArray(value)) {
    for (const item of value) pushSignal(out, item);
    return;
  }
  pushSignal(out, value);
}

export function collectSignals(lead: LeadDetail): Signal[] {
  const out: Signal[] = [];
  pushMany(out, lead.why_now);
  pushMany(out, lead.talking_points);
  if (lead.company_card && typeof lead.company_card === "object" && !Array.isArray(lead.company_card)) {
    const card = lead.company_card as Record<string, unknown>;
    pushMany(out, card.signals);
    pushMany(out, card.signal);
  }
  if (lead.pack && typeof lead.pack === "object") {
    const pack = lead.pack as { signals?: unknown };
    pushMany(out, pack.signals);
  }
  const seen = new Set<string>();
  return out.filter((signal) => {
    const key = `${signal.text}|${signal.source ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function companyFacts(card: unknown): { label: string; value: string }[] {
  if (!card || typeof card !== "object" || Array.isArray(card)) return [];
  return Object.entries(card as Record<string, unknown>)
    .filter(([key, value]) => {
      if (/phone|switch|mobile|landline|masked|\btel\b/i.test(key)) return false;
      const text = asText(value);
      if (!text) return false;
      if (/withheld|not_checked|\*/i.test(text)) return false;
      return true;
    })
    .map(([key, value]) => ({ label: key.replaceAll("_", " "), value: asText(value) as string }));
}

/** No industry or service name is on the lead or client record the page already has. */
export const WHY_THIS_MATTERS = "Why this matters for you";

export function companySummary(card: unknown): string | null {
  return asText(card);
}

export type DraftView = {
  id: string;
  asset: "email" | "linkedin_connect" | "linkedin_followup" | "phone_card" | "overall";
  channel: "email" | "linkedin" | "call" | "note";
  title: string;
  subject: string | null;
  body: string;
  personId: string | null;
  personName: string | null;
  firstMessage: boolean;
  overLimit: boolean;
};

function draftFromBundle(
  bundle: AssetBundle | null | undefined,
  personId: string | null,
  personName: string | null,
  prefix: string,
): DraftView[] {
  if (!bundle) return [];
  const drafts: DraftView[] = [];
  const emailBody = asText(bundle.email_body_plaintext);
  const emailSubject = asText(bundle.email_subject);
  if (emailBody || emailSubject) {
    drafts.push({
      id: `${prefix}:email`,
      asset: "email",
      channel: "email",
      title: "Email",
      subject: emailSubject,
      body: emailBody ?? "",
      personId,
      personName,
      firstMessage: true,
      overLimit: false,
    });
  }
  const connect = asText(bundle.linkedin_connect_note);
  if (connect) {
    drafts.push({
      id: `${prefix}:linkedin_connect`,
      asset: "linkedin_connect",
      channel: "linkedin",
      title: "LinkedIn note",
      subject: null,
      body: connect,
      personId,
      personName,
      firstMessage: true,
      overLimit: Boolean(bundle.linkedin_connect_note_over_300) || connect.length > 300,
    });
  }
  const follow = asText(bundle.linkedin_followup_msg);
  if (follow) {
    drafts.push({
      id: `${prefix}:linkedin_followup`,
      asset: "linkedin_followup",
      channel: "linkedin",
      title: "LinkedIn follow-up",
      subject: null,
      body: follow,
      personId,
      personName,
      firstMessage: false,
      overLimit: false,
    });
  }
  const call = asText(bundle.phone_briefing_card);
  if (call) {
    drafts.push({
      id: `${prefix}:phone`,
      asset: "phone_card",
      channel: "call",
      title: "Call brief",
      subject: null,
      body: call,
      personId,
      personName,
      firstMessage: false,
      overLimit: false,
    });
  }
  return drafts;
}

export function collectDrafts(lead: LeadDetail): DraftView[] {
  if (lead.locked) return [];
  const drafts: DraftView[] = [];
  for (const contact of lead.contacts ?? []) {
    const name = personName(contact.name);
    drafts.push(
      ...draftFromBundle(contact.assets, contact.person_id ?? null, name, contact.person_id ?? name),
    );
  }
  const companyAssets = lead.pack?.company_assets ?? [];
  companyAssets.forEach((bundle, index) => {
    drafts.push(...draftFromBundle(bundle, null, null, `company-${index}`));
  });
  if (!drafts.some((draft) => draft.channel === "email" || draft.channel === "note")) {
    const suggested = asText(lead.suggested_message);
    if (suggested) {
      drafts.push({
        id: "suggested",
        asset: "overall",
        channel: "note",
        title: "Suggested message",
        subject: null,
        body: suggested,
        personId: null,
        personName: null,
        firstMessage: true,
        overLimit: false,
      });
    }
  }
  return drafts;
}

export function unfilledPlaceholders(lead: LeadDetail, drafts: DraftView[]): string[] {
  const fromSender = (lead.sender?.unfilled_placeholders ?? []).filter(
    (item): item is string => typeof item === "string" && item.trim().length > 0,
  );
  const fromDrafts = drafts.flatMap((draft) => findPlaceholders(`${draft.subject ?? ""}\n${draft.body}`));
  return [...new Set([...fromSender, ...fromDrafts])];
}

export type QueuePerson = {
  personId: string;
  name: string;
  jobTitle: string | null;
  company: string;
  publishedLeadId: string;
  leadState: string;
  daysLeft: number | null;
  note: string;
  overLimit: boolean;
  profileUrl: string | null;
};

export function queueCandidates(leads: LeadSummary[], details: LeadDetail[]): QueuePerson[] {
  const byId = new Map(details.map((lead) => [lead.published_lead_id, lead]));
  const people: QueuePerson[] = [];
  const ranked = [...leads].sort((a, b) => {
    const left = a.allocation_days_left ?? 9999;
    const right = b.allocation_days_left ?? 9999;
    return left - right;
  });
  for (const summary of ranked) {
    const detail = byId.get(summary.published_lead_id);
    if (!detail || detail.locked) continue;
    for (const contact of detail.contacts ?? []) {
      if (!contact.person_id || contact.opted_out || contact.locked) continue;
      const note = asText(contact.assets?.linkedin_connect_note);
      if (!note) continue;
      people.push({
        personId: contact.person_id,
        name: personName(contact.name),
        jobTitle: asText(contact.job_title),
        company: summary.company_name ?? detail.company_name ?? "Company",
        publishedLeadId: summary.published_lead_id,
        leadState: detail.lead_state ?? summary.lead_state,
        daysLeft: summary.allocation_days_left,
        note,
        overLimit: Boolean(contact.assets?.linkedin_connect_note_over_300) || note.length > 300,
        profileUrl: asText(contact.linkedin_url),
      });
    }
  }
  return people;
}

export function isOpenLead(lead: { lead_state?: string | null; locked?: boolean }): boolean {
  if (lead.locked) return false;
  return (OPEN_STAGES as readonly string[]).includes(lead.lead_state ?? "");
}

export function contactById(lead: LeadDetail, personId: string | null): Contact | null {
  if (!personId) return null;
  return (lead.contacts ?? []).find((contact) => contact.person_id === personId) ?? null;
}
