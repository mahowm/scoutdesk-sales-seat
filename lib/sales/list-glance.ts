import { emptyGlance, type GlanceCounts } from "../admin/bdm-lead";

/** Columns sales.list_leads adds for the client cards. contacts_total is not the decision-maker count. */
export const LIST_LEADS_GLANCE_FIELDS = [
  "decision_makers",
  "linkedin_profiles",
  "verified_emails",
  "callable_mobiles",
  "office_switchboard",
  "withheld_phones",
] as const;

export function listLeadGlance(row: Record<string, unknown>): { counts: GlanceCounts; missing: string[] } {
  const counts = emptyGlance();
  const missing: string[] = [];
  if (typeof row.decision_makers === "number") counts.decisionMakers = row.decision_makers;
  else missing.push("decision_makers");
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

/** 0058 will append this to list_leads. Absent means do not draw the mark. */
export function hasCareerHistory(row: Record<string, unknown>): boolean {
  return row.has_career_history === true;
}
