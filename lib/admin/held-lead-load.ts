import type { SupabaseClient } from "@supabase/supabase-js";
import { adminGetLead } from "@/lib/admin/api";

/** Held cards share this cap so opening or refreshing the review queue cannot burst admin_get_lead. */
export const HELD_LEAD_CONCURRENCY = 2;

const payloads = new Map<string, Record<string, unknown>>();
const inflight = new Map<string, Promise<Record<string, unknown>>>();
let generation = 0;
let active = 0;
const waiting: Array<() => void> = [];

export function resetHeldLeadLoads() {
  payloads.clear();
  inflight.clear();
  generation = 0;
  active = 0;
  waiting.length = 0;
}

/** The review queue calls this before it loads again. Older reads may finish, but they cannot fill the cache. */
export function beginHeldLeadRefresh(): number {
  generation += 1;
  payloads.clear();
  inflight.clear();
  return generation;
}

export function heldLeadGeneration(): number {
  return generation;
}

export function cachedHeldLeadPayload(leadId: string): Record<string, unknown> | null {
  return payloads.get(leadId) ?? null;
}

export function forgetHeldLeadPayload(leadId: string) {
  payloads.delete(leadId);
}

function acquire(): Promise<void> {
  if (active < HELD_LEAD_CONCURRENCY) {
    active += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waiting.push(() => {
      active += 1;
      resolve();
    });
  });
}

function release() {
  active -= 1;
  const next = waiting.shift();
  if (next) next();
}

/**
 * One read per lead within the current refresh. The card and the open lead share it.
 * A failure is not cached, so that card can be tried again.
 * A read from an earlier refresh still returns to its caller, but it does not replace newer details.
 */
export function loadHeldLead(supabase: SupabaseClient, leadId: string): Promise<Record<string, unknown>> {
  const cached = payloads.get(leadId);
  if (cached) return Promise.resolve(cached);
  const pending = inflight.get(leadId);
  if (pending) return pending;
  const started = generation;
  const request = acquire()
    .then(() => adminGetLead(supabase, leadId))
    .then((data) => {
      if (started === generation) payloads.set(leadId, data);
      return data;
    })
    .finally(() => {
      release();
      if (inflight.get(leadId) === request) inflight.delete(leadId);
    });
  inflight.set(leadId, request);
  return request;
}
