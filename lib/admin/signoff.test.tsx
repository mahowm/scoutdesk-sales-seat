import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AdminProvider } from "@/components/admin/context";
import { LeadActions } from "@/components/admin/lead-actions";
import { ReworkStageChoice } from "@/components/admin/rework-stage";
import type { AdminCan } from "@/lib/admin/access";
import { reworkStageChoice, signoffRpcArgs } from "@/lib/admin/signoff";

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
