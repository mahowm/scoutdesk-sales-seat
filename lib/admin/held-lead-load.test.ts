import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  HELD_LEAD_CONCURRENCY,
  loadHeldLead,
  resetHeldLeadLoads,
} from "./held-lead-load";

function client(handler: (leadId: string) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>) {
  return {
    schema() {
      return {
        rpc(_name: string, params?: Record<string, unknown>) {
          return handler(String(params?.p_lead_id ?? ""));
        },
      };
    },
  } as unknown as SupabaseClient;
}

test("twenty held reads never run more than two admin_get_lead calls at once", async () => {
  resetHeldLeadLoads();
  let inFlight = 0;
  let max = 0;
  let started = 0;
  const supabase = client(async (leadId) => {
    started += 1;
    inFlight += 1;
    max = Math.max(max, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 15));
    inFlight -= 1;
    return { data: { lead: { id: leadId } }, error: null };
  });
  const rows = await Promise.all(Array.from({ length: 20 }, (_, index) => loadHeldLead(supabase, `held-${index + 1}`)));
  assert.equal(rows.length, 20);
  assert.equal(started, 20);
  assert.equal(max <= HELD_LEAD_CONCURRENCY, true);
  assert.equal(HELD_LEAD_CONCURRENCY, 2);
});

test("a failed held read does not fail the other leads, and a later read can try again", async () => {
  resetHeldLeadLoads();
  let attempts = 0;
  const supabase = client(async (leadId) => {
    if (leadId === "held-2") {
      attempts += 1;
      if (attempts === 1) return { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } };
    }
    return { data: { lead: { id: leadId } }, error: null };
  });
  const settled = await Promise.allSettled([
    loadHeldLead(supabase, "held-1"),
    loadHeldLead(supabase, "held-2"),
    loadHeldLead(supabase, "held-3"),
  ]);
  assert.equal(settled[0]?.status, "fulfilled");
  assert.equal(settled[1]?.status, "rejected");
  assert.equal(settled[2]?.status, "fulfilled");
  const retried = await loadHeldLead(supabase, "held-2");
  assert.deepEqual(retried, { lead: { id: "held-2" } });
  assert.equal(attempts, 2);
});

test("a second read of the same held lead reuses the first result", async () => {
  resetHeldLeadLoads();
  let started = 0;
  const supabase = client(async (leadId) => {
    started += 1;
    return { data: { lead: { id: leadId } }, error: null };
  });
  const first = await loadHeldLead(supabase, "held-1");
  const second = await loadHeldLead(supabase, "held-1");
  assert.equal(first, second);
  assert.equal(started, 1);
});
