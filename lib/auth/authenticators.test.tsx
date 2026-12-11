import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AuthenticatorPanel } from "@/components/auth/authenticator-panel";
import { AuthenticatorPicker } from "@/components/auth/authenticator-picker";
import { AuthenticatorSection } from "@/components/auth/your-authenticators";
import {
  abandonedTotpIds,
  authenticatorActionError,
  challengeSelection,
  deviceNameIssue,
  enrolFriendlyName,
  enrolTotpFactor,
  factorToDropOnCancel,
  LAST_AUTHENTICATOR_REASON,
  mayUnenroll,
  nextAuthenticatorName,
  removeBlockedReason,
  unverifiedTotpIds,
  type AuthenticatorFactor,
} from "./authenticators";

const panel = readFileSync(new URL("../../components/auth/authenticator-panel.tsx", import.meta.url), "utf8");
const addAnother = readFileSync(new URL("../../components/auth/your-authenticators.tsx", import.meta.url), "utf8");
const helpers = readFileSync(new URL("./authenticators.ts", import.meta.url), "utf8");
const signIn = readFileSync(new URL("../../app/mfa/page.tsx", import.meta.url), "utf8");

function factor(partial: Partial<AuthenticatorFactor> & { id: string }): AuthenticatorFactor {
  return { factor_type: "totp", status: "verified", friendly_name: "ScoutDesk", created_at: "2026-03-15T12:00:00.000Z", ...partial };
}

test("setup cleanup unenrolls only unverified authenticator factors", () => {
  const factors = [
    factor({ id: "live", status: "verified" }),
    factor({ id: "draft", status: "unverified", friendly_name: "ScoutDesk 2" }),
    factor({ id: "phone", status: "unverified", factor_type: "phone" }),
    factor({ id: "blank", status: "", factor_type: "totp" }),
    { id: "missing", factor_type: "totp" },
  ];
  assert.deepEqual(unverifiedTotpIds(factors), ["draft"]);
  assert.deepEqual(abandonedTotpIds(factors, "ScoutDesk 2"), ["draft"]);
  assert.deepEqual(abandonedTotpIds(factors, "scoutdesk 2"), ["draft"]);
  assert.deepEqual(abandonedTotpIds(factors, "ScoutDesk"), []);
  assert.equal(factorToDropOnCancel("live", factors), null);
  assert.equal(factorToDropOnCancel("draft", factors), "draft");
  assert.equal(factorToDropOnCancel("phone", factors), null);
  assert.equal(factorToDropOnCancel("missing", factors), null);
  assert.equal(factorToDropOnCancel(null, factors), null);
  assert.match(helpers, /unverifiedTotpIds\(factors\)/);
  assert.match(panel, /enrolTotpFactor/);
  assert.match(addAnother, /enrolTotpFactor/);
  assert.equal(panel.includes('status !== "verified"'), false);
  assert.equal(helpers.includes('status !== "verified"'), false);
});

test("one verified factor keeps today's sign-in challenge, with no picker", () => {
  const only = factor({ id: "only", last_challenged_at: "2026-06-01T00:00:00.000Z" });
  const choice = challengeSelection([only]);
  assert.equal(choice.factor, only);
  assert.equal(choice.pick, false);
  assert.equal(challengeSelection(undefined).factor, undefined);
  assert.equal(challengeSelection([]).pick, false);

  const hidden = renderToStaticMarkup(createElement(AuthenticatorPicker, {
    factors: choice.pick ? [only] : [],
    value: only.id,
    onChange() {},
  }));
  assert.equal(hidden, "");
  const one = renderToStaticMarkup(createElement(AuthenticatorPicker, {
    factors: [only],
    value: only.id,
    onChange() {},
  }));
  assert.equal(one, "");

  const screen = renderToStaticMarkup(createElement(AuthenticatorPanel, {
    supabase: {} as SupabaseClient,
    mode: "challenge",
    onVerified() {},
  }));
  assert.equal(screen.includes("<select"), false);
  assert.equal(screen.includes("Which authenticator"), false);
  assert.match(screen, /Six-digit code/);
  assert.match(screen, />Continue</);
  assert.equal(screen.includes("Turn on authenticator"), false);

  assert.equal(panel.includes("challengeSelection(data?.totp)"), true);
  assert.equal(panel.includes("setChoices(choice.pick ? data?.totp ?? [] : [])"), true);
  assert.equal(signIn.includes("Which authenticator"), false);
  assert.match(signIn, /Enter the six-digit code from your authenticator app/);
  assert.match(signIn, /<AuthenticatorPanel/);
});

test("two verified factors can be chosen, defaulting to the most recently used", () => {
  const older = factor({ id: "old", friendly_name: "ScoutDesk", last_challenged_at: "2026-01-01T00:00:00.000Z" });
  const newer = factor({ id: "new", friendly_name: "Work phone", last_challenged_at: "2026-06-01T00:00:00.000Z" });
  const choice = challengeSelection([older, newer]);
  assert.equal(choice.pick, true);
  assert.equal(choice.factor?.id, "new");

  const unused = challengeSelection([
    factor({ id: "first", friendly_name: "ScoutDesk" }),
    factor({ id: "second", friendly_name: "Tablet" }),
  ]);
  assert.equal(unused.factor?.id, "first");

  const invalid = challengeSelection([
    factor({ id: "bad", friendly_name: "ScoutDesk", last_challenged_at: "not-a-date" }),
    factor({ id: "good", friendly_name: "Tablet", last_challenged_at: "2026-06-01T00:00:00.000Z" }),
  ]);
  assert.equal(invalid.factor?.id, "good");

  const html = renderToStaticMarkup(createElement(AuthenticatorPicker, {
    factors: [older, newer],
    value: choice.factor?.id ?? "",
    onChange() {},
  }));
  assert.match(html, /<select/);
  assert.match(html, /Which authenticator/);
  assert.match(html, /ScoutDesk/);
  assert.match(html, /Work phone/);
  assert.match(html, /value="new"/);
});

test("your authenticators lists the name and the date, and keeps the last one", () => {
  const one = renderToStaticMarkup(createElement(AuthenticatorSection, {
    factors: [factor({ id: "a", friendly_name: "ScoutDesk", created_at: "2026-03-15T12:00:00.000Z" })],
    onAdd() {},
    onRemove() {},
  }));
  assert.match(one, /Your authenticators/);
  assert.match(one, /ScoutDesk/);
  assert.match(one, /Added 15 Mar 2026/);
  assert.match(one, /disabled/);
  assert.match(one, new RegExp(LAST_AUTHENTICATOR_REASON));
  assert.equal(removeBlockedReason(1), LAST_AUTHENTICATOR_REASON);
  assert.equal(mayUnenroll({ verifiedCount: 1, currentLevel: "aal2" }), false);

  const two = renderToStaticMarkup(createElement(AuthenticatorSection, {
    factors: [
      factor({ id: "a", friendly_name: "ScoutDesk", created_at: "2026-03-15T12:00:00.000Z" }),
      factor({ id: "b", friendly_name: "Work phone", created_at: "2026-04-02T12:00:00.000Z" }),
    ],
    onAdd() {},
    onRemove() {},
  }));
  assert.match(two, /Work phone/);
  assert.match(two, /Added 2 Apr 2026/);
  assert.equal(two.includes("disabled"), false);
  assert.equal(two.includes(LAST_AUTHENTICATOR_REASON), false);
  assert.equal(mayUnenroll({ verifiedCount: 2, currentLevel: "aal2" }), true);
  assert.equal(mayUnenroll({ verifiedCount: 2, currentLevel: "aal1" }), false);
  assert.equal(mayUnenroll({ verifiedCount: 2, currentLevel: null }), false);
});

test("the next device name skips names already in use", () => {
  assert.equal(nextAuthenticatorName([]), "ScoutDesk 2");
  assert.equal(nextAuthenticatorName(["ScoutDesk"]), "ScoutDesk 2");
  assert.equal(nextAuthenticatorName(["ScoutDesk", "ScoutDesk 2"]), "ScoutDesk 3");
  assert.equal(nextAuthenticatorName(["scoutdesk 2", "ScoutDesk 3"]), "ScoutDesk 4");
  const full = ["ScoutDesk", ...Array.from({ length: 999 }, (_, index) => `ScoutDesk ${index + 2}`)];
  assert.match(nextAuthenticatorName(full, new Date("2026-12-08T11:04:00Z")), /ScoutDesk 8 Dec 2026, 11:04/);
  const live = factor({ id: "live", friendly_name: "ScoutDesk" });
  const leftover = factor({ id: "left", status: "unverified", friendly_name: "ScoutDesk 2" });
  assert.equal(enrolFriendlyName([live]), "ScoutDesk 2");
  assert.equal(enrolFriendlyName([live], "ScoutDesk"), "ScoutDesk 2");
  assert.equal(enrolFriendlyName([live], "Work phone"), "Work phone");
  assert.equal(enrolFriendlyName([live, leftover], "", [], true), "ScoutDesk 3");
  assert.equal(deviceNameIssue("  ", []), "Give this authenticator a name.");
  assert.equal(deviceNameIssue("Work phone", [factor({ id: "a" })]), null);
  assert.equal(
    deviceNameIssue("ScoutDesk 2", [factor({ id: "a", friendly_name: "ScoutDesk 2" })]),
    "That name is already in use. Try another.",
  );
  assert.equal(
    deviceNameIssue("ScoutDesk 2", [factor({ id: "draft", status: "unverified", friendly_name: "ScoutDesk 2" })]),
    null,
  );
  assert.equal(authenticatorActionError("AAL2 required to enroll a new factor"), "Confirm your authenticator, then try again.");
  assert.equal(
    authenticatorActionError('A factor with the friendly name "ScoutDesk 2" for this user already exists'),
    "That name is already in use. Try another.",
  );
  assert.match(authenticatorActionError("Maximum number of verified factors reached"), /as many authenticators/);
});

test("a second authenticator is enrolled under a name that is not already in use", async () => {
  const live = factor({ id: "live", friendly_name: "ScoutDesk" });
  const leftover = factor({ id: "left", status: "unverified", friendly_name: "scoutdesk 2" });
  const phone = factor({ id: "phone", status: "unverified", factor_type: "phone", friendly_name: "Mobile" });
  const stored = [live, leftover, phone];
  const dropped: string[] = [];
  const enrolled: string[] = [];
  let block = true;
  const mfa = {
    async listFactors() {
      return { data: { all: stored.map((item) => ({ ...item })) }, error: null };
    },
    async unenroll({ factorId }: { factorId: string }) {
      dropped.push(factorId);
      return { error: null };
    },
    async enroll({ friendlyName }: { factorType: "totp"; friendlyName: string }) {
      enrolled.push(friendlyName);
      if (block && friendlyName.toLowerCase() === "scoutdesk 2") {
        block = false;
        return { data: null, error: { message: 'A factor with the friendly name "ScoutDesk 2" for this user already exists' } };
      }
      return { data: { id: "new", type: "totp" as const, totp: { qr_code: "qr", secret: "secret" } }, error: null };
    },
  };

  const second = await enrolTotpFactor(mfa as never, { preferred: "ScoutDesk 2" });
  assert.equal(second.ok, true);
  if (second.ok) assert.equal(second.name, "ScoutDesk 3");
  assert.deepEqual(enrolled, ["ScoutDesk 2", "ScoutDesk 3"]);
  assert.deepEqual(dropped, ["left", "left"]);
  assert.equal(dropped.includes("live"), false);
  assert.equal(dropped.includes("phone"), false);

  const refused = await enrolTotpFactor(
    {
      ...mfa,
      async enroll() {
        return { data: null, error: { message: "should not enrol" } };
      },
    } as never,
    { preferred: "ScoutDesk" },
  );
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.equal(refused.error, "That name is already in use. Try another.");

  const renamed = await enrolTotpFactor(
    {
      async listFactors() {
        return { data: { all: [live] }, error: null };
      },
      async unenroll() {
        return { error: null };
      },
      async enroll() {
        return { data: { id: "new", type: "totp" as const, totp: { qr_code: "qr", secret: "secret", uri: "otpauth://x" } }, error: null };
      },
    } as never,
    { preferred: "ScoutDesk", renameIfTaken: true },
  );
  assert.equal(renamed.ok, true);
  if (renamed.ok) assert.equal(renamed.name, "ScoutDesk 2");
});
