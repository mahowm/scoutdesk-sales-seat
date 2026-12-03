import assert from "node:assert/strict";
import test from "node:test";
import { emailSignOffExample } from "./sign-off";

test("the email sign-off example uses the profile name, title and company", () => {
  assert.equal(emailSignOffExample({
    name: "Rodrigo Torres",
    title: "Head of Sales",
    company: "Qualintro",
  }), "Best wishes,\nRodrigo Torres\nHead of Sales, Qualintro");
  assert.equal(emailSignOffExample({ name: "Ada", title: "", company: "North" }), "Best wishes,\nAda\nNorth");
  assert.equal(emailSignOffExample({ name: "  ", title: null, company: null }), "Best wishes,");
});
