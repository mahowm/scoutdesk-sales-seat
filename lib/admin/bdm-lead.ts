import { safeLinkedInProfileUrl } from "../compliance";
import { formatGbp } from "../format";
import { labelledHandsets } from "../sales/phones";
import { asText, personName, staffVerifiedEmail } from "../sales/present";
import type { AssetBundle, Contact, LeadDetail } from "../sales/types";

/**
 * Fields Andy's get_lead shows that admin_get_lead does not document.
 * Equivalents that do exist (contact_points, drafts, attributes.research,
 * signals, nearest_branch) are mapped. These are the ones with no source.
 */
export const ADMIN_LEAD_GAPS = [
  "company_card",
  "talking_points",
  "suggested_message",
  "email_permitted",
  "sender",
  "sender.unfilled_placeholders",
  "locked",
  "contact.email_withheld_reason",
] as const;

/** `emails` and `callable_phones` are not the BDM counts. The 0054 fields are. */

export type GlanceKey =
  | "decisionMakers"
  | "linkedin"
  | "verifiedEmails"
  | "callableMobiles"
  | "switchboards"
  | "withheldPhones";

export type GlanceCounts = Record<GlanceKey, number | null>;

export type LinkedInProfile = { name: string; url: string };

export type ContractFacts = {
  buyer: string | null;
  contract: string | null;
  value: string | null;
  startDate: string | null;
  duration: string | null;
  location: string | null;
  source: string | null;
};

export type BdmProjection = {
  lead: LeadDetail;
  gaps: string[];
  glance: GlanceCounts;
  profiles: LinkedInProfile[];
  contract: ContractFacts;
  topContact: { name: string; title: string | null } | null;
  warnings: string[];
};

const ASSET_KEYS = [
  "email_subject",
  "email_body_plaintext",
  "linkedin_connect_note",
  "linkedin_followup_msg",
  "phone_briefing_card",
  "linkedin_connect_note_over_300",
] as const;

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function text(value: unknown): string | null {
  return asText(value);
}

function firstText(source: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = text(source[key]);
    if (value) return value;
  }
  return null;
}

function firstNumber(source: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function bool(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  return null;
}

export function emptyGlance(): GlanceCounts {
  return {
    decisionMakers: null,
    linkedin: null,
    verifiedEmails: null,
    callableMobiles: null,
    switchboards: null,
    withheldPhones: null,
  };
}

export function glanceFromRow(row: Record<string, unknown>): { counts: GlanceCounts; filled: GlanceKey[] } {
  const counts = emptyGlance();
  const filled: GlanceKey[] = [];
  const people = firstNumber(row, ["decision_makers"]);
  if (people != null) {
    counts.decisionMakers = people;
    filled.push("decisionMakers");
  }
  const linkedin = firstNumber(row, ["linkedin_profiles"]);
  if (linkedin != null) {
    counts.linkedin = linkedin;
    filled.push("linkedin");
  }
  const emails = firstNumber(row, ["verified_emails"]);
  if (emails != null) {
    counts.verifiedEmails = emails;
    filled.push("verifiedEmails");
  }
  const mobiles = firstNumber(row, ["callable_mobiles"]);
  if (mobiles != null) {
    counts.callableMobiles = mobiles;
    filled.push("callableMobiles");
  }
  if (typeof row.office_switchboard === "boolean") {
    counts.switchboards = row.office_switchboard ? 1 : 0;
    filled.push("switchboards");
  }
  const withheld = firstNumber(row, ["withheld_phones"]);
  if (withheld != null) {
    counts.withheldPhones = withheld;
    filled.push("withheldPhones");
  }
  return { counts, filled };
}

export function mergeGlance(row: GlanceCounts, detail: GlanceCounts | null): GlanceCounts {
  if (!detail) return row;
  const merged = { ...detail };
  (Object.keys(row) as GlanceKey[]).forEach((key) => {
    if (row[key] != null) merged[key] = row[key];
  });
  return merged;
}

function verifiedStatus(status: string | null): boolean {
  if (!status) return false;
  if (/unverified|not_verified|withheld/i.test(status)) return false;
  return /verified|published|clear/i.test(status);
}

function isSwitchboardPoint(point: Record<string, unknown>): boolean {
  if (point.is_switchboard === true || point.switchboard === true) return true;
  const kind = ["kind", "type", "phone_type", "line_type"].map((key) => text(point[key]) ?? "").join(" ");
  return /switchboard/i.test(kind);
}

function isEmailPoint(point: Record<string, unknown>): boolean {
  const kind = text(point.kind) ?? text(point.type) ?? "";
  return /email/i.test(kind);
}

function isPhonePoint(point: Record<string, unknown>): boolean {
  if (isSwitchboardPoint(point)) return true;
  const kind = text(point.kind) ?? text(point.type) ?? "";
  return /phone|mobile|cell|landline/i.test(kind) || point.callable != null || point.value_withheld === true && point.tps_ctps_status != null;
}

function placeName(value: unknown): string | null {
  const direct = text(value);
  if (direct) return direct;
  const row = record(value);
  if (!row) return null;
  const name = firstText(row, ["name", "branch_name", "label"]);
  const postcode = text(row.postcode);
  if (name && postcode) return `${name}, ${postcode}`;
  return name || postcode;
}

function money(value: unknown): string | null {
  if (typeof value === "number") return formatGbp(value);
  return text(value);
}

export function contractFactsFrom(source: Record<string, unknown> | null, sourceUrl?: string | null): ContractFacts {
  const row = source ?? {};
  return {
    buyer: firstText(row, ["buyer", "buyer_name", "contracting_authority"]),
    contract: firstText(row, ["contract_title", "contract", "title", "name"]),
    value: money(row.value ?? row.award_value ?? row.contract_value ?? row.amount ?? null),
    startDate: firstText(row, ["start_date", "contract_start", "starts_on"]),
    duration: firstText(row, ["duration", "contract_duration"]),
    location: placeName(row.location ?? row.place ?? row.region ?? row.nearest_branch ?? null),
    source: sourceUrl ?? firstText(row, ["source_url", "url", "notice_url"]),
  };
}

function awardOf(signal: Record<string, unknown>): { award: Record<string, unknown>; source: string | null } | null {
  const payload = record(signal.payload);
  const award = record(signal.procurement_award) ?? record(payload?.procurement_award) ?? null;
  if (!award) return null;
  return { award, source: text(signal.source) ?? text(signal.source_url) ?? text(award.source_url) };
}

function fillBundle(target: AssetBundle, source: Record<string, unknown>) {
  for (const key of ASSET_KEYS) {
    if (target[key] == null && source[key] != null) {
      (target as Record<string, unknown>)[key] = source[key];
    }
  }
  const channel = text(source.channel) ?? text(source.asset) ?? text(source.kind);
  const body = text(source.body) ?? text(source.text) ?? text(source.plaintext);
  const subject = text(source.subject) ?? text(source.email_subject);
  if (!channel || !body) return;
  if (/email/i.test(channel)) {
    target.email_body_plaintext ??= body;
    if (subject) target.email_subject ??= subject;
  } else if (/follow/i.test(channel)) target.linkedin_followup_msg ??= body;
  else if (/linkedin|connect/i.test(channel)) target.linkedin_connect_note ??= body;
  else if (/phone|call/i.test(channel)) target.phone_briefing_card ??= body;
}

function bundleFromDraft(draft: Record<string, unknown>): AssetBundle | null {
  const bundle: AssetBundle = {};
  fillBundle(bundle, draft);
  for (const key of ["assets", "content", "draft"]) {
    const nested = record(draft[key]);
    if (nested) fillBundle(bundle, nested);
  }
  return Object.values(bundle).some((value) => value != null && value !== "") ? bundle : null;
}

function mapContacts(people: unknown[], assetsByPerson: Map<string, AssetBundle>): { contacts: Contact[]; emailReason: boolean; verifiedEmails: number } {
  let emailReason = false;
  let verifiedEmails = 0;
  const contacts: Contact[] = [];
  for (const item of people) {
    const person = record(item);
    if (!person) continue;
    const points = Array.isArray(person.contact_points) ? person.contact_points : [];
    const phones: Record<string, unknown>[] = [];
    let email: string | null = null;
    let emailStatus: string | null = null;
    for (const point of points) {
      const row = record(point);
      if (!row) continue;
      if (isEmailPoint(row)) {
        if (text(row.email_withheld_reason)) emailReason = true;
        const status = text(row.verification_status) ?? text(row.email_status);
        const value = row.value_withheld === true ? null : text(row.value);
        if (value && verifiedStatus(status)) verifiedEmails += 1;
        if (!email && value && verifiedStatus(status)) {
          email = value;
          emailStatus = status;
        } else if (!emailStatus && status) emailStatus = status;
        continue;
      }
      if (!isPhonePoint(row)) continue;
      const switchboard = isSwitchboardPoint(row);
      const withheld = row.value_withheld === true;
      phones.push({
        value: withheld ? undefined : row.value,
        value_withheld: withheld,
        callable: row.callable === true,
        is_switchboard: switchboard,
        kind: switchboard ? "switchboard" : text(row.kind) ?? text(row.type) ?? "phone",
        type: text(row.type) ?? text(row.phone_type),
        tps_ctps_status: text(row.tps_ctps_status) ?? (row.callable === true && !withheld ? "clear" : undefined),
      });
    }
    const personId = text(person.person_id);
    contacts.push({
      person_id: personId ?? undefined,
      name: person.name,
      job_title: text(person.job_title),
      persona: text(person.persona),
      rank: typeof person.rank === "number" ? person.rank : null,
      linkedin_url: text(person.linkedin_url),
      email,
      email_status: emailStatus,
      phones,
      assets: personId ? assetsByPerson.get(personId) ?? null : null,
      opted_out: person.opted_out === true,
    });
  }
  return { contacts, emailReason, verifiedEmails };
}

function glanceFromContacts(contacts: Contact[]): { glance: GlanceCounts; profiles: LinkedInProfile[] } {
  const profiles: LinkedInProfile[] = [];
  let verifiedEmails = 0;
  let callableMobiles = 0;
  let switchboards = 0;
  let withheldPhones = 0;
  for (const contact of contacts) {
    const url = safeLinkedInProfileUrl(contact.linkedin_url);
    if (url) profiles.push({ name: personName(contact.name), url });
    if (staffVerifiedEmail(contact)) verifiedEmails += 1;
    for (const handset of labelledHandsets(contact)) {
      if (handset.text === "Withheld") withheldPhones += 1;
      if (handset.label === "Office switchboard") switchboards += 1;
      else if (handset.text !== "Withheld") callableMobiles += 1;
    }
  }
  return {
    profiles,
    glance: {
      decisionMakers: contacts.length,
      linkedin: profiles.length,
      verifiedEmails,
      callableMobiles,
      switchboards,
      withheldPhones,
    },
  };
}

export function projectAdminLead(payload: Record<string, unknown>): BdmProjection {
  const leadRow = record(payload.lead) ?? {};
  const company = record(payload.company) ?? {};
  const attributes = record(leadRow.attributes) ?? {};
  const people = Array.isArray(payload.contacts) ? payload.contacts : [];
  const drafts = Array.isArray(payload.drafts) ? payload.drafts : [];
  const signals = Array.isArray(payload.signals) ? payload.signals : [];
  const published = Array.isArray(payload.published) ? payload.published : [];
  const publishedRow = record(published[0]);
  const gaps: string[] = [];

  const companyCard = leadRow.company_card ?? attributes.company_card ?? null;
  if (companyCard == null) gaps.push("company_card");
  const talking = leadRow.talking_points ?? attributes.talking_points ?? null;
  if (talking == null) gaps.push("talking_points");
  const suggested = leadRow.suggested_message ?? attributes.suggested_message ?? null;
  if (suggested == null) gaps.push("suggested_message");
  const emailPermittedRaw = bool(leadRow.email_permitted) ?? bool(company.email_permitted) ?? bool(publishedRow?.email_permitted);
  if (emailPermittedRaw == null) gaps.push("email_permitted");
  const sender = record(leadRow.sender) ?? record(payload.sender);
  if (!sender) gaps.push("sender");
  if (!sender || sender.unfilled_placeholders == null) gaps.push("sender.unfilled_placeholders");
  const lockedRaw = bool(leadRow.locked) ?? bool(payload.locked);
  if (lockedRaw == null) gaps.push("locked");

  const assetsByPerson = new Map<string, AssetBundle>();
  const companyAssets: AssetBundle[] = [];
  let anyDraft = false;
  for (const item of drafts) {
    const draft = record(item);
    if (!draft) continue;
    const bundle = bundleFromDraft(draft);
    if (!bundle) continue;
    anyDraft = true;
    const personId = text(draft.person_id);
    if (!personId) {
      companyAssets.push(bundle);
      continue;
    }
    const existing = assetsByPerson.get(personId) ?? {};
    fillBundle(existing, bundle as Record<string, unknown>);
    assetsByPerson.set(personId, existing);
  }
  if (!anyDraft) gaps.push("drafts");

  const mapped = mapContacts(people, assetsByPerson);
  if (!mapped.emailReason) gaps.push("contact.email_withheld_reason");

  const research = leadRow.why_now ?? attributes.why_now ?? attributes.research ?? null;
  if (research == null) gaps.push("why_now");

  const signalNotes: { text: string; source?: string }[] = [];
  const sourceUrls: string[] = [];
  let contract = contractFactsFrom(null);
  for (const item of signals) {
    const signal = record(item);
    if (!signal) continue;
    const source = text(signal.source) ?? text(signal.source_url);
    if (source) sourceUrls.push(source);
    const award = awardOf(signal);
    if (!award) continue;
    const facts = contractFactsFrom(award.award, award.source ?? source);
    contract = {
      buyer: contract.buyer ?? facts.buyer,
      contract: contract.contract ?? facts.contract,
      value: contract.value ?? facts.value,
      startDate: contract.startDate ?? facts.startDate,
      duration: contract.duration ?? facts.duration,
      location: contract.location ?? facts.location,
      source: contract.source ?? facts.source,
    };
    const parts = [
      facts.buyer ? `Buyer: ${facts.buyer}` : null,
      facts.contract ? `Contract: ${facts.contract}` : null,
      facts.value ? `Value: ${facts.value}` : null,
      facts.startDate ? `Start: ${facts.startDate}` : null,
      facts.duration ? `Duration: ${facts.duration}` : null,
      facts.location ? `Location: ${facts.location}` : null,
    ].filter((part): part is string => Boolean(part));
    if (parts.length) signalNotes.push({ text: parts.join(" · "), source: facts.source ?? undefined });
  }
  const explicitUrls = leadRow.public_source_urls ?? attributes.public_source_urls;
  const urls = Array.isArray(explicitUrls) ? explicitUrls.filter((item): item is string => typeof item === "string") : sourceUrls;
  if (!Array.isArray(explicitUrls) && sourceUrls.length === 0) gaps.push("public_source_urls");

  const branch = placeName(leadRow.branch_name ?? leadRow.nearest_branch ?? attributes.nearest_branch ?? null);
  if (!contract.location && branch) contract = { ...contract, location: branch };
  const { glance, profiles } = glanceFromContacts(mapped.contacts);
  glance.verifiedEmails = mapped.verifiedEmails;
  const ranked = [...mapped.contacts].sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));
  const top = ranked[0];
  const warnings = [leadRow.layer_a_warnings, payload.layer_a_warnings, ...drafts.map((item) => record(item)?.layer_a_warnings)]
    .flatMap((value) => (Array.isArray(value) ? value : []))
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0);

  const lead: LeadDetail = {
    published_lead_id: text(publishedRow?.published_lead_id) ?? text(leadRow.published_lead_id) ?? text(leadRow.lead_id) ?? "",
    lead_id: text(leadRow.lead_id) ?? text(leadRow.id) ?? "",
    client_id: text(leadRow.client_id) ?? text(record(payload.client)?.client_id) ?? "",
    branch_name: branch,
    company_name: text(leadRow.company_name) ?? text(company.name),
    companies_house_number: text(company.companies_house_number) ?? text(leadRow.companies_house_number),
    company_type: text(company.company_type) ?? text(leadRow.company_type),
    email_permitted: emailPermittedRaw !== false,
    company_card: companyCard ?? undefined,
    company_facts: record(payload.company_facts) ?? record(record(payload.client_view)?.company_facts) ?? undefined,
    lead_warnings: Array.isArray(record(payload.client_view)?.lead_warnings) ? record(payload.client_view)?.lead_warnings : undefined,
    headline: text(leadRow.headline),
    why_now: research ?? undefined,
    talking_points: talking ?? undefined,
    suggested_message: suggested ?? undefined,
    public_source_urls: urls,
    lead_state: text(leadRow.state) ?? text(leadRow.lead_state) ?? undefined,
    state_changed_at: text(leadRow.state_changed_at),
    locked: lockedRaw === true,
    allocation: record(payload.allocation)
      ? {
          expires_at: text(record(payload.allocation)?.expires_at),
          released_at: text(record(payload.allocation)?.released_at),
          release_reason: text(record(payload.allocation)?.release_reason),
          days_left: typeof record(payload.allocation)?.days_left === "number" ? (record(payload.allocation)?.days_left as number) : null,
        }
      : null,
    pack: { company_assets: companyAssets, signals: signalNotes },
    contacts: mapped.contacts,
    sender: sender
      ? {
          display_name: text(sender.display_name),
          job_title: text(sender.job_title),
          unfilled_placeholders: Array.isArray(sender.unfilled_placeholders)
            ? sender.unfilled_placeholders.filter((item): item is string => typeof item === "string")
            : null,
        }
      : null,
  };

  return {
    lead,
    gaps,
    glance,
    profiles,
    contract,
    topContact: top ? { name: personName(top.name), title: text(top.job_title) } : null,
    warnings,
  };
}

export type LeadPreview = {
  source?: string | null;
  viewer?: {
    user_id?: string | null;
    email?: string | null;
    role?: string | null;
    all_branches?: boolean | null;
    branch_id?: string | null;
    branch_name?: string | null;
    defaulted?: boolean | null;
  } | null;
  visible_to_viewer?: boolean | null;
  headline_missing?: boolean | null;
  note?: string | null;
};

/** Unknown stays blank. A loaded preview says yes or no, never an ellipsis. */
export function viewerVisibilityLine(visible: boolean | null | undefined): string | null {
  if (visible === true) return "Visible to this viewer.";
  if (visible === false) return "Not visible to this viewer.";
  return null;
}

/** The client_view or admin_preview_lead_as payload. An error object is not mapped. */
export function readClientView(value: unknown): { lead: LeadDetail; preview: LeadPreview } | { error: string } | null {
  const row = record(value);
  if (!row) return null;
  const preview = record(row.preview);
  const failed = typeof row.error === "string" && !preview && !row.contacts && !row.company_name && !row.company_card;
  if (failed) return { error: row.error as string };
  return { lead: row as unknown as LeadDetail, preview: (preview as LeadPreview | null) ?? {} };
}

export function cardContract(row: Record<string, unknown>, projection: BdmProjection | null): ContractFacts {
  const fromRow = contractFactsFrom(row, text(row.source_url));
  if (!fromRow.contract) fromRow.contract = text(row.headline);
  if (!fromRow.location) fromRow.location = placeName(row.nearest_branch);
  if (!projection) return fromRow;
  return {
    buyer: projection.contract.buyer ?? fromRow.buyer,
    contract: projection.contract.contract ?? fromRow.contract,
    value: projection.contract.value ?? fromRow.value,
    startDate: projection.contract.startDate ?? fromRow.startDate,
    duration: projection.contract.duration ?? fromRow.duration,
    location: projection.contract.location ?? fromRow.location,
    source: projection.contract.source ?? fromRow.source,
  };
}
