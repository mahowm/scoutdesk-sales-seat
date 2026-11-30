import assert from "node:assert/strict";
import test from "node:test";
import { safeAdminReturn } from "../act-as";
import { quickActAsInput, viewingAsLabel, viewingPlace } from "./act-as-quick";

test("one-click act-as uses a fixed full session and the row's client", () => {
  assert.deepEqual(quickActAsInput("user-1", "client-9"), {
    targetUserId: "user-1",
    reason: "Admin support",
    mode: "full",
    clientId: "client-9",
    expiresAt: null,
  });
});

test("the banner names the person and where they sit", () => {
  assert.equal(viewingAsLabel("Ada", viewingPlace("Dawsongroup", "North", false)), "Viewing as Ada · Dawsongroup, North");
  assert.equal(viewingAsLabel("Ada", viewingPlace("Dawsongroup", null, true)), "Viewing as Ada · Dawsongroup, all branches");
  assert.equal(viewingAsLabel("Ada", null), "Viewing as Ada");
});

test("exit returns only to an admin page", () => {
  assert.equal(safeAdminReturn("/admin/users"), "/admin/users");
  assert.equal(safeAdminReturn("/admin/clients/abc"), "/admin/clients/abc");
  assert.equal(safeAdminReturn("https://evil.example/admin"), "/admin");
  assert.equal(safeAdminReturn("//evil.example"), "/admin");
  assert.equal(safeAdminReturn("/leads"), "/admin");
});
