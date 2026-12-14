import assert from "node:assert/strict";
import test from "node:test";
import { AUDIENCE_SIZE_ISSUE, audienceSizeIssue, normaliseAudienceMaxSize, withNormalisedAudienceSize } from "@/lib/scout/v2/audience-size";
import { normaliseOutgoingOp, validateEditOps } from "@/lib/scout/v2/edit-ops";
import { alignHandoff, handoffSaveIssue } from "@/lib/scout/v2/submit";
import type { HandoffSequence } from "@/lib/scout/handoff";

const watchlist = (maxSize: unknown, where: "internal" | "top" = "internal") => ({
  key: "w_audience",
  lane: "buying_moments",
  type: "watchlist",
  client_label: "Who we watch",
  ...(where === "internal" ? { internal: { audience: { sic_prefixes: ["70229"], max_size: maxSize } } } : { audience: { max_size: maxSize } }),
});

const pipeline = (maxSize: unknown): HandoffSequence => ({
  name: "TUPE advisers",
  client_label: "TUPE advisers",
  audience_summary: "Advisers",
  settings: { start_mode: "audience_led", watchlist_action: "wait_for_signal", qualification_rules: { list_spec: { sic_prefixes: ["70229"] } } },
  steps: [watchlist(maxSize), { key: "f_fit", lane: "good_fit", type: "qualify", client_label: "Check the fit" }],
} as unknown as HandoffSequence);

test("whole numbers from 1 to 2000 and a missing size are kept as they are", () => {
  for (const value of [1, 2, 500, 2000]) assert.deepEqual(normaliseAudienceMaxSize(value), { ok: true, changed: false, value });
  assert.deepEqual(normaliseAudienceMaxSize(undefined), { ok: true, changed: false, value: undefined });
  assert.deepEqual(normaliseAudienceMaxSize(null), { ok: true, changed: false, value: null });
});

test("no limit is kept in any spelling and written one way", () => {
  assert.deepEqual(normaliseAudienceMaxSize("no limit"), { ok: true, changed: false, value: "no limit" });
  for (const value of ["No Limit", "NO_LIMIT", "no-limit", "nolimit", " none ", "None"]) {
    assert.deepEqual(normaliseAudienceMaxSize(value), { ok: true, changed: true, value: "no limit" });
  }
});

test("a numeric string in range becomes the number", () => {
  assert.deepEqual(normaliseAudienceMaxSize("500"), { ok: true, changed: true, value: 500 });
  assert.deepEqual(normaliseAudienceMaxSize(" 2000 "), { ok: true, changed: true, value: 2000 });
  assert.deepEqual(normaliseAudienceMaxSize("1"), { ok: true, changed: true, value: 1 });
});

test("out of range, fractional and wrong-typed sizes are refused", () => {
  for (const value of [0, 2001, -5, 10.5, Number.NaN, Number.POSITIVE_INFINITY, "0", "2001", "-5", "10.5", "lots", "", "  ", true, false, [], [100], {}, { max_staff: 100 }, { max_size: 100 }, { value: 100 }]) {
    assert.deepEqual(normaliseAudienceMaxSize(value), { ok: false, issue: AUDIENCE_SIZE_ISSUE }, JSON.stringify(value));
  }
});

test("an object like max_staff is never read as a list size, and the issue says why", () => {
  assert.equal(audienceSizeIssue(watchlist({ max_staff: 100 })), AUDIENCE_SIZE_ISSUE);
  assert.match(AUDIENCE_SIZE_ISSUE, /not the size of the companies/);
  const untouched = withNormalisedAudienceSize(watchlist({ max_staff: 100 })) as unknown as { internal: { audience: { max_size: unknown } } };
  assert.deepEqual(untouched.internal.audience.max_size, { max_staff: 100 });
});

test("a step's size is checked wherever the audience sits", () => {
  assert.equal(audienceSizeIssue(watchlist(100)), null);
  assert.equal(audienceSizeIssue(watchlist(2001, "top")), AUDIENCE_SIZE_ISSUE);
  assert.equal(audienceSizeIssue({ key: "s", type: "signal" }), null);
  const fixed = withNormalisedAudienceSize(watchlist("250", "top"));
  assert.equal((fixed as unknown as { audience: { max_size: unknown } }).audience.max_size, 250);
});

test("initial build: the save is refused before anything is sent for a bad size", () => {
  for (const value of [0, 2001, -5, 10.5, { max_staff: 100 }, "lots"]) {
    const aligned = alignHandoff(pipeline(value));
    assert.equal(aligned.error, AUDIENCE_SIZE_ISSUE, JSON.stringify(value));
    assert.equal(handoffSaveIssue(pipeline(value)), AUDIENCE_SIZE_ISSUE, JSON.stringify(value));
  }
});

test("initial build: valid sizes pass and a numeric string is saved as a number", () => {
  for (const value of [1, 2000, "no limit"]) {
    const aligned = alignHandoff(pipeline(value));
    assert.equal(aligned.error, null, JSON.stringify(value));
    assert.equal(handoffSaveIssue(pipeline(value)), null);
  }
  const aligned = alignHandoff(pipeline("500"));
  assert.equal(aligned.error, null);
  const row = (aligned.sequence.steps as unknown as Array<{ key: string; internal?: { audience?: { max_size?: unknown } } }>).find((step) => step.key === "w_audience");
  assert.equal(row?.internal?.audience?.max_size, 500);
  const none = alignHandoff(pipeline("None"));
  const noneRow = (none.sequence.steps as unknown as Array<{ key: string; internal?: { audience?: { max_size?: unknown } } }>).find((step) => step.key === "w_audience");
  assert.equal(noneRow?.internal?.audience?.max_size, "no limit");
});

test("initial build: a draft shown on screen reports the problem instead of failing", () => {
  const aligned = alignHandoff(pipeline({ max_staff: 100 }), { mode: "draft" });
  assert.equal(aligned.error, null);
  assert.equal(aligned.issues.includes(AUDIENCE_SIZE_ISSUE), true);
});

const add = (maxSize: unknown) => ({
  change_summary: "Add an audience step",
  ops: [{ op: "add", lane: "buying_moments", step: { key: "w_audience", type: "watchlist", client_label: "Who we watch", internal: { audience: { max_size: maxSize } } } }],
});

test("edit chat: a bad size is refused with a plain issue and never reaches the engine", () => {
  for (const value of [0, 2001, -5, 10.5, { max_staff: 100 }, "lots", true]) {
    const checked = validateEditOps(add(value), { vocabulary: undefined });
    assert.equal(checked.issues.includes(AUDIENCE_SIZE_ISSUE), true, JSON.stringify(value));
  }
});

test("edit chat: valid sizes pass, and a numeric string is sent as a number", () => {
  for (const value of [1, 2000, "no limit"]) {
    assert.equal(validateEditOps(add(value)).issues.includes(AUDIENCE_SIZE_ISSUE), false, JSON.stringify(value));
  }
  const checked = validateEditOps(add("500"));
  assert.equal(checked.issues.includes(AUDIENCE_SIZE_ISSUE), false);
  const sent = normaliseOutgoingOp(checked.ops[0]);
  assert.equal(((sent.step as { internal: { audience: { max_size: unknown } } }).internal.audience).max_size, 500);
  const spelled = normaliseOutgoingOp(validateEditOps(add("NO_LIMIT")).ops[0]);
  assert.equal(((spelled.step as { internal: { audience: { max_size: unknown } } }).internal.audience).max_size, "no limit");
});
