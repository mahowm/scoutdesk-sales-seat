import { asText } from "./present";
import type { LeadDetail } from "./types";

/**
 * Migration 0189: the engine finds and enriches. Company kind, status and
 * emailing notes arrive as facts on the lead, with warnings. They never hide
 * a lead. A lead pipeline can narrow them through its own company filter.
 */

export type WarningLevel = "warning" | "info";
export type WarningTone = "warn" | "muted";

export type LeadWarning = {
  code: string;
  level: WarningLevel;
  message: string;
};

export type SubscriberClass = "corporate" | "individual" | "unknown";

export type CompanyFacts = {
  entityType: string | null;
  entityLabel: string | null;
  subscriberClass: SubscriberClass;
  contactNote: string | null;
  companyStatus: string | null;
  statusClass: string | null;
  chRegistered: boolean | null;
  warnings: LeadWarning[];
};

export type WarningBadge = {
  code: string;
  label: string;
  title: string;
  level: WarningLevel;
  tone: WarningTone;
};

export type ContactNote = {
  text: string;
  tone: "warn" | "muted" | "plain";
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function parseWarnings(value: unknown): LeadWarning[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: LeadWarning[] = [];
  for (const item of value) {
    const row = record(item);
    if (!row) continue;
    const code = asText(row.code);
    const message = asText(row.message);
    if (!code || !message || seen.has(code)) continue;
    seen.add(code);
    out.push({ code, level: row.level === "warning" ? "warning" : "info", message });
  }
  return out;
}

/** The company facts the engine sends, or null when there are none. */
export function parseCompanyFacts(value: unknown): CompanyFacts | null {
  const row = record(value);
  if (!row) return null;
  const subscriber = row.subscriber_class === "corporate" || row.subscriber_class === "individual" ? row.subscriber_class : "unknown";
  return {
    entityType: asText(row.entity_type),
    entityLabel: asText(row.entity_label),
    subscriberClass: subscriber,
    contactNote: asText(row.contact_note),
    companyStatus: asText(row.company_status),
    statusClass: asText(row.company_status_class),
    chRegistered: typeof row.ch_registered === "boolean" ? row.ch_registered : null,
    warnings: parseWarnings(row.warnings),
  };
}

/**
 * The facts for a lead. The live view carries `company_facts`, computed when the
 * page loads. The published `company_card.company_facts` was stored at publish
 * time, so it is only the fallback.
 */
export function leadCompanyFacts(lead: Pick<LeadDetail, "company_facts" | "company_card">): CompanyFacts | null {
  const live = parseCompanyFacts(lead.company_facts);
  if (live) return live;
  const card = record(lead.company_card);
  return parseCompanyFacts(card?.company_facts);
}

/** Warnings from `lead_warnings`, else from the facts, else from the stored card. */
export function leadWarnings(lead: Pick<LeadDetail, "company_facts" | "company_card" | "lead_warnings">): LeadWarning[] {
  if (Array.isArray(lead.lead_warnings)) return parseWarnings(lead.lead_warnings);
  return leadCompanyFacts(lead)?.warnings ?? [];
}

const SHORT_LABEL: Record<string, string> = {
  pecr_individual_subscriber: "Emailing needs consent",
  pecr_subscriber_unknown: "Company type not confirmed",
};

/** Amber for a warning, grey for information. Unknown levels are grey. */
export function warningTone(level: string | null | undefined): WarningTone {
  return level === "warning" ? "warn" : "muted";
}

export function warningBadges(lead: Pick<LeadDetail, "company_facts" | "company_card" | "lead_warnings">): WarningBadge[] {
  return leadWarnings(lead).map((warning) => ({
    code: warning.code,
    label: SHORT_LABEL[warning.code] ?? warning.message,
    title: warning.message,
    level: warning.level,
    tone: warningTone(warning.level),
  }));
}

const STATUS_LABEL: Record<string, string> = {
  active: "Active",
  dormant: "Dormant",
  dissolved: "Dissolved",
  insolvent: "Insolvent",
  strike_off_proposed: "Proposed for strike-off",
};

/** A plain company status, or null when the engine has not confirmed one. */
export function companyStatusLabel(facts: Pick<CompanyFacts, "statusClass" | "companyStatus"> | null): string | null {
  if (!facts) return null;
  const klass = facts.statusClass ?? "";
  if (STATUS_LABEL[klass]) return STATUS_LABEL[klass];
  if (klass === "other" && facts.companyStatus) {
    const words = facts.companyStatus.replace(/[_-]+/g, " ").trim().toLowerCase();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : null;
  }
  return null;
}

/** Rows for the company card: kind, status and Companies House registration. */
export function companyFactRows(facts: CompanyFacts | null): { label: string; value: string }[] {
  if (!facts) return [];
  const rows: { label: string; value: string }[] = [];
  if (facts.entityLabel && facts.entityLabel !== NOT_KNOWN) rows.push({ label: "Company type", value: facts.entityLabel });
  const status = companyStatusLabel(facts);
  if (status) rows.push({ label: "Company status", value: status });
  if (facts.chRegistered === false) rows.push({ label: "Companies House", value: "Not registered" });
  return rows;
}

/** The engine's label for a company type it could not work out. Not worth a row. */
export const NOT_KNOWN = "Not known";

const FALLBACK_INDIVIDUAL = "Emailing this company needs consent or a prior customer relationship";

/**
 * The note that sits next to the email. Corporate subscribers read plain,
 * individual subscribers (partnerships, sole traders) read amber, and an
 * unconfirmed type reads grey. `email_permitted = false` means an individual
 * subscriber, so it still shows the warning when the facts are missing.
 */
export function contactNote(lead: Pick<LeadDetail, "company_facts" | "company_card" | "email_permitted">): ContactNote | null {
  const facts = leadCompanyFacts(lead);
  if (facts?.contactNote) {
    const tone = facts.subscriberClass === "individual" ? "warn" : facts.subscriberClass === "unknown" ? "muted" : "plain";
    return { text: facts.contactNote, tone };
  }
  if (lead.email_permitted === false) return { text: FALLBACK_INDIVIDUAL, tone: "warn" };
  return null;
}
