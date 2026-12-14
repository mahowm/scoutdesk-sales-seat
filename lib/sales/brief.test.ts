import assert from "node:assert/strict";
import test from "node:test";
import { glanceFromLoadedLead, rankedContacts } from "./brief";
import type { LeadDetail } from "./types";

test("an individual subscriber's verified email still counts, because the engine returned it", () => {
  const lead = {
    email_permitted: false,
    contacts: [{ person_id: "a", name: "Ada", rank: 1, email: "ada@example.com", email_status: "provider_verified" }],
  } as LeadDetail;
  assert.equal(glanceFromLoadedLead(lead).verifiedEmails, 1);
});

test("a locked lead keeps decision-maker names and hides the other counts", () => {
  const lead = {
    locked: true,
    email_permitted: true,
    contacts: [
      { person_id: "b", name: "Bea", rank: 2, opted_out: false, linkedin_url: "https://www.linkedin.com/in/bea" },
      { person_id: "a", name: "Ada", rank: 1, opted_out: true },
    ],
  } as LeadDetail;
  assert.equal(rankedContacts(lead).map((contact) => contact.person_id).join(","), "b");
  assert.equal(glanceFromLoadedLead(lead).decisionMakers, 1);
  assert.equal(glanceFromLoadedLead(lead).linkedin, 0);
});
