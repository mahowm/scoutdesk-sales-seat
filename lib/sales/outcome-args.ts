import type { OutcomeInput } from "./types";

/** p_follow_up_at is the trailing argument, after p_act_as_session, and only when a date was chosen. */
export function recordOutcomeArgs(input: OutcomeInput, session: string | null): Record<string, unknown> {
  const args: Record<string, unknown> = {
    p_published_lead_id: input.publishedLeadId,
    p_event: input.event,
    p_reason_code: input.reasonCode ?? null,
    p_note: input.note ?? null,
    p_deal_value_gbp: input.dealValueGbp ?? null,
    p_occurred_at: input.occurredAt ?? null,
    p_person_id: input.personId ?? null,
    p_act_as_session: session,
  };
  if (input.followUpAt) args.p_follow_up_at = input.followUpAt;
  return args;
}
