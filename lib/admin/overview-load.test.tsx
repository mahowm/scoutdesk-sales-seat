import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminApiError } from "./api";
import {
  isOverviewTimeout,
  OVERVIEW_TIMEOUT_MESSAGE,
  overviewErrorMessage,
  overviewNullableCount,
} from "./overview-load";
import { Button, Notice } from "@/components/ui";

const page = readFileSync(new URL("../../app/admin/page.tsx", import.meta.url), "utf8");

test("a null company-check or scheduled-job count is Unavailable, and a real 0 stays 0", () => {
  assert.equal(overviewNullableCount(null), "Unavailable");
  assert.equal(overviewNullableCount(0), "0");
  assert.equal(overviewNullableCount(4), "4");
  assert.equal(overviewNullableCount(undefined), "—");
  assert.match(page, /overviewNullableCount\(review\.company_reviews_open\)/);
  assert.match(page, /key === "cron_runs_failed" \? overviewNullableCount\(count\)/);
});

test("an overview timeout asks staff to try again, and other errors stay as they are", () => {
  const timeout = new AdminApiError("canceling statement due to statement timeout", "57014");
  assert.equal(isOverviewTimeout(timeout), true);
  assert.equal(overviewErrorMessage(timeout), OVERVIEW_TIMEOUT_MESSAGE);
  assert.equal(OVERVIEW_TIMEOUT_MESSAGE, "The overview took too long to load. Please try again.");
  const other = new AdminApiError("Could not load the overview.", "XX000");
  assert.equal(isOverviewTimeout(other), false);
  assert.equal(overviewErrorMessage(other), "Could not load the overview.");

  const html = renderToStaticMarkup(
    <div>
      <Notice tone="danger">{OVERVIEW_TIMEOUT_MESSAGE}</Notice>
      <Button>Try again</Button>
    </div>,
  );
  assert.match(html, /The overview took too long to load\. Please try again\./);
  assert.match(html, /Try again/);
  assert.match(page, /Try again/);
  assert.match(page, /setAttempt/);
  assert.equal(page.includes("setTimeout"), false);
  assert.equal(page.includes("setInterval"), false);
});
