/**
 * Audience size on an audience-led watchlist step (internal.audience.max_size).
 *
 * The engine (core.seq_check_start_mode) accepts, for the watchlist step: nothing at all, null,
 * a number from 1 to 2000, or the text "no limit" / "no_limit" / "none" (any case), which means the
 * 2,000 cap. Anything else fails at submit time, after the draft is saved. These checks run first.
 * A single object such as {"max_staff": 100} is never turned into a number: max_staff is the size of
 * the companies, not the size of the list, so it is refused and Scout is told to ask.
 */
export const AUDIENCE_MAX_SIZE = 2000;
export const NO_LIMIT = "no limit";

export const AUDIENCE_SIZE_ISSUE = `The audience size (audience.max_size) must be a whole number from 1 to ${AUDIENCE_MAX_SIZE}, or "${NO_LIMIT}". It is how many companies to keep on the watch list, not the size of the companies. Ask the client how many they want, then send that number.`;

export type AudienceSizeResult =
  | { ok: true; changed: boolean; value: unknown }
  | { ok: false; issue: string };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** A missing or null size is fine. A whole number in range, or a clear spelling of "no limit", is kept. */
export function normaliseAudienceMaxSize(value: unknown): AudienceSizeResult {
  if (value === undefined || value === null) return { ok: true, changed: false, value };
  if (typeof value === "number") {
    if (Number.isInteger(value) && value >= 1 && value <= AUDIENCE_MAX_SIZE) return { ok: true, changed: false, value };
    return { ok: false, issue: AUDIENCE_SIZE_ISSUE };
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (/^\d{1,5}$/.test(text)) {
      const whole = Number(text);
      if (whole >= 1 && whole <= AUDIENCE_MAX_SIZE) return { ok: true, changed: true, value: whole };
      return { ok: false, issue: AUDIENCE_SIZE_ISSUE };
    }
    if (/^(no[ _-]?limit|none)$/i.test(text)) return { ok: true, changed: text !== NO_LIMIT, value: NO_LIMIT };
    return { ok: false, issue: AUDIENCE_SIZE_ISSUE };
  }
  return { ok: false, issue: AUDIENCE_SIZE_ISSUE };
}

/** The audience record a step carries, in internal or at the top of the step. */
function audiencesOf(step: unknown): Array<{ holder: Record<string, unknown>; audience: Record<string, unknown> }> {
  const row = record(step);
  if (!row) return [];
  const found: Array<{ holder: Record<string, unknown>; audience: Record<string, unknown> }> = [];
  const internal = record(row.internal);
  const inner = record(internal?.audience);
  if (internal && inner) found.push({ holder: internal, audience: inner });
  const outer = record(row.audience);
  if (outer) found.push({ holder: row, audience: outer });
  return found;
}

/** The first problem with any step's audience size, or null. Does not change anything. */
export function audienceSizeIssue(step: unknown): string | null {
  for (const { audience } of audiencesOf(step)) {
    if (!("max_size" in audience)) continue;
    const checked = normaliseAudienceMaxSize(audience.max_size);
    if (!checked.ok) return checked.issue;
  }
  return null;
}

/** A copy of the step with a safe spelling of the size ("500" becomes 500). Invalid values are left for the check. */
export function withNormalisedAudienceSize<T>(step: T): T {
  const row = record(step);
  if (!row) return step;
  let next: Record<string, unknown> = row;
  const fix = (holder: Record<string, unknown>, key: "internal" | "audience") => {
    const audience = key === "audience" ? record(holder.audience) : record(record(holder.internal)?.audience);
    if (!audience || !("max_size" in audience)) return;
    const checked = normaliseAudienceMaxSize(audience.max_size);
    if (!checked.ok || !checked.changed) return;
    if (key === "audience") next = { ...next, audience: { ...audience, max_size: checked.value } };
    else next = { ...next, internal: { ...record(next.internal), audience: { ...audience, max_size: checked.value } } };
  };
  fix(row, "internal");
  fix(row, "audience");
  return next as T;
}
