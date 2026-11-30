import assert from "node:assert/strict";
import test from "node:test";
import { actAsPickerMessage, NO_CLIENT_USERS, STAFF_ONLY } from "./act-as-picker";
import { branchChoices, clientChoices, defaultRole, preregisterFormError, preregisterRpcArgs, roleForKind } from "./preregister";
import { signoffNoteError } from "./signoff";

test("pre-register drops client and branch for staff and keeps them for a client user", () => {
  const staff = preregisterRpcArgs({ email: "ada@scoutdesk.co.uk", kind: "staff", role: "operator", clientId: "c1", branchId: "b1" });
  assert.equal(staff.p_client_id, undefined);
  assert.equal(staff.p_branch_id, undefined);
  const client = preregisterRpcArgs({
    email: "ada@client.example",
    kind: "client",
    role: "member",
    clientId: "c1",
    branchId: "b1",
    allBranches: false,
  });
  assert.equal(client.p_client_id, "c1");
  assert.equal(client.p_branch_id, "b1");
  assert.equal(preregisterRpcArgs({ email: "a@b.c", kind: "client", role: "member", clientId: "c1", allBranches: true }).p_branch_id, undefined);
});

test("client and branch choices show names, and the role follows the kind", () => {
  assert.deepEqual(clientChoices([{ client_id: "c1", name: "Dawsongroup" }]), [{ id: "c1", name: "Dawsongroup" }]);
  assert.equal(clientChoices([{ client_id: "c1" }])[0]?.name, "Unnamed client");
  assert.deepEqual(branchChoices({ branches: [{ branch_id: "b1", name: "North" }] }), [{ id: "b1", name: "North" }]);
  assert.equal(defaultRole("client"), "member");
  assert.equal(roleForKind("staff", "member"), "admin");
  assert.equal(preregisterFormError({ email: "a@b.c", kind: "client", role: "member", clientId: "", branchId: "", allBranches: false }), "Choose a client.");
});

test("act-as explains an empty directory and a staff-only search", () => {
  assert.equal(actAsPickerMessage({ search: "", rows: [], directoryHasClientUsers: false }).message, NO_CLIENT_USERS);
  assert.equal(actAsPickerMessage({ search: "ada", rows: [{ type: "staff" }], directoryHasClientUsers: true }).message, STAFF_ONLY);
  assert.equal(actAsPickerMessage({ search: "ada", rows: [{ type: "client_user" }], directoryHasClientUsers: true }).message, null);
});

test("approve needs no reason, and reject or send back needs five characters", () => {
  assert.equal(signoffNoteError("approve", ""), null);
  assert.equal(signoffNoteError("reject", "no"), "A reason of at least 5 characters is required.");
  assert.equal(signoffNoteError("revise", "Needs a stronger buyer"), null);
});
