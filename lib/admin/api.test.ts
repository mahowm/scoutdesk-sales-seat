import assert from "node:assert/strict";
import test from "node:test";
import { listActAsUsers, listAdminLeads } from "./api";

test("admin stubs stay empty until the contract is wired", async () => {
  const leads = await listAdminLeads({
    clientId: null,
    branchId: null,
    stage: null,
    status: null,
    from: null,
    to: null,
    search: "dawson",
  });
  assert.equal(leads.comingSoon, true);
  assert.deepEqual(leads.rows, []);

  const users = await listActAsUsers("ada");
  assert.equal(users.comingSoon, true);
  assert.deepEqual(users.rows, []);
});
