/** Off unless SCOUT_CALL_REQUEST_ENABLED is true or 1. */
export function callRequestEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const value = (env.SCOUT_CALL_REQUEST_ENABLED || "").trim().toLowerCase();
  return value === "1" || value === "true";
}

export const REQUEST_CALL_RPC = "request_call";

export const CALL_REQUEST_THANKS = "Thanks, we've let the team know and someone will call you at your preferred time.";

export function requestCallArgs(input: { phone: string; preferredTime: string; note?: string | null; clientId?: string | null }) {
  const args: Record<string, string | null> = {
    p_phone: input.phone.trim(),
    p_preferred_time: input.preferredTime.trim().replace(/\s*\n\s*/g, " "),
    p_note: input.note?.trim() ? input.note.trim().slice(0, 1000) : null,
  };
  if (input.clientId) args.p_client_id = input.clientId;
  return args;
}

export function callRequestFieldIssue(input: { phone: string; preferredTime: string; note?: string | null }): { phone?: string; time?: string; note?: string } {
  const issues: { phone?: string; time?: string; note?: string } = {};
  const phone = input.phone.trim();
  const time = input.preferredTime.trim();
  const note = input.note?.trim() || "";
  if (!phone || phone.length > 30 || !/^\+?[0-9][0-9 ()-]{5,}$/.test(phone)) {
    issues.phone = "Use a UK number or one starting with +, up to 30 characters.";
  }
  if (time.length < 2 || time.length > 120 || /[\r\n]/.test(input.preferredTime)) {
    issues.time = "Add a preferred time on one line, between 2 and 120 characters.";
  }
  if (note.length > 1000) issues.note = "Keep the note under 1000 characters.";
  return issues;
}

function retryMinutes(hint: string | null | undefined): number | null {
  if (!hint) return null;
  const named = hint.match(/retry_after_seconds["'= :]+(\d+)/i);
  const seconds = named ? Number(named[1]) : NaN;
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.max(1, Math.ceil(seconds / 60));
}

export function requestCallFailure(input: { code?: string | null; message?: string | null; hint?: string | null; status?: number }): { field?: "phone" | "time" | "note"; message: string } {
  const code = (input.code || "").toUpperCase();
  const message = input.message?.trim() || "";
  if (code === "PT429" || input.status === 429) {
    const minutes = retryMinutes(input.hint) ?? retryMinutes(message);
    return { message: minutes ? `You can ask again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.` : "You can ask again in a few minutes." };
  }
  if (code === "42501") return { message: "You can't request a call on this account." };
  if (code === "22023") {
    const lower = message.toLowerCase();
    const field = lower.includes("phone") ? "phone" : lower.includes("note") ? "note" : "time";
    return { field, message: message || "Check that field and try again." };
  }
  return { message: message || "That request was not sent." };
}

/** Say what the RPC actually returned. A success uses the fixed thanks line. */
export function requestCallOutcome(input: {
  error: { message?: string | null; code?: string | null; hint?: string | null } | null;
  data: unknown;
  status?: number;
}): { ok: boolean; field?: "phone" | "time" | "note"; message: string } {
  if (input.error) return { ok: false, ...requestCallFailure({ code: input.error.code, message: input.error.message, hint: input.error.hint, status: input.status }) };
  const row = input.data && typeof input.data === "object" ? input.data as Record<string, unknown> : null;
  if (row && row.ok === true) return { ok: true, message: CALL_REQUEST_THANKS };
  return { ok: false, message: "That request was not sent." };
}

export function callRequestGuidance(enabled: boolean): string {
  if (enabled) {
    return "If the client seems stuck, asks for a person, or wants to talk it through, point them at the Request a call button in this chat. You cannot place the call yourself.";
  }
  return "If the client seems stuck, asks for a person, or wants to talk it through, suggest they reply to their welcome email or speak to their account contact. Never say you can arrange a call, book a time, or notify the team.";
}
