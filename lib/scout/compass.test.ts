import assert from "node:assert/strict";
import test from "node:test";
import { CALL_REQUEST_MISSING, callRequestCanNotify } from "./call-request";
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
  assert.match(prompt, /Request a call/);
  assert.match(prompt, /```suggestions/);
  assert.match(prompt, /cannot send email/i);
  assert.match(prompt, /No website on file|Website yoursite/);
});

test("a call request cannot notify staff with the RPCs this portal has", () => {
  assert.equal(callRequestCanNotify(), false);
  assert.equal(CALL_REQUEST_MISSING.length, 3);
  assert.match(CALL_REQUEST_MISSING.join(" "), /list, count and mark read/);
  assert.match(CALL_REQUEST_MISSING.join(" "), /no mail sender/);
  assert.match(CALL_REQUEST_MISSING.join(" "), /comment_sequence/);
});
