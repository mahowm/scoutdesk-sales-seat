import assert from "node:assert/strict";
import test from "node:test";
import { callRequestEnabled, callRequestGuidance, requestCallArgs, requestCallOutcome } from "./call-request";
import { buildSystemPrompt } from "./prompt";
import { isBuildIntent, NOT_SURE, SCOUT_INTRO, SKIP, SOMETHING_ELSE, splitSuggestions, staticIntro, TELL_ME_MORE } from "./suggestions";
import { chooseWebsiteBrief, contextWithWebsite, keyPageUrls, mentionedWebsite, recordedClientWebsite, websiteSummary } from "./website";
import { memoryStore, websiteMemoryFrom } from "./idempotency";

test("a website brief stays for the session and a repeat build does not need the model", async () => {
  const stored = { url: "https://yoursite.co.uk", brief: "Website yoursite.co.uk\n/: We fit roofs." };
  const again = chooseWebsiteBrief({ stored, site: stored.url, given: false, fetched: "" });
  assert.equal(again, stored.brief);
  assert.equal(again.toLowerCase().includes("no website"), false);
  const store = memoryStore();
  const memory = websiteMemoryFrom(store);
  await memory.remember("user-1", "session-1", stored);
  assert.equal((await memory.recall("user-1", "session-1"))?.brief, stored.brief);
  assert.equal(isBuildIntent("build it"), true);
  assert.equal(isBuildIntent("Who is your ideal client?"), false);
});

test("the opening card is one greeting with one time estimate", () => {
  assert.match(SCOUT_INTRO, /Hi, I'm Scout/);
  assert.match(SCOUT_INTRO, /ScoutDesk/);
  assert.match(SCOUT_INTRO, /about 20 minutes/);
  assert.equal(SCOUT_INTRO.includes("15 to 20"), false);
  assert.equal(SCOUT_INTRO.includes("Scout Desk"), false);
  assert.equal(staticIntro({ booting: true, edition: "v2", hasAssistant: false, hasLockedIntro: false }), "loading");
  assert.equal(staticIntro({ booting: false, edition: "v2", hasAssistant: false, hasLockedIntro: false }), null);
  assert.equal(staticIntro({ booting: false, edition: "v2", hasAssistant: true, hasLockedIntro: true }), null);
  assert.equal(staticIntro({ booting: false, edition: "v1", hasAssistant: false, hasLockedIntro: false }), "v1");
  assert.equal(staticIntro({ booting: false, edition: "v1", hasAssistant: true, hasLockedIntro: false }), null);
});

test("suggestions are stripped from the reply and the two fixed chips are added", () => {
  const split = splitSuggestions("Who do you sell to?\n```suggestions\n[\"Owners\",\"Directors\",\"Something else…\",\"Tell me more\"]\n```");
  assert.equal(split.reply, "Who do you sell to?");
  assert.deepEqual(split.suggestions, ["Owners", "Directors", SOMETHING_ELSE, TELL_ME_MORE]);
  assert.equal(TELL_ME_MORE, "I'll add more");
  assert.equal(split.reply.includes("suggestions"), false);
  const open = splitSuggestions("Would anyone outside the company see that happen?");
  assert.deepEqual(open.suggestions, [NOT_SURE, SKIP, SOMETHING_ELSE, TELL_ME_MORE]);
  assert.deepEqual(splitSuggestions("Here is the draft.").suggestions, []);
  const move1 = splitSuggestions("Have I got that right?\n```suggestions\n[\"Yes, that's us\",\"Close, but…\",\"Not really\"]\n```");
  assert.deepEqual(move1.suggestions, ["Yes, that's us", "Close, but…", "Not really"]);
  const noSite = splitSuggestions("What do you sell?\n```suggestions\n[\"I'll paste the website\",\"I'll describe it\",\"We don't have a site\"]\n```");
  assert.deepEqual(noSite.suggestions, ["I'll paste the website", "I'll describe it", "We don't have a site"]);
});

test("a homepage yields up to two key pages and a short brief", () => {
  const html = `<a href="/about">About</a><a href="https://other.example/about">Elsewhere</a><a href="/services">Services</a><a href="/blog/1">Blog</a>`;
  assert.deepEqual(keyPageUrls(html, "https://yoursite.co.uk/"), [
    "https://yoursite.co.uk/about",
    "https://yoursite.co.uk/services",
  ]);
  const brief = websiteSummary("yoursite.co.uk", [
    { url: "https://yoursite.co.uk/", text: "We fit roofs for owners. Call us." },
    { url: "https://yoursite.co.uk/about", text: "Family firm in Leeds." },
  ]);
  assert.match(brief, /Website yoursite\.co\.uk/);
  assert.match(brief, /We fit roofs/);
  assert.equal(mentionedWebsite("https://yoursite.co.uk/about."), "https://yoursite.co.uk/about");
  assert.equal(mentionedWebsite("yoursite.co.uk"), "https://yoursite.co.uk");
  assert.equal(recordedClientWebsite({
    context: { client: { website: "" } },
    memberships: [{ client_id: "75bca105-7e57-433f-8c08-8cb08e37b6ec", client_website: "qualintro.co.uk" }],
    clientId: "75bca105-7e57-433f-8c08-8cb08e37b6ec",
  }), "https://qualintro.co.uk");
  assert.equal(recordedClientWebsite({
    context: { client: { website: "https://from-context.example" } },
    memberships: [{ client_id: "c1", client_website: "other.example" }],
    clientId: "c1",
  }), "https://from-context.example");
  assert.equal(recordedClientWebsite({ context: { client: {} }, memberships: [{ client_id: "c1", client_website: "" }] }), "");
  const filled = contextWithWebsite({ client: { name: "Qualintro" } }, "https://qualintro.co.uk") as { client: { website: string } };
  assert.equal(filled.client.website, "https://qualintro.co.uk");
});

test("Scout is told to use the site, the call button, and choices", () => {
  const prompt = buildSystemPrompt({ preRead: "Website yoursite.co.uk\n/: We fit roofs.", memory: "{}" });
  assert.match(prompt, /I had a look at their site/);
  assert.match(prompt, /welcome email/);
  assert.equal(prompt.includes("Request a call"), false);
  const withCall = buildSystemPrompt({ preRead: "Website yoursite.co.uk\n/: We fit roofs.", memory: "{}", callRequest: true });
  assert.match(withCall, /Request a call/);
  assert.match(prompt, /```suggestions/);
  assert.match(prompt, /cannot send email/i);
  assert.match(prompt, /Saying "build it" saves the lead pipeline/);
  assert.equal(prompt.includes("press Submit"), false);
  assert.match(prompt, /ScoutDesk setup specialist/);
  assert.match(prompt, /Do not introduce yourself again/);
  assert.match(prompt, /I'll add more/);
  assert.equal(prompt.includes("15 to 20 minutes"), false);
  assert.equal(prompt.includes("your ScoutDesk setup specialist. I'll build your lead sequence"), false);
  assert.match(prompt, /ScoutDesk/);
  assert.equal(prompt.includes("Scout Desk"), false);
  assert.match(prompt, /No website on file|Website yoursite/);
});

test("call requests stay off unless the env flag is on, and the RPC result is shown as returned", () => {
  assert.equal(callRequestEnabled({}), false);
  assert.equal(callRequestEnabled({ SCOUT_CALL_REQUEST_ENABLED: "false" }), false);
  assert.equal(callRequestEnabled({ SCOUT_CALL_REQUEST_ENABLED: "true" }), true);
  assert.equal(callRequestGuidance(false).includes("Request a call"), false);
  assert.match(callRequestGuidance(false), /welcome email/);
  assert.match(callRequestGuidance(false), /account contact/);
  assert.match(callRequestGuidance(true), /Request a call/);
  assert.deepEqual(requestCallArgs({ phone: " 07700 900000 ", preferredTime: " Tomorrow ", note: " Requested from the Scout chat. ", clientId: "client-1" }), {
    p_phone: "07700 900000",
    p_preferred_time: "Tomorrow",
    p_note: "Requested from the Scout chat.",
    p_client_id: "client-1",
  });
  assert.equal("p_client_id" in requestCallArgs({ phone: "07700 900000", preferredTime: "Tomorrow" }), false);
  assert.equal(requestCallOutcome({ error: { message: "function request_call does not exist", code: "42883" }, data: null }).ok, false);
  assert.equal(requestCallOutcome({ error: { message: "no", code: "42501" }, data: null }).message, "You can't request a call on this account.");
  assert.equal(requestCallOutcome({ error: { message: "phone is too long", code: "22023" }, data: null }).field, "phone");
  assert.match(requestCallOutcome({ error: { message: "slow", code: "PT429", hint: "retry_after_seconds=120" }, data: null }).message, /2 minutes/);
  assert.equal(requestCallOutcome({ error: null, data: { ok: true, request_id: "r1" } }).message, "Thanks, we've let the team know and someone will call you at your preferred time.");
});
