import assert from "node:assert/strict";
import test from "node:test";
import { authRedirect } from "@/lib/auth/guard";
import { LEGACY_REDIRECTS, legacyLeadPipelinePath } from "@/lib/routing/legacy-redirects";
import { sessionRedirect } from "@/lib/routing/session-redirect";
import {
  CLIENT_NAV,
  adminAccess,
  clientCopyOmitsSpend,
  clientHomeDuringActAs,
  isInternalSpendLabel,
  isActAsHistoryRefused,
  shouldListActAsHistory,
  postAuthDestination,
  seatHeaderLine,
  sidebarIdentity,
  shellFor,
  staffMayOpen,
} from "./routing";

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
    "/today",
  );
  assert.equal(
    postAuthDestination({
      profileError: null,
      onboardingRequired: false,
      onboardingSkipped: false,
      actAsActive: false,
    }),
    "/today",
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
    "/today",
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

test("act-as never renders the admin layout", () => {
  assert.equal(shellFor({ actAsActive: true, pathname: "/admin", isStaff: true }), "client");
  assert.equal(shellFor({ actAsActive: true, pathname: "/admin/spend", isStaff: true }), "client");
  assert.equal(shellFor({ actAsActive: true, pathname: "/leads", isStaff: true }), "client");
  assert.equal(shellFor({ actAsActive: false, pathname: "/admin", isStaff: true }), "admin");
  assert.equal(clientHomeDuringActAs("/admin", true), "/today");
  assert.equal(clientHomeDuringActAs("/admin/overview", true), "/today");
  assert.equal(clientHomeDuringActAs("/leads", true), null);
  assert.equal(
    postAuthDestination({
      profileError: "not a client user",
      onboardingRequired: false,
      onboardingSkipped: false,
      actAsActive: true,
    }),
    "/today",
  );
  assert.equal(seatHeaderLine("member", "Dawsongroup Vans"), "Member · Dawsongroup Vans");
  assert.equal(seatHeaderLine("admin", "Opshand"), "Account owner · Opshand");
  assert.equal(seatHeaderLine("admin", "Opshand").includes("ADMIN"), false);
  assert.equal(CLIENT_NAV.some((item) => item.href.startsWith("/admin")), false);
  assert.deepEqual(sidebarIdentity({ displayName: " Ada ", role: "admin", companyName: " North Roofs " }), { person: "Ada", role: "Account owner", company: "North Roofs" });
  assert.deepEqual(sidebarIdentity({ displayName: "  ", role: "", companyName: "" }), { person: null, role: null, company: null });
});

test("old linkedin and support addresses land on the gated pages", () => {
  assert.deepEqual(LEGACY_REDIRECTS.map((item) => [item.source, item.destination, item.permanent]), [
    ["/linkedin", "/queue", true],
    ["/support-access", "/act-as/history", true],
    ["/sequences", "/lead-pipelines", true],
    ["/sequences/:path*", "/lead-pipelines/:path*", true],
    ["/admin/sequences", "/admin/lead-pipelines", true],
    ["/admin/sequences/:path*", "/admin/lead-pipelines/:path*", true],
    ["/admin/act-as", "/admin/users", true],
    ["/admin/actions", "/admin/tasks", true],
  ]);
  assert.equal(authRedirect({ path: "/queue", aal: null }), "/login");
  assert.equal(authRedirect({ path: "/act-as/history", aal: null }), "/login");
  assert.equal(authRedirect({ path: "/queue", aal: "aal1" }), null);
  assert.equal(authRedirect({ path: "/act-as/history", aal: "aal1" }), null);
  assert.equal(legacyLeadPipelinePath("/sequences"), "/lead-pipelines");
  assert.equal(legacyLeadPipelinePath("/sequences/SEQ-1"), "/lead-pipelines/SEQ-1");
  assert.equal(legacyLeadPipelinePath("/admin/sequences"), "/admin/lead-pipelines");
  assert.equal(legacyLeadPipelinePath("/admin/sequences/ver-1"), "/admin/lead-pipelines/ver-1");
  assert.equal(legacyLeadPipelinePath("/lead-pipelines"), null);
  assert.equal(legacyLeadPipelinePath("/admin/sequences-extra"), null);
  assert.equal(sessionRedirect({ pathname: "/admin/sequences", search: "", aal: "aal1" })?.location, "/mfa?next=%2Fadmin%2Flead-pipelines");
  assert.equal(sessionRedirect({ pathname: "/admin/sequences/ver-1", search: "", aal: "aal1" })?.location, "/mfa?next=%2Fadmin%2Flead-pipelines%2Fver-1");
  assert.equal(sessionRedirect({ pathname: "/sequences", search: "?scout=1", aal: null })?.location, "/login?next=%2Flead-pipelines%3Fscout%3D1");
  assert.equal(sessionRedirect({ pathname: "/sequences/SEQ-1", search: "", aal: null })?.location, "/login?next=%2Flead-pipelines%2FSEQ-1");
  assert.equal(sessionRedirect({ pathname: "/today", search: "", aal: null })?.location, "/login");
  assert.equal(sessionRedirect({ pathname: "/sequences", search: "?scout=1", aal: "aal1" })?.location, "/lead-pipelines?scout=1");
  assert.equal(sessionRedirect({ pathname: "/admin/sequences/ver-1", search: "", aal: "aal2" })?.location, "/admin/lead-pipelines/ver-1");
  assert.equal(sessionRedirect({ pathname: "/today", search: "", aal: "aal1" }), null);
  assert.equal(staffMayOpen("/queue", true), false);
  assert.equal(staffMayOpen("/act-as/history", true), false);
});

test("no spend appears in client views", () => {
  const labels = CLIENT_NAV.map((item) => item.label);
  assert.equal(clientCopyOmitsSpend(labels), true);
  assert.equal(clientCopyOmitsSpend(["Leads", "Spend today", "Credits"]), false);
  assert.equal(isInternalSpendLabel("Deal value"), false);
});

test("act-as history is hidden when the call is refused", () => {
  assert.equal(isActAsHistoryRefused("client admins only"), true);
  assert.equal(isActAsHistoryRefused("not a client user"), true);
  assert.equal(isActAsHistoryRefused("lead not found"), false);
  assert.equal(shouldListActAsHistory({ role: "admin", actingAs: false }), true);
  assert.equal(shouldListActAsHistory({ role: "member", actingAs: false }), false);
  assert.equal(shouldListActAsHistory({ role: "approver", actingAs: false }), false);
  assert.equal(shouldListActAsHistory({ role: "admin", actingAs: true }), false);
  assert.equal(shouldListActAsHistory({ role: null, actingAs: false }), false);
});
