import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadFeedbackReasons, pickerReasons, reasonOptionsFor } from "./feedback-reasons";
import { recordOutcomeArgs } from "./outcome-args";

/** Live `public.feedback_reasons` on acfiaikhcinohretgtks: no applies_to column. */
const LIVE_REASONS = [
  { code: "not_icp", label: "Not our type of customer", is_active: true, sort_order: 10 },
  { code: "too_small", label: "Too small", is_active: true, sort_order: 20 },
  { code: "too_large", label: "Too large", is_active: true, sort_order: 30 },
  { code: "wrong_region", label: "Outside our area", is_active: true, sort_order: 40 },
  { code: "existing_customer", label: "Already a customer", is_active: true, sort_order: 50 },
  { code: "competitor", label: "Competitor or partner", is_active: true, sort_order: 60 },
  { code: "bad_contact", label: "Wrong or outdated contact", is_active: true, sort_order: 70 },
  { code: "bad_timing", label: "Bad timing", is_active: true, sort_order: 80 },
  { code: "duplicate", label: "Duplicate", is_active: true, sort_order: 90 },
  { code: "other", label: "Other", is_active: true, sort_order: 100 },
  { code: "bounced", label: "Email bounced", is_active: true, sort_order: 110 },
];

/** Staging after 0067 on cwjfwoepwuqyusumwfqn. */
const STAGING_REASONS = [
  { code: "not_icp", label: "Not our type of customer", is_active: true, sort_order: 10, applies_to: ["lost"] },
  { code: "too_small", label: "Too small", is_active: true, sort_order: 20, applies_to: ["rejected", "lost"] },
  { code: "wrong_sector", label: "Wrong sector", is_active: true, sort_order: 22, applies_to: ["rejected", "lost"] },
  { code: "too_large", label: "Too large", is_active: true, sort_order: 30, applies_to: ["lost"] },
  { code: "wrong_region", label: "Outside our area", is_active: true, sort_order: 40, applies_to: ["lost"] },
  { code: "too_far_from_branch", label: "Too far from a branch", is_active: true, sort_order: 42, applies_to: ["rejected", "lost"] },
  { code: "existing_customer", label: "Already a customer", is_active: true, sort_order: 50, applies_to: ["rejected", "lost"] },
  { code: "competitor", label: "Competitor or partner", is_active: true, sort_order: 60, applies_to: ["lost"] },
  { code: "locked_in_supplier", label: "Has a supplier, locked in", is_active: true, sort_order: 62, applies_to: ["rejected", "lost"] },
  { code: "bad_contact", label: "Wrong or outdated contact", is_active: true, sort_order: 70, applies_to: ["lost"] },
  { code: "wrong_person", label: "Wrong person found", is_active: true, sort_order: 72, applies_to: ["rejected", "lost"] },
  { code: "bad_timing", label: "Wrong timing: too early or too late", is_active: true, sort_order: 80, applies_to: ["rejected", "lost"] },
  { code: "signal_wrong", label: "Signal was wrong or out of date", is_active: true, sort_order: 85, applies_to: ["rejected"] },
  { code: "duplicate", label: "Duplicate", is_active: true, sort_order: 90, applies_to: ["lost"] },
  { code: "other", label: "Other", is_active: true, sort_order: 100, applies_to: ["lost"] },
  { code: "bounced", label: "Email bounced", is_active: true, sort_order: 110, applies_to: ["bad_data"] },
];

const LIVE_CODES = LIVE_REASONS.map((row) => row.code);

test("with applies_to, Reject and Lost show only the reasons for that event", () => {
  const rejected = reasonOptionsFor(STAGING_REASONS, "rejected");
  const lost = reasonOptionsFor(STAGING_REASONS, "lost");

  assert.deepEqual(
    rejected.map((option) => option.value),
    [
      "too_small",
      "wrong_sector",
      "too_far_from_branch",
      "existing_customer",
      "locked_in_supplier",
      "wrong_person",
      "bad_timing",
      "signal_wrong",
    ],
  );
  assert.deepEqual(
    lost.map((option) => option.value),
    [
      "not_icp",
      "too_small",
      "wrong_sector",
      "too_large",
      "wrong_region",
      "too_far_from_branch",
      "existing_customer",
      "competitor",
      "locked_in_supplier",
      "bad_contact",
      "wrong_person",
      "bad_timing",
      "duplicate",
      "other",
    ],
  );
  assert.equal(rejected.some((option) => option.value === "signal_wrong"), true);
  assert.equal(lost.some((option) => option.value === "signal_wrong"), false);
  assert.equal(rejected.some((option) => option.value === "bounced"), false);
  assert.equal(lost.some((option) => option.value === "bounced"), false);
  assert.equal(
    rejected.find((option) => option.value === "bad_timing")?.label,
    "Wrong timing: too early or too late",
  );
});

test("without applies_to, Reject and Lost show every reason", () => {
  const shuffled = [...LIVE_REASONS].reverse();
  assert.deepEqual(
    reasonOptionsFor(shuffled, "rejected").map((option) => option.value),
    LIVE_CODES,
  );
  assert.deepEqual(
    reasonOptionsFor(shuffled, "lost").map((option) => option.value),
    LIVE_CODES,
  );
  assert.equal(reasonOptionsFor(LIVE_REASONS, "lost").find((option) => option.value === "bad_timing")?.label, "Bad timing");
});

test("a null or missing applies_to on any row shows every reason", () => {
  const rows = [
    { code: "too_small", label: "Too small", sort_order: 20, applies_to: ["rejected"] },
    { code: "not_icp", label: "Not our type of customer", sort_order: 10, applies_to: null },
  ];
  assert.deepEqual(
    reasonOptionsFor(rows, "lost").map((option) => option.value),
    ["not_icp", "too_small"],
  );

  const missing = rows.map((row) => {
    const copy = { ...row } as Record<string, unknown>;
    delete copy.applies_to;
    return copy;
  });
  assert.deepEqual(
    reasonOptionsFor(missing, "rejected").map((option) => option.value),
    ["not_icp", "too_small"],
  );
});

test("inactive rows stay out, and the saved value remains the existing code", () => {
  const rows = [
    ...STAGING_REASONS,
    { code: "retired_code", label: "Retired", is_active: false, sort_order: 1, applies_to: ["rejected", "lost"] },
  ];
  const rejected = reasonOptionsFor(rows, "rejected");
  assert.equal(rejected.some((option) => option.value === "retired_code"), false);
  const timing = rejected.find((option) => option.value === "bad_timing");
  assert.ok(timing);
  assert.equal(
    recordOutcomeArgs({ publishedLeadId: "p1", event: "rejected", reasonCode: timing.value }, null).p_reason_code,
    "bad_timing",
  );
});

test("a failed read, including a missing applies_to column, keeps the unfiltered fallback", () => {
  const fallback = [
    { value: "not_icp", label: "Not our type of customer" },
    { value: "bad_timing", label: "Bad timing" },
  ];
  assert.deepEqual(pickerReasons(null, "rejected", fallback), []);
  assert.deepEqual(
    pickerReasons({ ok: false }, "lost", fallback),
    fallback,
  );
  assert.deepEqual(
    pickerReasons({ ok: true, rows: LIVE_REASONS }, "rejected", fallback).map((option) => option.value),
    LIVE_CODES,
  );
});

test("the reason read selects every column and does not name applies_to", async () => {
  const seen: { table?: string; columns?: string } = {};
  const supabase = {
    from(table: string) {
      seen.table = table;
      return {
        select(columns: string) {
          seen.columns = columns;
          return Promise.resolve({
            data: null,
            error: { message: "column feedback_reasons.applies_to does not exist", code: "42703" },
          });
        },
      };
    },
  } as unknown as SupabaseClient;

  const failed = await loadFeedbackReasons(supabase);
  assert.deepEqual(failed, { ok: false });
  assert.equal(seen.table, "feedback_reasons");
  assert.equal(seen.columns, "*");

  const ok = await loadFeedbackReasons({
    from() {
      return {
        select() {
          return Promise.resolve({ data: LIVE_REASONS, error: null });
        },
      };
    },
  } as unknown as SupabaseClient);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual(
      reasonOptionsFor(ok.rows, "lost").map((option) => option.value),
      LIVE_CODES,
    );
  }
});
