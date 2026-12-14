/** Mark the job finished, then store the assistant row. A poll must not see the reply while the job is still running. */
export async function settleAssistantReply(input: {
  finish?: () => Promise<void>;
  stillOpen?: () => Promise<boolean>;
  record?: () => Promise<{ ok: boolean; code?: string | null; closed?: boolean }>;
}): Promise<void> {
  if (input.finish) await input.finish();
  if (input.stillOpen && !(await input.stillOpen())) return;
  if (!input.record) return;
  const recorded = await input.record();
  // A send closes the chat in the same step, so a message written after it is refused. That is expected.
  if (!recorded.ok && recorded.closed) {
    console.info("scout history append skipped: chat closed by send");
    return;
  }
  if (!recorded.ok) console.error(`scout history append failed: ${String(recorded.code || "unknown").slice(0, 40)}`);
}
