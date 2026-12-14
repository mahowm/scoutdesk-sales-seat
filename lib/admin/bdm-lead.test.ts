import assert from "node:assert/strict";
import test from "node:test";
import { collectDrafts, staffVerifiedEmail } from "../sales/present";
import { labelledHandsets } from "../sales/phones";
import { ADMIN_LEAD_GAPS, glanceFromRow, projectAdminLead, readClientView, viewerVisibilityLine } from "./bdm-lead";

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

test("the 0189 company facts and warnings pass through from the admin lead and the client view", () => {
  const facts = { entity_label: "Partnership", subscriber_class: "individual", warnings: [{ code: "pecr_individual_subscriber", level: "warning", message: "Partnership" }] };
  const projected = projectAdminLead({ ...payload, company_facts: facts, client_view: { lead_warnings: facts.warnings } } as never);
  assert.deepEqual(projected.lead.company_facts, facts);
  assert.deepEqual(projected.lead.lead_warnings, facts.warnings);
  const view = readClientView({ company_name: "Northwind", company_facts: facts, lead_warnings: facts.warnings, contacts: [], company_card: {} });
  assert.ok(view && "lead" in view);
  if (view && "lead" in view) assert.deepEqual(view.lead.lead_warnings, facts.warnings);
});

test("a client_view is the seat payload and an error is not mapped", () => {
  const view = readClientView({
    company_name: "Northwind",
    email_permitted: true,
    locked: false,
    company_card: { sector: "Vans" },
    talking_points: ["Fleet age"],
    sender: { unfilled_placeholders: ["[BDM name]"] },
    contacts: [],
    preview: { viewer: { email: "andybrevo@icloud.com", role: "member" }, visible_to_viewer: true, note: "Final after sign-off" },
  });
  assert.ok(view && "lead" in view);
  if (!view || !("lead" in view)) return;
  assert.equal(view.lead.company_name, "Northwind");
  assert.equal(view.lead.email_permitted, true);
  assert.equal(view.preview.viewer?.email, "andybrevo@icloud.com");
  assert.deepEqual(readClientView({ error: "no branch", sqlstate: "22023" }), { error: "no branch" });
  assert.equal(viewerVisibilityLine(true), "Visible to this viewer.");
  assert.equal(viewerVisibilityLine(false), "Not visible to this viewer.");
  assert.equal(viewerVisibilityLine(undefined), null);
  assert.equal(viewerVisibilityLine(null), null);
});

test("glance icons use decision_makers and ignore contacts, emails and callable_phones", () => {
  const row = glanceFromRow({
    contacts: 9,
    decision_makers: 4,
    emails: 9,
    callable_phones: 8,
    linkedin_profiles: 2,
    verified_emails: 1,
    callable_mobiles: 3,
    office_switchboard: true,
    withheld_phones: 5,
  });
  assert.equal(row.counts.decisionMakers, 4);
  assert.equal(row.counts.linkedin, 2);
  assert.equal(row.counts.verifiedEmails, 1);
  assert.equal(row.counts.callableMobiles, 3);
  assert.equal(row.counts.switchboards, 1);
  assert.equal(row.counts.withheldPhones, 5);
  assert.equal(glanceFromRow({ emails: 9, callable_phones: 8, office_switchboard: false }).counts.verifiedEmails, null);
  assert.equal(glanceFromRow({ office_switchboard: false }).counts.switchboards, 0);
});
