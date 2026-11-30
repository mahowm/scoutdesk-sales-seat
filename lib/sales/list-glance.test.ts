import assert from "node:assert/strict";
import test from "node:test";
import { hasCareerHistory, LIST_LEADS_GLANCE_FIELDS, listLeadGlance } from "./list-glance";

test("client cards use decision_makers and the 0055 columns, not contacts_total", () => {
  const oldShape = listLeadGlance({ contacts_total: 4, contacts_with_email: 2, contacts_with_phone: 1 });
  assert.deepEqual(oldShape.missing, [...LIST_LEADS_GLANCE_FIELDS]);
  assert.equal(oldShape.counts.decisionMakers, null);

  const horticon = listLeadGlance({
    decision_makers: 4,
    linkedin_profiles: 3,
    verified_emails: 4,
    callable_mobiles: 1,
    office_switchboard: true,
    withheld_phones: 0,
  });
  assert.deepEqual(horticon.missing, []);
  assert.equal(horticon.counts.decisionMakers, 4);
  assert.equal(horticon.counts.linkedin, 3);
  assert.equal(horticon.counts.verifiedEmails, 4);
  assert.equal(horticon.counts.callableMobiles, 1);
  assert.equal(horticon.counts.switchboards, 1);
  assert.equal(horticon.counts.withheldPhones, 0);

  const munnings = listLeadGlance({
    decision_makers: 3,
    linkedin_profiles: 3,
    verified_emails: 0,
    callable_mobiles: 1,
    office_switchboard: false,
    withheld_phones: 0,
  });
  assert.equal(munnings.counts.decisionMakers, 3);
  assert.equal(munnings.counts.verifiedEmails, 0);
  assert.equal(munnings.counts.switchboards, 0);
  assert.equal(hasCareerHistory({}), false);
  assert.equal(hasCareerHistory({ has_career_history: true }), true);
  assert.equal(hasCareerHistory({ has_career_history: false }), false);
});
