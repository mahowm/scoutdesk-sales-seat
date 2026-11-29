import assert from "node:assert/strict";
import test from "node:test";
import { collectDrafts, staffVerifiedEmail } from "../sales/present";
import { labelledHandsets } from "../sales/phones";
import { ADMIN_LEAD_GAPS, GLANCE_SUMMARY_GAPS, glanceFromRow, mergeGlance, projectAdminLead } from "./bdm-lead";

const payload = {
  lead: {
    lead_id: "lead-1",
    company_name: "Northwind",
    state: "ready_to_publish",
    headline: "Fleet refresh",
    nearest_branch: "Manchester",
    attributes: { research: "They run a van fleet across the north." },
  },
  company: { name: "Northwind", companies_house_number: "01234567" },
  contacts: [
    {
      person_id: "p1",
      name: "Ada Lovelace",
      job_title: "Fleet lead",
      rank: 1,
      linkedin_url: "https://www.linkedin.com/in/ada",
      contact_points: [
        { kind: "email", value: "ada@northwind.example", verification_status: "provider_verified" },
        { kind: "phone", value: "07700 900123", callable: true, tps_ctps_status: "clear" },
        { kind: "phone", value: "01614960123", value_withheld: true, callable: false, is_switchboard: true },
      ],
    },
  ],
  drafts: [
    {
      person_id: "p1",
      email_subject: "Hello",
      email_body_plaintext: "Hi {{first_name}}",
      linkedin_connect_note: "Connecting about the fleet.",
      phone_briefing_card: "Call about the vans.",
    },
  ],
  signals: [
    {
      source: "https://www.contractsfinder.service.gov.uk/notice/1",
      procurement_award: {
        buyer_name: "NHS England",
        title: "Fleet maintenance",
        value: 120000,
        start_date: "2026-04-01",
        duration: "24 months",
        location: "Manchester",
      },
    },
  ],
};

test("admin_get_lead projects the seat lead and records the fields it does not have", () => {
  const projected = projectAdminLead(payload);
  assert.deepEqual(projected.gaps, [...ADMIN_LEAD_GAPS]);
  assert.equal(projected.lead.company_name, "Northwind");
  assert.equal(projected.lead.branch_name, "Manchester");
  assert.equal(projected.lead.why_now, "They run a van fleet across the north.");
  assert.equal(projected.contract.buyer, "NHS England");
  assert.equal(projected.contract.value, "£120,000");
  assert.equal(projected.contract.duration, "24 months");
  assert.equal(projected.topContact?.name, "Ada Lovelace");
  assert.equal(projected.topContact?.title, "Fleet lead");
  assert.equal(projected.glance.decisionMakers, 1);
  assert.equal(projected.glance.linkedin, 1);
  assert.equal(projected.glance.verifiedEmails, 1);
  assert.equal(projected.glance.callableMobiles, 1);
  assert.equal(projected.glance.switchboards, 1);
  assert.equal(projected.glance.withheldPhones, 1);
  assert.equal(projected.profiles[0]?.url, "https://www.linkedin.com/in/ada");
  const contact = projected.lead.contacts?.[0];
  assert.ok(contact);
  assert.equal(staffVerifiedEmail(contact), "ada@northwind.example");
  const handsets = labelledHandsets(contact);
  assert.equal(handsets.some((item) => item.label === "Mobile" && item.text.includes("900123")), true);
  assert.equal(handsets.some((item) => item.label === "Office switchboard" && item.text === "Withheld"), true);
  assert.doesNotMatch(JSON.stringify(handsets), /01614960123/);
  const drafts = collectDrafts(projected.lead);
  assert.equal(drafts.some((draft) => draft.channel === "email" && draft.body.includes("{{first_name}}")), true);
  assert.equal(drafts.some((draft) => draft.channel === "linkedin"), true);
  assert.equal(drafts.some((draft) => draft.channel === "call"), true);
  assert.match(JSON.stringify(projected.lead.pack?.signals), /NHS England/);
  assert.match(JSON.stringify(projected.lead.public_source_urls), /contractsfinder/);
});

test("list rows supply decision-makers only, and the other glance counts stay unresolved", () => {
  const row = glanceFromRow({ contacts: 4, emails: 2, callable_phones: 3, company_name: "Northwind" });
  assert.deepEqual(row.filled, ["decisionMakers"]);
  assert.equal(row.counts.decisionMakers, 4);
  assert.equal(row.counts.linkedin, null);
  assert.equal(row.counts.verifiedEmails, null);
  const detail = projectAdminLead(payload).glance;
  const merged = mergeGlance(row.counts, detail);
  assert.equal(merged.decisionMakers, 4);
  assert.equal(merged.linkedin, 1);
  assert.ok(GLANCE_SUMMARY_GAPS.includes("linkedin_profiles"));
  assert.ok(GLANCE_SUMMARY_GAPS.includes("callable_mobiles"));
  assert.ok(GLANCE_SUMMARY_GAPS.includes("withheld_phones"));
});
