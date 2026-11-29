import assert from "node:assert/strict";
import test from "node:test";
import { adminAccess, isActAsHistoryRefused, postAuthDestination, staffMayOpen } from "./routing";

test("staff with no client row land on the admin console, not onboarding or leads", () => {
  assert.equal(
    postAuthDestination({
      profileError: "not a client user",
      onboardingRequired: true,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/admin",
  );
  assert.equal(
    postAuthDestination({
      profileError: "NOT A CLIENT USER",
      onboardingRequired: false,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/admin",
  );
});

test("a client still reaches onboarding or leads", () => {
  assert.equal(
    postAuthDestination({
      profileError: null,
      onboardingRequired: true,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/onboarding",
  );
  assert.equal(
    postAuthDestination({
      profileError: null,
      onboardingRequired: true,
      onboardingSkipped: true,
      actAsActive: false,
    }),
    "/leads",
  );
  assert.equal(
    postAuthDestination({
      profileError: null,
      onboardingRequired: false,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/leads",
  );
});

test("an active act-as session opens the target's normal pages", () => {
  assert.equal(
    postAuthDestination({
      profileError: null,
      onboardingRequired: true,
      onboardingSkipped: false,
      actAsActive: true,
    }),
    "/onboarding",
  );
  assert.equal(
    postAuthDestination({
      profileError: null,
      onboardingRequired: false,
      onboardingSkipped: false,
      actAsActive: true,
    }),
    "/leads",
  );
});

test("staff without a session stay in the admin console", () => {
  assert.equal(staffMayOpen("/admin", true), true);
  assert.equal(staffMayOpen("/admin/leads", true), true);
  assert.equal(staffMayOpen("/admin/act-as", true), true);
  assert.equal(staffMayOpen("/admin/clients/abc", true), true);
  assert.equal(staffMayOpen("/leads", true), false);
  assert.equal(staffMayOpen("/leads/abc", true), false);
  assert.equal(staffMayOpen("/onboarding", true), false);
  assert.equal(staffMayOpen("/queue", true), false);
  assert.equal(staffMayOpen("/act-as/history", true), false);
  assert.equal(staffMayOpen("/leads", false), true);
});

test("the admin console refuses anyone who is not staff", () => {
  assert.equal(adminAccess({ isStaff: true, pathname: "/admin" }), "allow");
  assert.equal(adminAccess({ isStaff: true, pathname: "/admin/review" }), "allow");
  assert.equal(adminAccess({ isStaff: true, pathname: "/admin/clients/1" }), "allow");
  assert.equal(adminAccess({ isStaff: true, pathname: "/admin/act-as" }), "allow");
  assert.equal(adminAccess({ isStaff: false, pathname: "/admin" }), "forbidden");
  assert.equal(adminAccess({ isStaff: false, pathname: "/admin/leads" }), "forbidden");
  assert.equal(adminAccess({ isStaff: false, pathname: "/admin/act-as" }), "forbidden");
  assert.equal(adminAccess({ isStaff: false, pathname: "/admin/act-as/history" }), "forbidden");
  assert.equal(adminAccess({ isStaff: false, pathname: "/leads" }), "allow");
  assert.equal(adminAccess({ isStaff: false, pathname: "/act-as/history" }), "allow");
});

test("act-as history is hidden when the call is refused", () => {
  assert.equal(isActAsHistoryRefused("client admins only"), true);
  assert.equal(isActAsHistoryRefused("not a client user"), true);
  assert.equal(isActAsHistoryRefused("lead not found"), false);
});
