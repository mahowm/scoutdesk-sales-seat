import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ensureFirstMessageCompliance, fitLinkedInConnectNote, NATURAL_OPT_OUT } from "../compliance";
import { buildMailto } from "../sender/mailto";
import {
  allocationTone,
  collectDrafts,
  phoneHiddenReason,
  visibleEmail,
  visiblePhone,
  WHY_THIS_MATTERS,
} from "./present";
import type { LeadDetail } from "./types";

test("the lead heading does not name a client's trade", () => {
  assert.equal(WHY_THIS_MATTERS, "Why this matters for you");
  const source = readFileSync(new URL("../../components/lead-workspace.tsx", import.meta.url), "utf8");
  assert.equal(/van hire/i.test(source), false);
  assert.equal(source.includes("WHY_THIS_MATTERS"), true);
});

test("allocation warnings sit at 80 and 60 days left", () => {
  assert.equal(allocationTone(90), "calm");
  assert.equal(allocationTone(80), "watch");
  assert.equal(allocationTone(61), "watch");
  assert.equal(allocationTone(60), "urgent");
  assert.equal(allocationTone(1), "urgent");
  assert.equal(allocationTone(0), "closed");
  assert.equal(allocationTone(40, true), "closed");
});

test("email is shown only when permitted and verified", () => {
  const verified = { email: "ada@example.com", email_status: "provider_verified" };
  assert.equal(visibleEmail(true, verified), "ada@example.com");
  assert.equal(visibleEmail(true, { ...verified, email_status: "published" }), "ada@example.com");
  assert.equal(visibleEmail(false, verified), null);
  assert.equal(visibleEmail(true, { ...verified, email_status: "unverified" }), null);
  assert.equal(visibleEmail(true, { ...verified, opted_out: true }), null);
  assert.equal(visibleEmail(true, { email: "  ", email_status: "provider_verified" }), null);
});

test("phone is shown only when the lead is TPS/CTPS clear", () => {
  assert.equal(visiblePhone({ phone: "07700 900123", phone_status: "clear" }), "07700 900123");
  assert.equal(visiblePhone({ phone: "07700 900123", phone_status: "tps" }), null);
  assert.equal(visiblePhone({ phone: "07700 900123", phone_status: "tps_expired" }), null);
  assert.equal(visiblePhone({ phone: "07700 900123", phone_status: "clear", opted_out: true }), null);
  assert.match(phoneHiddenReason({ phone: "07700 900123", phone_status: "tps_expired" }) ?? "", /expired/i);
  assert.equal(phoneHiddenReason({ phone: "07700 900123", phone_status: "clear" }), null);
  assert.doesNotMatch(phoneHiddenReason({ phone: "07700 900123", phone_status: "listed_tps" }) ?? "", /07700|900123/);
});

test("a first message keeps an existing opt-out and adds one when it is missing", () => {
  const kept = ensureFirstMessageCompliance("Hello.\nReply opt out if you prefer.");
  assert.equal(kept.appended, false);
  assert.match(kept.text, /opt out/);
  const added = ensureFirstMessageCompliance("Hello from the depot.");
  assert.equal(added.appended, true);
  assert.match(added.text, /publicly available information/);
  assert.match(added.text, /opt out/);
  const again = ensureFirstMessageCompliance(added.text);
  assert.equal(again.appended, false);
});

test("a LinkedIn connection note stays within 300 and uses one short opt-out", () => {
  const added = fitLinkedInConnectNote("Hello from the depot.");
  assert.ok(added.length <= 300);
  assert.ok(added.endsWith(NATURAL_OPT_OUT));
  assert.equal(added.includes("publicly available"), false);
  assert.equal(fitLinkedInConnectNote(added), added);

  const kept = "Hello from the depot. If it's not for you, just say and I won't chase.";
  assert.equal(fitLinkedInConnectNote(kept), kept);

  const formal = 'Hello from the depot. Reply with "opt out" if you prefer.';
  const formalFit = fitLinkedInConnectNote(formal);
  assert.equal(formalFit, formal);
  assert.equal(formalFit.includes(NATURAL_OPT_OUT), false);

  const sentence = "This is a full sentence about the depot.";
  const many = Array.from({ length: 12 }, () => sentence).join(" ");
  const trimmed = fitLinkedInConnectNote(many);
  assert.ok(trimmed.length <= 300);
  assert.ok(trimmed.endsWith(NATURAL_OPT_OUT));
  assert.match(trimmed, /depot\.\n\nIf it's not for you/);

  const words = Array.from({ length: 80 }, () => "fleet").join(" ");
  const wordFit = fitLinkedInConnectNote(words);
  assert.ok(wordFit.length <= 300);
  assert.ok(wordFit.endsWith(NATURAL_OPT_OUT));
  const body = wordFit.slice(0, wordFit.length - NATURAL_OPT_OUT.length).trim();
  assert.match(body, /fleet$/);
  assert.equal(body.includes("flee "), false);

  const withOpt = `${many} If you would rather I did not, reply opt out.`;
  const keptLong = fitLinkedInConnectNote(withOpt);
  assert.ok(keptLong.length <= 300);
  assert.match(keptLong, /opt out\.$/);
  assert.equal(keptLong.includes(NATURAL_OPT_OUT), false);
  assert.match(keptLong, /depot\./);
});

test("mailto keeps a short body and drops a huge one onto the clipboard path", () => {
  const short = buildMailto("ada@example.com", "Hello", "A short note");
  assert.equal(short.bodyInHref, true);
  assert.match(short.href, /^mailto:ada%40example.com\?/);
  const long = buildMailto("ada@example.com", "Hello", "x".repeat(2000));
  assert.equal(long.bodyInHref, false);
  assert.doesNotMatch(long.href, /body=/);
});

test("locked leads do not surface drafts", () => {
  const lead: LeadDetail = {
    published_lead_id: "p",
    lead_id: "l",
    client_id: "c",
    locked: true,
    contacts: [
      {
        person_id: "person",
        name: "Ada",
        assets: { linkedin_connect_note: "Hello there" },
      },
    ],
  };
  assert.deepEqual(collectDrafts(lead), []);
});
