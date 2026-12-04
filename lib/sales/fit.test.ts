import assert from "node:assert/strict";
import test from "node:test";
import { emptyGlance } from "@/lib/admin/bdm-lead";
import {
  CONTACT_HELD_LINE,
  contactState,
  contactsOpen,
  draftRevealsContact,
  fetchFitStatus,
  fetchFitStatuses,
  glanceForFit,
  parseFitStatus,
} from "./fit";
import type { DraftView } from "./present";

test("only fit opens contact details, and a failed call stays closed", async () => {
  assert.equal(parseFitStatus("fit"), "fit");
  assert.equal(parseFitStatus("not_fit"), "not_fit");
  assert.equal(parseFitStatus("unassessed"), "unassessed");
  assert.equal(parseFitStatus("yes"), null);
  assert.equal(contactsOpen("fit"), true);
  assert.equal(contactsOpen("not_fit"), false);
  assert.equal(contactsOpen("unassessed"), false);
  assert.equal(contactsOpen(null), false);
  assert.equal(contactState(null, "lead-1"), "pending");
  const open = new Map([["lead-1", "fit" as const]]);
  assert.equal(contactState(open, "lead-1"), "open");
  assert.equal(contactState(open, "lead-2"), "held");
  assert.equal(contactState(new Map(), "lead-1"), "held");
  assert.match(CONTACT_HELD_LINE, /good fit/);
  assert.doesNotMatch(CONTACT_HELD_LINE, /vendor|complian|fullenrich|apollo/i);

  const failed = {
    schema: () => ({
      rpc: async () => ({ data: null, error: { message: "down", code: "XX000" } }),
    }),
  };
  assert.equal((await fetchFitStatuses(failed as never, ["a", "b"], null)).size, 0);
  assert.equal(await fetchFitStatus(failed as never, "a", "session-1"), "unassessed");

  const seen: unknown[] = [];
  const ok = {
    schema: () => ({
      rpc: async (name: string, args: { p_lead_ids?: string[]; p_act_as_session?: string | null }) => {
        seen.push({ name, args });
        return {
          data: (args.p_lead_ids ?? []).map((id) => ({ lead_id: id, fit_status: id === "b" ? "fit" : "not_fit" })),
          error: null,
        };
      },
    }),
  };
  const map = await fetchFitStatuses(ok as never, ["a", "b", "a", ""], "act-1");
  assert.equal(map.get("a"), "not_fit");
  assert.equal(map.get("b"), "fit");
  assert.equal(seen.length, 1);
  assert.equal((seen[0] as { name: string }).name, "lead_fit_statuses");
  assert.deepEqual((seen[0] as { args: { p_lead_ids: string[]; p_act_as_session: string } }).args.p_lead_ids, ["a", "b"]);
  assert.equal((seen[0] as { args: { p_act_as_session: string } }).args.p_act_as_session, "act-1");
});

test("a held lead keeps the company switchboard and drops personal counts", () => {
  const counts = emptyGlance();
  counts.decisionMakers = 2;
  counts.linkedin = 1;
  counts.verifiedEmails = 1;
  counts.callableMobiles = 1;
  counts.switchboards = 1;
  counts.withheldPhones = 1;
  const held = glanceForFit(counts, false);
  assert.equal(held.switchboards, 1);
  assert.equal(held.decisionMakers, null);
  assert.equal(held.linkedin, null);
  assert.equal(held.verifiedEmails, null);
  assert.equal(held.callableMobiles, null);
  assert.equal(held.withheldPhones, null);
  assert.equal(glanceForFit(counts, true).decisionMakers, 2);
});

test("drafts that name a person or show a number stay hidden until the lead fits", () => {
  const named: DraftView = {
    id: "1",
    asset: "email",
    channel: "email",
    title: "Email",
    subject: "Hello",
    body: "A note about the contract.",
    personId: "p1",
    personName: "Ada",
    firstMessage: true,
    overLimit: false,
  };
  const call: DraftView = { ...named, personId: null, personName: null, asset: "phone_card", channel: "call", body: "Call the office." };
  const company: DraftView = { ...named, personId: null, personName: null, body: "The contract starts in June." };
  assert.equal(draftRevealsContact(named), true);
  assert.equal(draftRevealsContact(call), true);
  assert.equal(draftRevealsContact(company), false);
  assert.equal(draftRevealsContact({ ...company, body: "Ring 07700 900123." }), true);
});
