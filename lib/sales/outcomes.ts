import type { OutcomeEvent } from "@/lib/sales/types";

export const OUTCOME_ACTIONS: { id: OutcomeEvent; label: string; hint: string }[] = [
  { id: "accepted", label: "Accept", hint: "You are working this lead." },
  { id: "contacted", label: "Contacted", hint: "You sent a message or spoke with them." },
  { id: "replied", label: "Replied", hint: "They replied." },
  { id: "no_response", label: "No response", hint: "You reached out and heard nothing back." },
  { id: "meeting_arranged", label: "Meeting arranged", hint: "A meeting is in the diary." },
  { id: "proposal_sent", label: "Proposal sent", hint: "You sent a proposal." },
  { id: "sale_done", label: "Sale done", hint: "The deal is won." },
  { id: "lost", label: "Lost", hint: "The deal will not happen." },
  { id: "rejected", label: "Reject", hint: "Hand the lead back. A reason is required." },
];

export const REASON_OPTIONS: Record<string, { value: string; label: string }[]> = {
  rejected: [
    { value: "not_a_fit", label: "Not a fit" },
    { value: "wrong_timing", label: "Wrong timing" },
    { value: "duplicate", label: "Duplicate" },
    { value: "out_of_area", label: "Out of area" },
    { value: "other", label: "Other" },
  ],
  lost: [
    { value: "price", label: "Price" },
    { value: "competitor", label: "Competitor" },
    { value: "timing", label: "Timing" },
    { value: "no_need", label: "No need" },
    { value: "other", label: "Other" },
  ],
  bad_data: [
    { value: "bounced", label: "Bounced email" },
    { value: "wrong_person", label: "Wrong person" },
    { value: "wrong_company", label: "Wrong company" },
    { value: "disconnected", label: "Number disconnected" },
    { value: "other", label: "Other" },
  ],
};

export const FEEDBACK_CATEGORIES: { value: string; label: string }[] = [
  { value: "great", label: "Great" },
  { value: "tone", label: "Tone" },
  { value: "too_long", label: "Too long" },
  { value: "too_short", label: "Too short" },
  { value: "too_formal", label: "Too formal" },
  { value: "too_casual", label: "Too casual" },
  { value: "too_salesy", label: "Too salesy" },
  { value: "inaccurate", label: "Inaccurate" },
  { value: "missing_info", label: "Missing information" },
  { value: "wrong_contact", label: "Wrong contact" },
  { value: "wrong_channel", label: "Wrong channel" },
  { value: "wrong_branch", label: "Wrong branch" },
  { value: "compliance_concern", label: "Compliance concern" },
  { value: "other", label: "Other" },
];

export const STAFF_REVIEW_CATEGORIES = new Set(["inaccurate", "compliance_concern", "wrong_contact"]);

const NO_RESPONSE_STATES = new Set(["published", "accepted", "in_outreach", "meeting_arranged"]);
const CLOSED_STATES = new Set(["won", "lost", "rejected", "expired"]);

export function outcomeActionsFor(state: string | null | undefined, locked: boolean) {
  if (locked || CLOSED_STATES.has(state ?? "")) return [];
  return OUTCOME_ACTIONS.filter((action) => action.id !== "no_response" || NO_RESPONSE_STATES.has(state ?? ""));
}
