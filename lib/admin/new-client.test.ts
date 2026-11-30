import assert from "node:assert/strict";
import test from "node:test";
import { preregisterFormError, preregisterRpcArgs } from "./preregister";
import {
  ACCESS_GRANTED,
  accessNotice,
  clientWriteError,
  createBranchArgs,
  createClientAndUserArgs,
  createClientArgs,
  isMissingClientRpc,
  newClientFieldError,
  parseReadiness,
  plainBlocker,
  readinessLines,
  registerNewClientUser,
  roleGrantsAllBranches,
} from "./new-client";

test("choose a client is a submit check, and a new client asks for company, branch and postcode", () => {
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
      postcode: "SW1A 1AA",
    }),
    null,
  );
  assert.equal(newClientFieldError({ company: "", branchName: "Head office", postcode: "SW1A 1AA" }), "Company name is required.");
  assert.equal(newClientFieldError({ company: "Depot Co", branchName: " ", postcode: "SW1A 1AA" }), "First branch name is required.");
  assert.equal(newClientFieldError({ company: "Depot Co", branchName: "Head office", postcode: " " }), "Branch postcode is required.");
});

test("create calls use the 0065 argument names and leave lat lng unset", () => {
  assert.deepEqual(
    createClientArgs({ company: " Depot Co ", website: " https://depot.example ", branchName: " Head office ", postcode: " SW1A 1AA ", note: " paused " }),
    {
      p_name: "Depot Co",
      p_website: "https://depot.example",
      p_first_branch_name: "Head office",
      p_first_branch_postcode: "SW1A 1AA",
      p_note: "paused",
    },
  );
  const userArgs = createClientAndUserArgs({
    company: "Depot Co",
    branchName: "Head office",
    postcode: "SW1A 1AA",
    email: "ada@depot.example",
    role: "admin",
    displayName: "Ada",
    allBranches: true,
    note: "seat",
  });
  assert.equal(userArgs.p_role, "admin");
  assert.equal(userArgs.p_all_branches, true);
  assert.equal(userArgs.p_user_note, "seat");
  assert.equal(userArgs.p_email, "ada@depot.example");
  assert.equal("p_kind" in userArgs, false);
  assert.equal("p_trading_name" in userArgs, false);
  assert.equal("p_note" in userArgs, false);
  const branch = createBranchArgs({ clientId: "c1", name: "North", postcode: "M1 1AE" });
  assert.deepEqual(branch, { p_client_id: "c1", p_name: "North", p_postcode: "M1 1AE" });
  assert.equal("p_lat" in branch, false);
  assert.equal("p_lng" in branch, false);
  assert.equal(roleGrantsAllBranches("admin"), true);
  assert.equal(roleGrantsAllBranches("approver"), true);
  assert.equal(roleGrantsAllBranches("member"), false);
});

test("client write errors use the plain phrases", () => {
  assert.equal(
    clientWriteError({ code: "23505", message: 'a client called "Depot Co" already exists (names are case-insensitive)' }),
    "A client with that name already exists",
  );
  assert.equal(
    clientWriteError({ code: "23505", message: "ada@depot.example is already linked to an account; revoke it first to change access" }),
    "That email is already linked",
  );
  assert.equal(
    clientWriteError({ code: "23505", message: "this client already has a branch called Head office" }),
    "This client already has a branch with that name",
  );
  assert.equal(clientWriteError({ code: "22023", message: "not a valid UK postcode: ZZ" }), "not a valid UK postcode: ZZ");
  assert.equal(clientWriteError({ code: "42501", message: "needs staff role admin" }), "You need to be a staff admin with MFA");
});

test("null invite fields grant access and do not claim an email", () => {
  assert.deepEqual(accessNotice({ client_id: "c1", invite_sent: null, invite_status: null }, "ada@depot.example"), {
    state: "granted",
    message: ACCESS_GRANTED,
  });
  assert.deepEqual(accessNotice({ invite_sent: false, invite_status: null }, "ada@depot.example").message, ACCESS_GRANTED);
  assert.equal(accessNotice({}, "ada@depot.example").message, ACCESS_GRANTED);
  assert.deepEqual(accessNotice({ invite_sent: true, invite_status: "queued" }, "ada@depot.example"), {
    state: "queued",
    message: "Invite queued for ada@depot.example",
  });
  assert.equal(accessNotice({ invite_sent: false, invite_status: "failed" }, "ada@depot.example").state, "failed");
});

test("readiness blockers are a plain checklist", () => {
  const readiness = parseReadiness({
    engine_live: false,
    ready_to_activate: false,
    blockers: [
      "targeting: no active core.targeting_profiles row",
      "branches: 1 of 1 branch(es) have no lat/lng yet (core.branch_geocodes)",
    ],
    warnings: ["status is paused: the engine ignores this client"],
    checks: { status_routable: false },
  });
  assert.ok(readiness);
  assert.equal(readiness?.engineLive, false);
  const lines = readinessLines(readiness!);
  assert.match(lines[0], /No products or contract types/);
  assert.match(lines[1], /map location/);
  assert.equal(lines.some((line) => /core\./.test(line)), false);
  assert.match(plainBlocker("messaging code: core.draft_violations requires Dawson"), /Dawsongroup/);
});

test("the combined call is the primary path, and a failed second step keeps the client", async () => {
  const calls: string[] = [];
  const created = await registerNewClientUser(
    async (name, args) => {
      calls.push(name);
      assert.equal("p_kind" in args, false);
      return { data: { ok: true, client_id: "c-new", branch_id: "b-new", invite_sent: null, invite_status: null, status: "paused" }, error: null };
    },
    { company: "Depot Co", branchName: "Head office", postcode: "SW1A 1AA", email: "ada@depot.example", role: "member", allBranches: false },
    () => ({}),
  );
  assert.deepEqual(calls, ["admin_create_client_and_user"]);
  assert.equal(created.status, "done");
  assert.equal(accessNotice(created.status === "done" ? created.result : null, "ada@depot.example").message, ACCESS_GRANTED);

  const fallbackCalls: string[] = [];
  const result = await registerNewClientUser(
    async (name) => {
      fallbackCalls.push(name);
      if (name === "admin_create_client_and_user") return { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
      if (name === "admin_create_client") return { data: { ok: true, client_id: "c-new", branch_id: "b-new", status: "paused" }, error: null };
      return { data: null, error: { code: "22023", message: "not a valid UK postcode: ZZ" } };
    },
    { company: "Depot Co", branchName: "Head office", postcode: "SW1A 1AA", email: "ada@depot.example", role: "member", allBranches: false },
    (ids) => preregisterRpcArgs({ email: "ada@depot.example", kind: "client", role: "member", clientId: ids.clientId, branchId: ids.branchId ?? undefined }),
  );
  assert.deepEqual(fallbackCalls, ["admin_create_client_and_user", "admin_create_client", "admin_preregister_user"]);
  assert.deepEqual(result, { status: "created", clientId: "c-new", branchId: "b-new", error: "not a valid UK postcode: ZZ" });
  assert.equal(isMissingClientRpc({ code: "42883", message: "function sales.admin_create_client() does not exist" }), true);
});

test("both create functions missing means new clients are not available yet", async () => {
  const result = await registerNewClientUser(
    async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function sales.admin_create_client in the schema cache" } }),
    { company: "Depot Co", branchName: "Head office", postcode: "SW1A 1AA", email: "ada@depot.example", role: "member", allBranches: false },
    () => ({}),
  );
  assert.deepEqual(result, { status: "unavailable" });
});
