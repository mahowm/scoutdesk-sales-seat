import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { clearLeadPreviewCache, loadClientPreview } from "./lead-preview";

const preview = readFileSync(new URL("../../components/admin/bdm-preview.tsx", import.meta.url), "utf8");
const board = readFileSync(new URL("../../components/admin/review-board.tsx", import.meta.url), "utf8");

function supabase(calls: string[]) {
  return {
    schema() {
      return {
        rpc(name: string) {
          calls.push(name);
          const builder = {
            abortSignal() {
              return builder;
            },
            then(onFulfilled: (value: { data: Record<string, unknown>; error: null }) => unknown) {
              return Promise.resolve({
                data: { company_name: "Northwind", headline: "Fleet", preview: { visible_to_viewer: true } },
                error: null,
              }).then(onFulfilled);
            },
          };
          return builder;
        },
      };
    },
  } as unknown as SupabaseClient;
}

test("the client view is loaded once and reused for the next open", async () => {
  clearLeadPreviewCache();
  const calls: string[] = [];
  const client = supabase(calls);
  const first = await loadClientPreview(client, "lead-1", null);
  const second = await loadClientPreview(client, "lead-1", null);
  assert.equal(first, second);
  assert.deepEqual(calls, ["admin_preview_lead_as"]);
  await loadClientPreview(client, "lead-1", "user-2");
  assert.deepEqual(calls, ["admin_preview_lead_as", "admin_preview_lead_as"]);
  assert.equal(calls.includes("admin_get_lead"), false);
});

test("opening a review lead uses the client view, and the queue is not reloaded for it", () => {
  assert.match(preview, /loadClientPreview/);
  assert.equal(preview.includes("adminGetLead"), false);
  assert.match(preview, /viewerVisibilityLine/);
  assert.match(board, /prefetchIds/);
  assert.equal((board.match(/<HeldLeadPanel/g) ?? []).length, 1);
  assert.match(board, /hold_reason/);
});
