/** Verified TOTP factors, plus the fields the authenticator screens need. */
export type AuthenticatorFactor = {
  id: string;
  friendly_name?: string | null;
  factor_type?: string | null;
  status?: string | null;
  created_at?: string | null;
  last_challenged_at?: string | null;
};

export const LAST_AUTHENTICATOR_REASON = "Add another authenticator before you remove this one.";

/**
 * Ids to clear before a new enrol.
 * A verified factor is never included, whatever its type.
 */
export function unverifiedTotpIds(factors: readonly AuthenticatorFactor[] | null | undefined): string[] {
  if (!factors) return [];
  const ids: string[] = [];
  for (const factor of factors) {
    if (factor.factor_type === "totp" && factor.status === "unverified") ids.push(factor.id);
  }
  return ids;
}

/** An abandoned enrol with this exact name. Verified factors are left alone. */
export function abandonedTotpIds(factors: readonly AuthenticatorFactor[] | null | undefined, name: string): string[] {
  const key = name.trim();
  if (!key || !factors) return [];
  const ids: string[] = [];
  for (const factor of factors) {
    if (factor.factor_type === "totp" && factor.status === "unverified" && (factor.friendly_name ?? "").trim() === key) {
      ids.push(factor.id);
    }
  }
  return ids;
}

/**
 * Cancel may remove only the factor this attempt created, and only while it is still unverified.
 * A verified factor, or an id we cannot see, is left alone.
 */
export function factorToDropOnCancel(
  pendingId: string | null | undefined,
  factors: readonly AuthenticatorFactor[] | null | undefined,
): string | null {
  if (!pendingId || !factors) return null;
  const factor = factors.find((item) => item.id === pendingId);
  if (!factor || factor.status !== "unverified" || factor.factor_type !== "totp") return null;
  return factor.id;
}

export function factorLabel(factor: { friendly_name?: string | null }): string {
  const name = factor.friendly_name?.trim();
  return name || "Authenticator";
}

/** ScoutDesk 2, then ScoutDesk 3, skipping any name already stored. */
export function nextAuthenticatorName(names: readonly (string | null | undefined)[]): string {
  const taken = new Set(names.map((name) => (name ?? "").trim().toLowerCase()).filter((name) => name.length > 0));
  let number = 2;
  while (taken.has(`scoutdesk ${number}`) && number < 1000) number += 1;
  return `ScoutDesk ${number}`;
}

/**
 * Duplicate friendly names are rejected by Supabase.
 * An unverified authenticator with the same name is not a conflict: that attempt is dropped before enrol.
 */
export function deviceNameIssue(name: string, factors: readonly AuthenticatorFactor[]): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Give this authenticator a name.";
  const key = trimmed.toLowerCase();
  const taken = factors.some((factor) => {
    if ((factor.friendly_name ?? "").trim().toLowerCase() !== key) return false;
    return !(factor.status === "unverified" && factor.factor_type === "totp");
  });
  if (taken) return "That name is already in use. Try another.";
  return null;
}

export function removeBlockedReason(verifiedCount: number): string | null {
  if (verifiedCount > 1) return null;
  return LAST_AUTHENTICATOR_REASON;
}

/** Unenroll runs only at aal2, and never for the last verified factor. */
export function mayUnenroll(input: { verifiedCount: number; currentLevel: string | null | undefined }): boolean {
  return input.verifiedCount > 1 && input.currentLevel === "aal2";
}

function challengedAt(factor: { last_challenged_at?: string | null }): number | null {
  if (!factor.last_challenged_at) return null;
  const at = Date.parse(factor.last_challenged_at);
  return Number.isNaN(at) ? null : at;
}

function mostRecentlyUsed<T extends { last_challenged_at?: string | null }>(factors: readonly T[]): T | undefined {
  let best: T | undefined;
  let bestAt = Number.NEGATIVE_INFINITY;
  for (const factor of factors) {
    const at = challengedAt(factor);
    if (at === null || at <= bestAt) continue;
    best = factor;
    bestAt = at;
  }
  return best;
}

/**
 * Sign-in challenge.
 * One verified factor is that factor, with no picker. The array is not reordered.
 * Two or more default to the most recently used, or the first when none have been used.
 */
export function challengeSelection<T extends { id: string; last_challenged_at?: string | null }>(
  totp: readonly T[] | null | undefined,
): { factor: T | undefined; pick: boolean } {
  const factors = totp ?? [];
  if (factors.length > 1) return { factor: mostRecentlyUsed(factors) ?? factors[0], pick: true };
  return { factor: factors[0], pick: false };
}

export function authenticatorActionError(message: string | null | undefined): string {
  const text = message?.trim() || "Something went wrong. Please try again.";
  const lower = text.toLowerCase();
  if (/aal2|insufficient_aal/.test(lower)) return "Confirm your authenticator, then try again.";
  if (/friendly name|already exists/.test(lower)) return "That name is already in use. Try another.";
  if (/maximum number/.test(lower)) return "You already have as many authenticators as this account allows.";
  return text;
}
