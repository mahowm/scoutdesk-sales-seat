import assert from "node:assert/strict";
import test from "node:test";
import { preregisterFormError, preregisterRpcArgs } from "./preregister";
import {
  createBranchArgs,
  createClientAndUserArgs,
  createClientArgs,
  isMissingClientRpc,
  newClientFieldError,
  registerNewClientUser,
} from "./new-client";

test("choose a client is a submit check, and a new client asks for company and branch instead", () => {
  assert.equal(
    preregisterFormError({ email: "a@b.c", kind: "client", role: "member", clientId: "", branchId: "", allBranches: false }),
    "Choose a client.",
  );
  assert.equal(
    preregisterFormError({
      email: "a@b.c",
      kind: "client",
      role: "member",
      clientId: "",
      branchId: "",
      allBranches: true,
      creatingClient: true,
      companyName: "Depot Co",
      branchName: "Head office",
    }),
    null,
  );
  assert.equal(newClientFieldError({ company: "", branchName: "Head office" }), "Company name is required.");
  assert.equal(newClientFieldError({ company: "Depot Co", branchName: " " }), "First branch name is required.");
});

test("create client args use the company name and the first branch", () => {
  assert.deepEqual(
    createClientArgs({ company: " Depot Co ", website: " https://depot.example ", branchName: " Head office ", postcode: " SW1A 1AA " }),
    {
      p_name: "Depot Co",
      p_trading_name: "Depot Co",
      p_website: "https://depot.example",
      p_first_branch_name: "Head office",
      p_first_branch_postcode: "SW1A 1AA",
    },
  );
  assert.equal(createBranchArgs({ clientId: "c1", name: "North", postcode: "M1 1AE" }).p_client_id, "c1");
  assert.equal(createClientAndUserArgs({
    company: "Depot Co",
    branchName: "Head office",
    email: "ada@depot.example",
    role: "member",
    allBranches: true,
  }).p_all_branches, true);
});

test("a missing combined call falls back, and a failed pre-register keeps the new client", async () => {
  const calls: string[] = [];
  const result = await registerNewClientUser(
    async (name) => {
      calls.push(name);
      if (name === "admin_create_client_and_user") return { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
      if (name === "admin_create_client") return { data: { client_id: "c-new", branch_id: "b-new" }, error: null };
      return { data: null, error: { code: "22023", message: "valid email required" } };
    },
    { company: "Depot Co", branchName: "Head office", email: "ada@depot.example", role: "member", allBranches: false },
    (ids) => preregisterRpcArgs({ email: "ada@depot.example", kind: "client", role: "member", clientId: ids.clientId, branchId: ids.branchId }),
  );
  assert.deepEqual(calls, ["admin_create_client_and_user", "admin_create_client", "admin_preregister_user"]);
  assert.deepEqual(result, { status: "created", clientId: "c-new", branchId: "b-new", error: "valid email required" });
  assert.equal(isMissingClientRpc({ code: "42883", message: "function sales.admin_create_client() does not exist" }), true);
});

test("both create functions missing means new clients are not available yet", async () => {
  const result = await registerNewClientUser(
    async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function sales.admin_create_client in the schema cache" } }),
    { company: "Depot Co", branchName: "Head office", email: "ada@depot.example", role: "member", allBranches: false },
    () => ({}),
  );
  assert.deepEqual(result, { status: "unavailable" });
});
