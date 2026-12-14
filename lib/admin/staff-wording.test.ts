import assert from "node:assert/strict";
import test from "node:test";
import { noChReasonLabel, plainEnrolRefusal, plainQueueRequest, plainSecretLine, plainStaffReason } from "@/lib/admin/staff-wording";

test("engine queue and vault lines become plain staff wording", () => {
  assert.equal(
    plainQueueRequest("queue custom:care quality commission … |cqc.org.uk"),
    "Custom source: Care Quality Commission (cqc.org.uk)",
  );
  assert.equal(
    plainStaffReason("queue custom:care quality commission … |cqc.org.uk"),
    "Custom source: Care Quality Commission (cqc.org.uk)",
  );
  const secret = plainSecretLine("Vault secret opshand_adzuna_app_key missing");
  assert.equal(secret, "Needs the Adzuna key adding");
  assert.equal(secret.includes("opshand"), false);
  assert.equal(secret.includes("app_key"), false);
  assert.equal(plainSecretLine("API key (CQC)"), "API key (CQC)");
  assert.equal(noChReasonLabel("public_body"), "NHS body or public authority");
  assert.equal(noChReasonLabel("gp_partnership"), "GP practice or partnership");
  assert.equal(noChReasonLabel("trading_name"), "Trading name or sole trader");
  assert.equal(noChReasonLabel("made_up"), "No Companies House record");
  assert.equal(plainEnrolRefusal("awaiting_ch_lookup"), null);
});

test("enrol refusals read as the company filter, with the old 0189 codes gone", () => {
  assert.equal(plainEnrolRefusal("pipeline_filter:entity_type:sole_trader"), "Left out by the company filter: sole trader");
  assert.equal(plainEnrolRefusal("pipeline_filter:entity_type:ltd"), "Left out by the company filter: private limited company");
  assert.equal(plainEnrolRefusal("pipeline_filter:entity_type:scottish_partnership"), "Left out by the company filter: Scottish partnership");
  assert.equal(plainEnrolRefusal("pipeline_filter:company_status:dissolved"), "Left out by the company filter: status dissolved");
  assert.equal(plainEnrolRefusal("pipeline_filter:company_status:strike_off_proposed"), "Left out by the company filter: status is proposed for strike-off");
  assert.equal(plainEnrolRefusal("pipeline_filter:company_status:unknown"), "Left out by the company filter: status not known");
  assert.equal(plainStaffReason("pipeline_filter:entity_type:sole_trader"), "Left out by the company filter: sole trader");
  // The vocabulary's own names win when the engine sends them.
  assert.equal(
    plainEnrolRefusal("pipeline_filter:entity_type:ltd", { entityTypes: [{ value: "ltd", label: "Limited company" }] }),
    "Left out by the company filter: limited company",
  );
  // The kept refusals still read plainly.
  assert.equal(plainEnrolRefusal("blocked:client_exclusion"), "On the client's never-contact list");
  assert.equal(plainEnrolRefusal("suppressed"), "On the suppression list");
  // The refusals 0189 removed no longer have a label.
  for (const gone of ["entity_type", "not_active", "not_ch_registered", "insolvency_flag", "no_ch_record:public_body", "no_ch_record:trading_name"]) {
    assert.equal(plainEnrolRefusal(gone), null, gone);
    assert.equal(plainStaffReason(gone), null, gone);
  }
  // No raw code is shown as the main text of a mapped refusal.
  assert.equal(/pipeline_filter|entity_type|company_status|_/.test(plainEnrolRefusal("pipeline_filter:entity_type:other_corporate") ?? ""), false);
});
