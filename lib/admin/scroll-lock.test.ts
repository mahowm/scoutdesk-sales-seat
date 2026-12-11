import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { lockPageScroll, pageScrollLockDepth, resetPageScrollLock } from "./scroll-lock";

const reviewBoard = readFileSync(new URL("../../components/admin/review-board.tsx", import.meta.url), "utf8");
const confirmDialog = readFileSync(new URL("../../components/admin/confirm.tsx", import.meta.url), "utf8");

function installDocument() {
  const previous = globalThis.document;
  const body = { overflow: "" };
  const html = { overflow: "" };
  globalThis.document = { body: { style: body }, documentElement: { style: html } } as Document;
  return {
    body,
    html,
    restore() {
      resetPageScrollLock();
      if (previous === undefined) {
        delete (globalThis as { document?: Document }).document;
      } else {
        globalThis.document = previous;
      }
    },
  };
}

test("body scroll is restored after Send back succeeds, fails and is cancelled", () => {
  const page = installDocument();
  try {
    const cancel = lockPageScroll();
    assert.equal(page.body.overflow, "hidden");
    assert.equal(page.html.overflow, "hidden");
    cancel();
    assert.equal(page.body.overflow, "");
    assert.equal(page.html.overflow, "");
    assert.equal(pageScrollLockDepth(), 0);

    page.body.overflow = "auto";
    const failedSheet = lockPageScroll();
    const failedDialog = lockPageScroll();
    assert.equal(page.body.overflow, "hidden");
    failedDialog();
    try {
      throw new Error("Not saved.");
    } catch {
      failedSheet();
    }
    assert.equal(page.body.overflow, "auto");
    assert.equal(pageScrollLockDepth(), 0);

    const sheet = lockPageScroll();
    const dialog = lockPageScroll();
    dialog();
    assert.equal(page.body.overflow, "hidden");
    sheet();
    sheet();
    assert.equal(page.body.overflow, "auto");
    assert.equal(page.html.overflow, "");
    assert.equal(pageScrollLockDepth(), 0);
  } finally {
    page.restore();
  }
});

test("the review sheet and the send-back dialog release the lock when they unmount", () => {
  assert.equal(reviewBoard.includes("document.body.style.overflow"), false);
  assert.match(reviewBoard, /<PageScrollLock \/>/);
  assert.match(confirmDialog, /<PageScrollLock \/>/);
  assert.match(reviewBoard, /touch-pan-y/);
  assert.match(reviewBoard, /aria-label="Bulk actions"/);
  assert.equal(reviewBoard.includes("backdrop-blur"), false);
  assert.match(reviewBoard, /}, \[supabase, tick\]\)/);
});
