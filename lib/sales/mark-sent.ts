export type MarkSentOutcome = {
  applied?: boolean;
  error?: string | null;
};

/** A 200 from record_outcome can still be applied:false. Only applied true counts as sent. */
export function markSentResult(result: MarkSentOutcome | null | undefined, at: string): { ok: true; at: string } | { ok: false; message: string } {
  if (result?.applied === true) return { ok: true, at };
  const message = result?.error?.trim();
  return { ok: false, message: message || "The outcome was not recorded." };
}
