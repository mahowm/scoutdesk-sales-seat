import { formatGbp } from "../format";
import { labelledHandsets } from "./phones";
import { asText, visibleEmail } from "./present";
import type { Contact, LeadDetail } from "./types";
import type { GlanceCounts } from "../admin/bdm-lead";
import { safeLinkedInProfileUrl } from "../compliance";

export function textList(value: unknown): string[] {
  if (typeof value === "string" && value.trim()) return [value.trim()];
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const direct = asText(item);
    if (direct) return [direct];
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const nested = asText(row.text) ?? asText(row.point) ?? asText(row.summary);
    return nested ? [nested] : [];
  });
}

function recordsFrom(value: unknown): Record<string, unknown>[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item));
  if (typeof value === "object") return [value as Record<string, unknown>];
  return [];
}

function pick(sources: Record<string, unknown>[], keys: string[]): string | null {
  for (const source of sources) {
    for (const key of keys) {
      const value = source[key];
      if (typeof value === "number" && /value|amount/i.test(key)) return formatGbp(value);
      const text = asText(value);
      if (text) return text;
    }
  }
  return null;
}

export type ContractLine = { label: string; value: string };

/** Buyer, value, start, duration and location, only when those fields are present. */
export function contractLines(lead: LeadDetail): ContractLine[] {
  const card = lead.company_card && typeof lead.company_card === "object" && !Array.isArray(lead.company_card)
    ? [lead.company_card as Record<string, unknown>]
    : [];
  const signals = [
    ...recordsFrom(lead.pack?.signals),
    ...recordsFrom(card[0]?.signals),
    ...recordsFrom(card[0]?.procurement_award),
  ];
  const sources = [...card, ...signals];
  const lines: ContractLine[] = [];
  const buyer = pick(sources, ["buyer", "buyer_name", "contracting_authority"]);
  const value = pick(sources, ["value", "contract_value", "award_value", "amount"]);
  const start = pick(sources, ["start_date", "contract_start", "starts_on"]);
  const duration = pick(sources, ["duration", "contract_duration"]);
  const location = pick(sources, ["location", "place"]);
  if (buyer) lines.push({ label: "Buyer", value: buyer });
  if (value) lines.push({ label: "Value", value });
  if (start) lines.push({ label: "Start", value: start });
  if (duration) lines.push({ label: "Duration", value: duration });
  if (location) lines.push({ label: "Location", value: location });
  return lines;
}

export function rankedContacts(lead: LeadDetail): Contact[] {
  return [...(lead.contacts ?? [])]
    .filter((contact) => !contact.opted_out)
    .sort((left, right) => (left.rank ?? 999) - (right.rank ?? 999));
}

/** Counts for the open lead, from the cards already loaded. A locked lead keeps names only. */
export function glanceFromLoadedLead(lead: LeadDetail): GlanceCounts {
  const people = rankedContacts(lead);
  if (lead.locked) {
    return { decisionMakers: people.length, linkedin: 0, verifiedEmails: 0, callableMobiles: 0, switchboards: 0, withheldPhones: 0 };
  }
  const permitted = lead.email_permitted !== false;
  let linkedin = 0;
  let verifiedEmails = 0;
  let callableMobiles = 0;
  let switchboards = 0;
  let withheldPhones = 0;
  for (const contact of people) {
    if (safeLinkedInProfileUrl(contact.linkedin_url)) linkedin += 1;
    if (visibleEmail(permitted, contact)) verifiedEmails += 1;
    for (const handset of labelledHandsets(contact)) {
      if (handset.text === "Withheld") withheldPhones += 1;
      else if (handset.label === "Office switchboard") switchboards += 1;
      else callableMobiles += 1;
    }
  }
  return { decisionMakers: people.length, linkedin, verifiedEmails, callableMobiles, switchboards, withheldPhones };
}

export function glanceForBrief(lead: LeadDetail, rowCounts: GlanceCounts): GlanceCounts {
  const derived = glanceFromLoadedLead(lead);
  const merged = { ...derived };
  (Object.keys(rowCounts) as (keyof GlanceCounts)[]).forEach((key) => {
    if (rowCounts[key] != null) merged[key] = rowCounts[key];
  });
  return merged;
}
