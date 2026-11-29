import { emptyGlance, type GlanceCounts } from "../admin/bdm-lead";

/**
 * Count names the client board asks sales.list_leads for.
 * contacts_total already exists and is the people count.
 * The other five are the 0054 names. They are not on the published list_leads row.
 */
export const LIST_LEADS_GLANCE_FIELDS = [
  "linkedin_profiles",
  "verified_emails",
  "callable_mobiles",
  "office_switchboard",
  "withheld_phones",
] as const;

export function listLeadGlance(row: Record<string, unknown>): { counts: GlanceCounts; missing: string[] } {
  const counts = emptyGlance();
  const missing: string[] = [];
  if (typeof row.contacts === "number") counts.decisionMakers = row.contacts;
  else if (typeof row.contacts_total === "number") counts.decisionMakers = row.contacts_total;
  else missing.push("contacts");

  if (typeof row.linkedin_profiles === "number") counts.linkedin = row.linkedin_profiles;
  else missing.push("linkedin_profiles");

  if (typeof row.verified_emails === "number") counts.verifiedEmails = row.verified_emails;
  else missing.push("verified_emails");

  if (typeof row.callable_mobiles === "number") counts.callableMobiles = row.callable_mobiles;
  else missing.push("callable_mobiles");

  if (typeof row.office_switchboard === "boolean") counts.switchboards = row.office_switchboard ? 1 : 0;
  else missing.push("office_switchboard");

  if (typeof row.withheld_phones === "number") counts.withheldPhones = row.withheld_phones;
  else missing.push("withheld_phones");

  return { counts, missing };
}
