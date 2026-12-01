/** Off unless SCOUT_CALL_REQUEST_ENABLED is true or 1. */
export function callRequestEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const value = (env.SCOUT_CALL_REQUEST_ENABLED || "").trim().toLowerCase();
  return value === "1" || value === "true";
}

export const REQUEST_CALL_RPC = "request_call";

export function requestCallArgs(input: { phone: string; preferredTime: string; note?: string | null }) {
  return {
    p_phone: input.phone.trim(),
    p_preferred_time: input.preferredTime.trim(),
    p_note: input.note?.trim() || null,
  };
}

/** Say what the RPC actually returned. Do not invent a success. */
export function requestCallOutcome(input: { error: { message?: string | null } | null; data: unknown }): { ok: boolean; message: string } {
  if (input.error) return { ok: false, message: input.error.message?.trim() || "That request was not sent." };
  const row = input.data && typeof input.data === "object" ? input.data as Record<string, unknown> : null;
  if (row && row.applied === false) {
    return { ok: false, message: typeof row.error === "string" && row.error.trim() ? row.error.trim() : "That request was not sent." };
  }
  if (row && typeof row.message === "string" && row.message.trim()) return { ok: true, message: row.message.trim() };
  return { ok: true, message: "Request sent." };
}

export function callRequestGuidance(enabled: boolean): string {
  if (enabled) {
    return "If the client seems stuck, asks for a person, or wants to talk it through, point them at the Request a call button in this chat. You cannot place the call yourself.";
  }
  return "If the client seems stuck, asks for a person, or wants to talk it through, suggest they reply to their welcome email or speak to their account contact. Never say you can arrange a call, book a time, or notify the team.";
}
