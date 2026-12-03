import assert from "node:assert/strict";
import test from "node:test";
import { documentTitle, pageNameForPath } from "./page-title";

test("each desk route keeps its own title, including on first paint of leads", () => {
  assert.equal(pageNameForPath("/leads"), "Leads");
  assert.equal(pageNameForPath("/leads/"), "Leads");
  assert.equal(pageNameForPath("/leads/abc"), "Lead");
  assert.equal(documentTitle("/leads"), "Leads · Scout Desk");
  assert.equal(pageNameForPath("/leads") === "Setup", false);
  assert.equal(pageNameForPath("/today"), "Today");
  assert.equal(pageNameForPath("/sequences"), "Sequences");
  assert.equal(pageNameForPath("/sequences/SEQ-1"), "Sequence");
  assert.equal(pageNameForPath("/queue"), "LinkedIn messages");
  assert.equal(pageNameForPath("/profile"), "Profile");
  assert.equal(pageNameForPath("/preferences"), "Preferences");
  assert.equal(pageNameForPath("/login"), "Sign in");
  assert.equal(pageNameForPath("/onboarding"), "Setup");
  assert.equal(documentTitle("/onboarding"), "Setup · Scout Desk");
  assert.equal(pageNameForPath("/"), null);
  assert.equal(documentTitle("/"), "Scout Desk");
});
