import assert from "node:assert/strict";
import test from "node:test";
import { noChReasonLabel, plainAwardBlock, plainQueueRequest, plainSecretLine, plainStaffReason } from "@/lib/admin/staff-wording";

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
  assert.equal(plainAwardBlock("no_ch_record:public_body"), "No Companies House record. NHS body or public authority.");
  assert.equal(plainStaffReason("no_ch_record:trading_name"), "No Companies House record. Trading name or sole trader.");
  assert.equal(plainAwardBlock("awaiting_ch_lookup"), null);
});
