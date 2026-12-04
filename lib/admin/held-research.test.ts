import assert from "node:assert/strict";
import test from "node:test";
import {
  heldResearchVisible,
  heldWhyDuplicatesSummary,
  isHeldLead,
  parentBasisLabel,
  readHeldResearch,
} from "./held-research";

const payload = {
  lead: {
    state: "on_hold",
    attributes: {
      nearest_branch: { name: "Leeds" },
      research: {
        summary: "A grounds contract worth about £240,000 starts in March and runs for two years.",
        decision: "needs_human",
        confidence: 0.62,
        contract: { start_date: "2026-03-01", duration_months: 24, sla_hooks: [], ev_clauses: [] },
        fit: { basis: "The contract matches the work this client already wins." },
        fleet: { notes: "Around 40 vans, mostly in the north." },
        depots: [{ address: "1 Yard Lane", postcode: "LS1 1AA", lat: 1, lng: 1 }],
        parent_company: [{ name: "Example Group", basis: "Companies House parent", companies_house_number: "00000001" }],
      },
    },
  },
  qa_reviews: [
    { verdict: "needs_edit", reason_codes: ["facts_supported"], rubric: { notes: "The start date is not in the draft." }, created_at: "2026-04-01" },
  ],
};

test("a held lead shows the research the lead call already returns", () => {
  const research = readHeldResearch(payload);
  assert.equal(research.held, true);
  assert.equal(research.decisionLabel, "Needs a person");
  assert.equal(research.why, payload.lead.attributes.research.summary);
  assert.equal(heldWhyDuplicatesSummary(research.why, research.summary), true);
  assert.equal(research.confidence, "62%");
  assert.equal(research.contractValue, null);
  assert.equal(research.startDate, "1 Mar 2026");
  assert.equal(research.duration, "24 months");
  assert.equal(research.fleetNotes, "Around 40 vans, mostly in the north.");
  assert.equal(research.fitBasis, "The contract matches the work this client already wins.");
  assert.deepEqual(research.depots, [{ address: "1 Yard Lane", postcode: "LS1 1AA" }]);
  assert.equal(research.parents[0]?.name, "Example Group");
  assert.equal(research.nearestBranch, "Leeds");
  assert.match(research.qaFailure ?? "", /Needs edit: facts supported/);
  assert.match(research.qaFailure ?? "", /start date is not in the draft/);
  assert.equal(heldResearchVisible(research), true);
});

test("a decision reason is used when the lead call has one, and a contract value appears when present", () => {
  const research = readHeldResearch({
    lead: {
      state: "on_hold",
      attributes: {
        research: {
          summary: "Summary stays in its own place.",
          decision: "needs_human",
          decision_reason: "The contract value is only implied.",
          contract: { value: 180000, start_date: "April 2026" },
        },
      },
    },
  });
  assert.equal(research.why, "The contract value is only implied.");
  assert.equal(heldWhyDuplicatesSummary(research.why, research.summary), false);
  assert.equal(research.contractValue, "£180,000");
  assert.equal(research.startDate, "April 2026");
});

test("a passing review is not a QA failure, and a missing research object does not throw", () => {
  const research = readHeldResearch({
    lead: { state: "ready_to_publish", attributes: {} },
    qa_reviews: [{ verdict: "pass", reason_codes: ["fine"] }],
  });
  assert.equal(research.summary, null);
  assert.equal(research.qaFailure, null);
  assert.equal(research.held, false);
  assert.equal(heldResearchVisible(research), false);
  assert.equal(heldResearchVisible(readHeldResearch(null)), false);
});

test("a held lead needs a person, or is qualified after QA failed", () => {
  assert.equal(isHeldLead({ queue: "on_hold" }), true);
  assert.equal(isHeldLead({ state: "on_hold" }), true);
  assert.equal(isHeldLead({ decision: "needs_human" }), true);
  assert.equal(isHeldLead({ decision: "qualified", qaFailure: "Needs edit: facts supported" }), true);
  assert.equal(isHeldLead({ decision: "qualified" }), false);
  assert.equal(isHeldLead({ queue: "awaiting_signoff", decision: "qualified" }), false);
  assert.equal(isHeldLead({ decision: "ch_review" }), false);

  const needsPerson = readHeldResearch({
    lead: { state: "ready_to_publish", attributes: { research: { decision: "needs_human", summary: "Check the contract." } } },
  });
  assert.equal(needsPerson.held, true);

  const failed = readHeldResearch({
    lead: { state: "ready_to_publish", attributes: { research: { decision: "qualified", summary: "Fits." } } },
    qa_reviews: [{ verdict: "needs_edit", reason_codes: ["facts_supported"] }],
  });
  assert.equal(failed.held, true);

  const passed = readHeldResearch({
    lead: { state: "ready_to_publish", attributes: { research: { decision: "qualified", summary: "Fits." } } },
    qa_reviews: [{ verdict: "pass" }],
  });
  assert.equal(passed.held, false);
});

test("a repeated reason matches the summary text", () => {
  assert.equal(heldWhyDuplicatesSummary("Check the contract.", "  Check the contract.  "), true);
  assert.equal(heldWhyDuplicatesSummary(null, null), false);
  assert.equal(heldWhyDuplicatesSummary(null, "Check the contract."), false);
  assert.equal(heldWhyDuplicatesSummary("The value is only implied.", "Summary stays in its own place."), false);
});

test("parent company codes psc and parent become plain words", () => {
  assert.equal(parentBasisLabel("psc"), "Person with significant control");
  assert.equal(parentBasisLabel("PSC"), "Person with significant control");
  assert.equal(parentBasisLabel(" parent "), "Parent company");
  assert.equal(parentBasisLabel("Companies House parent"), "Companies House parent");
  assert.equal(parentBasisLabel(null), null);
  assert.equal(parentBasisLabel("  "), null);
});
