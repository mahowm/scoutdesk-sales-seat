import assert from "node:assert/strict";
import test from "node:test";
import { plainQueueRequest, plainSecretLine, plainStaffReason } from "@/lib/admin/staff-wording";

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
});
