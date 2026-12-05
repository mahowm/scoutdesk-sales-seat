export type ScoutHttpError = {
  status: number;
  body: { error: string; manual?: boolean };
};

/** Friendly failures. `manual` tells the panel to offer the form. */
export function scoutHttpError(kind: "missing_key" | "rate" | "too_long" | "unauthorized" | "unauthorized_plain"): ScoutHttpError {
  if (kind === "missing_key") {
    return {
      status: 503,
      body: {
        error: "Scout is not available right now. You can fill in the form instead.",
        manual: true,
      },
    };
  }
  if (kind === "rate") {
    return {
      status: 429,
      body: {
        error: "Scout is pausing so this stays quick. You can fill in the form instead, or try again in a little while.",
        manual: true,
      },
    };
  }
  if (kind === "too_long") {
    return {
      status: 400,
      body: {
        error: "That message is too long. Shorten it, or fill in the form.",
        manual: true,
      },
    };
  }
  if (kind === "unauthorized_plain") return { status: 401, body: { error: "Please sign in again." } };
  return { status: 401, body: { error: "Sign in again, then talk to Scout." } };
}
