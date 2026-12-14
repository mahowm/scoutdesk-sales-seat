import assert from "node:assert/strict";
import test from "node:test";
import { runScoutTurn } from "@/lib/scout/turn";
import { callWithTimeoutRetry, isStatementTimeout, SCOUT_TIMEOUT_LINE } from "@/lib/scout/statement-retry";

const timeout = { code: "57014", message: "canceling statement due to statement timeout" };

test("a statement timeout is retried once", async () => {
  assert.equal(isStatementTimeout(timeout), true);
  assert.equal(isStatementTimeout({ code: "22023", message: "no" }), false);
  let calls = 0;
  const recovered = await callWithTimeoutRetry(async () => {
    calls += 1;
    return calls === 1 ? { data: null, error: timeout } : { data: { ok: true }, error: null };
  });
  assert.equal(calls, 2);
  assert.equal(recovered.data && (recovered.data as { ok: boolean }).ok, true);
  await assert.rejects(
    () => callWithTimeoutRetry(async () => ({ data: null, error: timeout })),
    /could not save that just now/,
  );
});

test("a second statement timeout ends the turn before the model runs", async () => {
  let contextCalls = 0;
  let fetched = false;
  const result = await runScoutTurn({
    supabase: {
      schema: () => ({
        rpc: async (name: string) => {
          if (name === "get_my_profile") return { data: { profile: {}, memberships: [{ client_id: "c1" }] }, error: null };
          if (name === "scout_get_context") {
            contextCalls += 1;
            return { data: null, error: timeout };
          }
          return { data: null, error: null };
        },
      }),
    } as never,
    userId: "timeout-user",
    skipRateLimit: true,
    env: { SCOUT_LLM_API_KEY: "test-key", SCOUT_HISTORY_ENABLED: "true" },
    fetchImpl: async () => {
      fetched = true;
      return new Response("{}", { headers: { "content-type": "application/json" } });
    },
    body: { messages: [], clientId: "c1", sessionId: "11111111-1111-4111-8111-111111111111" },
  });
  assert.equal(contextCalls, 2);
  assert.equal(fetched, false);
  assert.equal(result.body.reply, SCOUT_TIMEOUT_LINE);
  assert.equal(result.body.error, SCOUT_TIMEOUT_LINE);
});
