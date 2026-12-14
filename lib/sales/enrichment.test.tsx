import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LeadBrief } from "@/components/lead-workspace";
import {
  companyFactRows,
  companyStatusLabel,
  contactNote,
  leadCompanyFacts,
  leadWarnings,
  parseCompanyFacts,
  warningBadges,
  warningTone,
} from "@/lib/sales/enrichment";
import { emailHiddenReason, emailWithheldByFilter, visibleEmail } from "@/lib/sales/present";
import type { LeadDetail } from "@/lib/sales/types";

const PECR_NOTE = "Partnership: emailing needs consent or a prior customer relationship (PECR)";

const individualFacts = {
  entity_type: "partnership",
  entity_label: "Partnership",
  subscriber_class: "individual",
  contact_note: PECR_NOTE,
  company_status: "active",
  company_status_class: "active",
  ch_registered: false,
  warnings: [
    { code: "pecr_individual_subscriber", level: "warning", message: PECR_NOTE },
    { code: "company_dissolved", level: "warning", message: "Dissolved at Companies House" },
    { code: "company_dormant", level: "info", message: "Files dormant accounts" },
    { code: "not_ch_registered", level: "info", message: "Not registered at Companies House" },
  ],
};

const corporateFacts = {
  entity_type: "guarantee",
  entity_label: "Company limited by guarantee",
  subscriber_class: "corporate",
  contact_note: "Fine to email under legitimate interest",
  company_status: "active",
  company_status_class: "active",
  ch_registered: true,
  warnings: [],
};

function lead(extra: Partial<LeadDetail> = {}): LeadDetail {
  return {
    published_lead_id: "p1",
    lead_id: "l1",
    client_id: "c1",
    company_name: "Northwind Partners",
    email_permitted: false,
    company_facts: individualFacts,
    lead_warnings: individualFacts.warnings,
    lead_state: "published",
    contacts: [
      { person_id: "a", name: "Ada Lovelace", rank: 1, email: "ada@northwind.example", email_status: "provider_verified" },
    ],
    ...extra,
  } as LeadDetail;
}

function page(value: LeadDetail): string {
  return renderToStaticMarkup(createElement(LeadBrief, { lead: value, contacts: "open" }));
}

test("a warning is amber and information is grey", () => {
  assert.equal(warningTone("warning"), "warn");
  assert.equal(warningTone("info"), "muted");
  assert.equal(warningTone("surprise"), "muted");
  const badges = warningBadges(lead());
  assert.deepEqual(badges.map((badge) => [badge.code, badge.level, badge.tone]), [
    ["pecr_individual_subscriber", "warning", "warn"],
    ["company_dissolved", "warning", "warn"],
    ["company_dormant", "info", "muted"],
    ["not_ch_registered", "info", "muted"],
  ]);
  const html = page(lead());
  const amber = html.match(/<li[^>]*data-level="warning"[^>]*>/g) ?? [];
  const grey = html.match(/<li[^>]*data-level="info"[^>]*>/g) ?? [];
  assert.equal(amber.length, 2);
  assert.equal(grey.length, 2);
  assert.ok(amber.every((tag) => tag.includes("bg-warn-bg text-warn")));
  assert.ok(grey.every((tag) => tag.includes("bg-paper text-muted")));
  assert.match(html, /Dissolved at Companies House/);
  assert.match(html, /Files dormant accounts/);
});

test("badges never show a raw engine code", () => {
  const html = page(lead());
  for (const code of ["pecr_individual_subscriber", "company_dissolved", "not_ch_registered", "subscriber_class"]) {
    assert.equal(html.includes(code), false, code);
  }
  assert.match(html, /Emailing needs consent/);
  const unknown = warningBadges(lead({ lead_warnings: [{ code: "pecr_subscriber_unknown", level: "info", message: "Company type not confirmed: check it" }] }));
  assert.equal(unknown[0].label, "Company type not confirmed");
  assert.equal(unknown[0].tone, "muted");
});

test("email_permitted = false still shows the email, with the warning beside it", () => {
  const value = lead();
  assert.equal(value.email_permitted, false);
  assert.equal(visibleEmail(value.contacts![0]), "ada@northwind.example");
  const html = page(value);
  assert.match(html, /ada@northwind\.example/);
  assert.equal(html.includes("Email held back"), false);
  assert.equal(html.includes("Email stays hidden"), false);
  const note = contactNote(value);
  assert.equal(note?.text, PECR_NOTE);
  assert.equal(note?.tone, "warn");
  const at = html.indexOf("ada@northwind.example");
  const noteAt = html.indexOf(PECR_NOTE, at);
  assert.ok(noteAt > at && noteAt - at < 400, "the note sits right after the email");
  assert.match(html, /data-tone="warn"/);
});

test("the note still shows the warning when only email_permitted says it is an individual", () => {
  const value = lead({ company_facts: undefined, lead_warnings: undefined, company_card: {} });
  assert.equal(contactNote(value)?.tone, "warn");
  assert.match(page(value), /ada@northwind\.example/);
});

test("a corporate lead reads plain, with the company type and status", () => {
  const value = lead({ email_permitted: true, company_facts: corporateFacts, lead_warnings: [] });
  const note = contactNote(value);
  assert.equal(note?.tone, "plain");
  assert.equal(note?.text, "Fine to email under legitimate interest");
  const html = page(value);
  assert.match(html, /Company limited by guarantee · Active/);
  assert.match(html, /Company type/);
  assert.equal(html.includes('data-level="warning"'), false);
  assert.equal(html.includes("Emailing needs consent"), false);
});

test("an unconfirmed company type is a grey note", () => {
  const facts = { ...corporateFacts, entity_label: "Not known", subscriber_class: "unknown", contact_note: "Company type not confirmed: check it is a company before emailing" };
  const value = lead({ email_permitted: undefined, company_facts: facts, lead_warnings: [] });
  assert.equal(contactNote(value)?.tone, "muted");
  assert.equal(page(value).includes("Not known"), false);
});

test("corporate_only withholds the email with a plain reason", () => {
  const withheld = { person_id: "a", name: "Ada Lovelace", rank: 1, email: null, email_status: "provider_verified", email_withheld_reason: "not_corporate_subscriber" };
  assert.equal(emailWithheldByFilter(withheld), true);
  assert.equal(visibleEmail(withheld), null);
  assert.equal(emailHiddenReason(withheld), "Email held back: this is a partnership or sole trader, and emails here go to limited companies only.");
  const html = page(lead({ contacts: [withheld] }));
  assert.match(html, /Email held back: this is a partnership or sole trader/);
  assert.equal(html.includes("not_corporate_subscriber"), false);
  assert.equal(html.includes("ada@northwind.example"), false);
  const unknown = { ...withheld, email_withheld_reason: "company_type_unknown" };
  assert.equal(emailHiddenReason(unknown), "Email held back until we have confirmed what type of company this is.");
  assert.equal(emailWithheldByFilter({ email_withheld_reason: "not_verified" }), false);
  assert.equal(emailHiddenReason({ email: null, email_status: "none" }), "No email on file.");
});

test("the stored company card facts are used when the live ones are missing", () => {
  const stored = lead({ company_facts: undefined, lead_warnings: undefined, company_card: { company_facts: corporateFacts } });
  assert.equal(leadCompanyFacts(stored)?.entityLabel, "Company limited by guarantee");
  assert.match(page(stored), /Company limited by guarantee/);
  const live = lead({ company_facts: { ...corporateFacts, entity_label: "Private limited company" }, company_card: { company_facts: corporateFacts } });
  assert.equal(leadCompanyFacts(live)?.entityLabel, "Private limited company");
  assert.deepEqual(leadWarnings(stored), []);
  assert.equal(leadWarnings(lead()).length, 4);
});

test("company type and status become plain rows", () => {
  const facts = parseCompanyFacts({ ...individualFacts, company_status_class: "strike_off_proposed" });
  assert.equal(companyStatusLabel(facts), "Proposed for strike-off");
  assert.deepEqual(companyFactRows(facts), [
    { label: "Company type", value: "Partnership" },
    { label: "Company status", value: "Proposed for strike-off" },
    { label: "Companies House", value: "Not registered" },
  ]);
  assert.equal(companyStatusLabel(parseCompanyFacts({ company_status_class: "unknown" })), null);
  assert.equal(parseCompanyFacts("nope"), null);
});
