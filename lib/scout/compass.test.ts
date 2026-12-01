import assert from "node:assert/strict";
import test from "node:test";
import { callRequestEnabled, callRequestGuidance, requestCallArgs, requestCallOutcome } from "./call-request";
import { buildSystemPrompt } from "./prompt";
import { SCOUT_INTRO, SOMETHING_ELSE, splitSuggestions, TELL_ME_MORE } from "./suggestions";
import { keyPageUrls, mentionedWebsite, websiteSummary } from "./website";

test("the opening card is the Compass intro", () => {
  assert.match(SCOUT_INTRO, /Hi, I'm Scout/);
  assert.match(SCOUT_INTRO, /15 to 20 minutes/);
  assert.match(SCOUT_INTRO, /draft sequence/);
});

test("suggestions are stripped from the reply and the two fixed chips are added", () => {
  const split = splitSuggestions("Who do you sell to?\n```suggestions\n[\"Owners\",\"Directors\",\"Something else…\",\"Tell me more\"]\n```");
  assert.equal(split.reply, "Who do you sell to?");
  assert.deepEqual(split.suggestions, ["Owners", "Directors", SOMETHING_ELSE, TELL_ME_MORE]);
  assert.equal(split.reply.includes("suggestions"), false);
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
