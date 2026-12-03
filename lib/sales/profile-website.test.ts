import assert from "node:assert/strict";
import test from "node:test";
import { companyWebsiteFields, normaliseWebsite, profileWebsiteEnabled, upsertProfileArgs, websiteInputIssue, websitesToSave } from "./profile-website";

const profile = {
  display_name: "Ada",
  job_title: "Owner",
  area_covered: "Leeds",
  phone: "",
  linkedin_url: "",
  about: "",
  products_focus: "",
  tone_preferences: "",
  sign_off: "",
  languages: [] as string[],
};

test("the website flag stays off, and a profile save omits p_website until it is on", () => {
  assert.equal(profileWebsiteEnabled({}), false);
  assert.equal(profileWebsiteEnabled({ PROFILE_WEBSITE_ENABLED: "true" }), true);
  const off = upsertProfileArgs(profile, null, { enabled: false, value: "yoursite.co.uk", clientId: "c1" });
  assert.equal("p_website" in off, false);
  assert.equal("p_client_id" in off, false);
  const on = upsertProfileArgs(profile, null, { enabled: true, value: "yoursite.co.uk", clientId: "c1" });
  assert.equal(on.p_website, "https://yoursite.co.uk");
  assert.equal(on.p_client_id, "c1");
  const cleared = upsertProfileArgs(profile, null, { enabled: true, value: "  ", clientId: "c1" });
  assert.equal(cleared.p_website, "");
  assert.equal(normaliseWebsite("https://yoursite.co.uk"), "https://yoursite.co.uk");
  assert.equal(websiteInputIssue(""), null);
  assert.match(websiteInputIssue("not a url") || "", /website/);
  assert.match(websiteInputIssue("x".repeat(210)) || "", /200/);
  const fields = companyWebsiteFields([
    { client_id: "c1", client_name: "Qualintro", client_website: "qualintro.co.uk", can_edit_website: false },
    { client_id: "c2", client_name: "North", client_website: "north.example", can_edit_website: true },
    { client_id: "  ", client_name: "Skip" },
  ]);
  assert.deepEqual(fields, [
    { clientId: "c1", clientName: "Qualintro", website: "qualintro.co.uk", canEdit: false },
    { clientId: "c2", clientName: "North", website: "north.example", canEdit: true },
  ]);
  assert.deepEqual(websitesToSave(fields), [{ clientId: "c2", website: "north.example" }]);
  assert.deepEqual(websitesToSave(fields.filter((item) => !item.canEdit)), []);
});
