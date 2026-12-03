import assert from "node:assert/strict";
import test from "node:test";
import { emailSignatureExample, profileExtraLabel } from "./sign-off";

test("the email signature example uses the profile name, title and company", () => {
  assert.equal(emailSignatureExample({
    name: "Rodrigo Torres",
    title: "Head of Sales",
    company: "Qualintro",
  }), "Best wishes,\nRodrigo Torres\nHead of Sales, Qualintro");
  assert.equal(emailSignatureExample({ name: "Ada", title: "", company: "North" }), "Best wishes,\nAda\nNorth");
  assert.equal(emailSignatureExample({ name: "  ", title: null, company: null }), "Best wishes,");
  assert.equal(profileExtraLabel("sign_off"), "email signature");
  assert.equal(profileExtraLabel("tone_preferences"), "tone preferences");
});
