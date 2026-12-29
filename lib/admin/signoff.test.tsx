import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AdminProvider } from "@/components/admin/context";
import { HeldCardActions } from "@/components/admin/held-decisions";
import { LeadActions } from "@/components/admin/lead-actions";
import { ReworkStageChoice } from "@/components/admin/rework-stage";
import type { AdminCan } from "@/lib/admin/access";
import {
  bulkRelease,
  cardRelease,
  emptySelectionRelease,
  leadIsApproved,
  leadIsPublished,
  releaseLabel,
  releaseLead,
  releaseSteps,
  reworkStageChoice,
  signoffRpcArgs,
} from "@/lib/admin/signoff";

const can: AdminCan = {
  read: true,
  signoff: true,
  lead_actions: false,
  manage_users: false,
  settings: false,
  publish: false,
};

const reviewBoard = readFileSync(new URL("../../components/admin/review-board.tsx", import.meta.url), "utf8");
const leadActions = readFileSync(new URL("../../components/admin/lead-actions.tsx", import.meta.url), "utf8");
const heldActions = readFileSync(new URL("../../components/admin/held-decisions.tsx", import.meta.url), "utf8");

const adminCan: AdminCan = { ...can, lead_actions: true, publish: true };
const operatorCan: AdminCan = { ...can, lead_actions: true };

function renderActions(role: string, ability: AdminCan, props: { held?: boolean; alreadyApproved?: boolean; published?: boolean } = {}) {
  return renderToStaticMarkup(
    <AdminProvider value={{ supabase: {} as SupabaseClient, whoami: { user_id: "staff", email: null, display_name: null, role, can: ability } }}>
      <LeadActions leadId="lead-1" clientName="Qualintro" {...props} />
    </AdminProvider>,
  );
}

test("send back defaults to rewriting the message and can find contacts again", () => {
  assert.equal(reworkStageChoice(undefined), "draft_card");
  assert.equal(reworkStageChoice("draft_card"), "draft_card");
  assert.equal(reworkStageChoice("contact_find"), "contact_find");
  assert.equal(reworkStageChoice("somewhere else"), "draft_card");
  assert.deepEqual(signoffRpcArgs({ leadId: "lead-1", decision: "revise", note: "  Needs a clearer buyer  " }), {
    p_lead_id: "lead-1",
    p_decision: "revise",
    p_note: "Needs a clearer buyer",
    p_rework_stage: "draft_card",
  });
  assert.equal(
    signoffRpcArgs({ leadId: "lead-1", decision: "revise", note: "No one to call", reworkStage: "contact_find" }).p_rework_stage,
    "contact_find",
  );
  assert.equal(signoffRpcArgs({ leadId: "lead-1", decision: "approve" }).p_rework_stage, undefined);
  assert.equal(signoffRpcArgs({ leadId: "lead-1", decision: "reject", note: "Not a fit" }).p_rework_stage, undefined);

  const choice = renderToStaticMarkup(<ReworkStageChoice value="draft_card" onChange={() => {}} />);
  assert.match(choice, /Send back to/);
  assert.match(choice, /Rewrite the message/);
  assert.match(choice, /Find contacts again/);
  assert.match(choice, /value="draft_card"/);
  assert.match(choice, /checked="" value="draft_card"/);

  const contacts = renderToStaticMarkup(<ReworkStageChoice value="contact_find" onChange={() => {}} />);
  assert.match(contacts, /checked="" value="contact_find"/);
  assert.doesNotMatch(contacts, /checked="" value="draft_card"/);
});

test("the review board and the lead page both send the chosen stage", () => {
  assert.match(reviewBoard, /ReworkStageChoice/);
  assert.match(reviewBoard, /decision === "revise" \? reworkStage/);
  assert.match(leadActions, /ReworkStageChoice/);
  assert.match(leadActions, /decision === "revise" \? reworkStage/);

  const html = renderToStaticMarkup(
    <AdminProvider value={{ supabase: {} as SupabaseClient, whoami: { user_id: "staff", email: null, display_name: null, role: "qa", can } }}>
      <LeadActions leadId="lead-1" />
    </AdminProvider>,
  );
  assert.match(html, /Send back/);
  assert.match(html, /Rewrite the message/);
  assert.match(html, /Find contacts again/);
  assert.match(html, /checked="" value="draft_card"/);

  const hidden = renderToStaticMarkup(
    <AdminProvider value={{ supabase: {} as SupabaseClient, whoami: { user_id: "staff", email: null, display_name: null, role: "operator", can: { ...can, signoff: false } } }}>
      <LeadActions leadId="lead-1" />
    </AdminProvider>,
  );
  assert.equal(hidden.includes("Rewrite the message"), false);
});

test("approve and publish follows the role, and a failed publish stays honest", async () => {
  assert.deepEqual(releaseSteps(cardRelease({ canSignoff: true, canPublish: true, queue: "awaiting_signoff" })), ["approve", "publish"]);
  assert.deepEqual(releaseSteps(cardRelease({ canSignoff: true, canPublish: false, queue: "awaiting_signoff" })), ["approve"]);
  assert.equal(cardRelease({ canSignoff: true, canPublish: true, queue: "approved_awaiting_publish" }), "publish");
  assert.equal(cardRelease({ canSignoff: true, canPublish: false, queue: "approved_awaiting_publish" }), "none");
  assert.equal(cardRelease({ canSignoff: true, canPublish: true, queue: "on_hold", held: true }), "none");
  assert.equal(cardRelease({ canSignoff: false, canPublish: false, queue: "awaiting_signoff" }), "none");
  assert.equal(emptySelectionRelease({ canSignoff: true, canPublish: true, filter: "approved_unpublished" }), "publish");
  assert.equal(emptySelectionRelease({ canSignoff: true, canPublish: false, filter: "approved_unpublished" }), "none");
  assert.equal(emptySelectionRelease({ canSignoff: true, canPublish: true, filter: "on_hold" }), "none");
  assert.equal(bulkRelease(["approve_and_publish", "publish"]), "approve_and_publish");
  assert.equal(bulkRelease(["publish", "publish"]), "publish");
  assert.equal(bulkRelease(["approve"]), "approve");
  assert.equal(bulkRelease(["none", "none"]), "none");
  assert.equal(releaseLabel("approve_and_publish", 2), "Approve and publish (2)");
  assert.equal(releaseLabel("publish"), "Publish");

  const calls: string[] = [];
  const published = await releaseLead({
    steps: ["approve", "publish"],
    approve: async () => { calls.push("approve"); },
    publish: async () => { calls.push("publish"); },
  });
  assert.deepEqual(calls, ["approve", "publish"]);
  assert.equal(published.ok, true);
  assert.equal(published.message, "Approved and published.");

  const partial = await releaseLead({
    steps: ["approve", "publish"],
    approve: async () => { calls.push("approve-again"); },
    publish: async () => { throw new Error("Headline required."); },
  });
  assert.equal(partial.ok, false);
  assert.equal(partial.approvedOnly, true);
  assert.equal(partial.message, "Approved, but not published. Headline required.");
  assert.equal(calls.includes("approve-again"), true);

  const blocked = await releaseLead({
    steps: ["approve", "publish"],
    approve: async () => { throw new Error("Not ready to publish."); },
    publish: async () => { throw new Error("should not publish"); },
  });
  assert.equal(blocked.approvedOnly, false);
  assert.equal(blocked.message, "Not ready to publish.");
  assert.equal(blocked.message.includes("should not publish"), false);

  let operatorPublished = false;
  const operator = await releaseLead({
    steps: releaseSteps(cardRelease({ canSignoff: true, canPublish: false, queue: "awaiting_signoff" })),
    approve: async () => {},
    publish: async () => { operatorPublished = true; },
  });
  assert.equal(operatorPublished, false);
  assert.equal(operator.message, "Approved. Not published.");

  const waiting = await releaseLead({
    steps: ["publish"],
    approve: async () => { throw new Error("should not approve"); },
    publish: async () => {},
  });
  assert.equal(waiting.message, "Published.");
});

test("the lead page offers approve and publish to admins only", () => {
  const admin = renderActions("admin", adminCan);
  assert.match(admin, /Approve and publish/);
  assert.equal(admin.includes(">Publish<"), false);

  const qa = renderActions("qa", can);
  assert.match(qa, />Approve</);
  assert.equal(qa.includes("Approve and publish"), false);
  assert.equal(qa.includes("Publish"), false);

  const operator = renderActions("operator", operatorCan);
  assert.match(operator, />Approve</);
  assert.equal(operator.includes("Publish"), false);

  const approved = renderActions("admin", adminCan, { alreadyApproved: true });
  assert.match(approved, />Publish</);
  assert.equal(approved.includes("Approve and publish"), false);
  assert.equal(approved.includes(">Approve<"), false);
  assert.match(approved, /Send back/);
  assert.match(approved, /Reject/);

  const held = renderActions("admin", adminCan, { held: true });
  assert.equal(held.includes("Approve"), false);
  assert.match(held, /Send back/);

  assert.equal(leadIsApproved({ lead: { signoff_decision: "approve", state: "ready_to_publish" } }), true);
  assert.equal(leadIsApproved({ lead: { state: "ready_to_publish" }, signoffs: [{ decision: "revise", signed_off_at: "2026-01-01" }, { decision: "approve", signed_off_at: "2026-02-01" }] }), true);
  assert.equal(leadIsApproved({ lead: { state: "published", signoff_decision: "approve" } }), false);
  assert.equal(leadIsPublished({ lead: { state: "published" } }), true);
  assert.equal(leadIsPublished({ published: [{ id: "p1" }] }), true);
  assert.equal(leadIsPublished({ lead: { state: "ready_to_publish" } }), false);
});

test("mark as fit is on the held card, and the note is asked in the confirmation", () => {
  const previous = process.env.NEXT_PUBLIC_HELD_LEAD_DECISIONS;
  process.env.NEXT_PUBLIC_HELD_LEAD_DECISIONS = "true";
  try {
    const fit = renderToStaticMarkup(
      <AdminProvider value={{ supabase: {} as SupabaseClient, whoami: { user_id: "staff", email: null, display_name: null, role: "admin", can: adminCan } }}>
        <HeldCardActions leadId="lead-1" company="Example Grounds" decision="needs_human" busy={false} rpcMissing={false} onRpcMissing={() => {}} onDecided={() => {}} onToast={() => {}} />
      </AdminProvider>,
    );
    assert.match(fit, /Mark as fit/);
    assert.equal(fit.includes("Redo message"), false);
    assert.equal(fit.includes("<textarea"), false);

    const redo = renderToStaticMarkup(
      <AdminProvider value={{ supabase: {} as SupabaseClient, whoami: { user_id: "staff", email: null, display_name: null, role: "operator", can: operatorCan } }}>
        <HeldCardActions leadId="lead-1" company="Example Grounds" decision="qualified" busy={false} rpcMissing={false} onRpcMissing={() => {}} onDecided={() => {}} onToast={() => {}} />
      </AdminProvider>,
    );
    assert.match(redo, /Redo message/);
    assert.equal(redo.includes("Mark as fit"), false);

    const qa = renderToStaticMarkup(
      <AdminProvider value={{ supabase: {} as SupabaseClient, whoami: { user_id: "staff", email: null, display_name: null, role: "qa", can } }}>
        <HeldCardActions leadId="lead-1" company="Example Grounds" decision="needs_human" busy={false} rpcMissing={false} onRpcMissing={() => {}} onDecided={() => {}} onToast={() => {}} />
      </AdminProvider>,
    );
    assert.equal(qa.includes("Mark as fit"), false);
    assert.equal(qa.includes("Redo message"), false);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_HELD_LEAD_DECISIONS;
    else process.env.NEXT_PUBLIC_HELD_LEAD_DECISIONS = previous;
  }

  const article = reviewBoard.slice(reviewBoard.indexOf("<article"), reviewBoard.indexOf("</article>"));
  assert.match(article, /HeldCardActions/);
  assert.equal(article.includes("HeldDrawerActions"), false);
  assert.ok(article.indexOf("HeldCardActions") < article.indexOf("<dl"));
  assert.match(reviewBoard, /releaseLead/);
  assert.equal(reviewBoard.includes("min-h-9 px-2.5 py-1 text-xs"), false);
  assert.match(reviewBoard, /aria-label="Bulk actions"/);
  assert.match(reviewBoard, /More filters/);
  const confirmAt = heldActions.indexOf("<ConfirmDialog");
  const noteAt = heldActions.indexOf("<textarea");
  assert.ok(confirmAt > 0 && noteAt > confirmAt);
  assert.match(heldActions, /heldNoteError/);
});
