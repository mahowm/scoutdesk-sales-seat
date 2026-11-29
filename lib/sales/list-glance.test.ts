import assert from "node:assert/strict";
import test from "node:test";
import { LIST_LEADS_GLANCE_FIELDS, listLeadGlance } from "./list-glance";

test("client cards use list_leads counts and name the fields the list does not return", () => {
  const current = listLeadGlance({
    contacts_total: 4,
    contacts_with_email: 2,
    contacts_with_phone: 1,
    email_permitted: true,
  });
  assert.equal(current.counts.decisionMakers, 4);
  assert.deepEqual(current.missing, [...LIST_LEADS_GLANCE_FIELDS]);
  assert.equal(current.counts.verifiedEmails, null);
  assert.equal(current.counts.callableMobiles, null);

  const withCounts = listLeadGlance({
    contacts_total: 4,
    linkedin_profiles: 2,
    verified_emails: 1,
    callable_mobiles: 0,
    office_switchboard: false,
    withheld_phones: 3,
  });
  assert.deepEqual(withCounts.missing, []);
  assert.equal(withCounts.counts.linkedin, 2);
  assert.equal(withCounts.counts.verifiedEmails, 1);
  assert.equal(withCounts.counts.callableMobiles, 0);
  assert.equal(withCounts.counts.switchboards, 0);
  assert.equal(withCounts.counts.withheldPhones, 3);
});
