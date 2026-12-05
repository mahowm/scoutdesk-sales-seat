import assert from "node:assert/strict";
import test from "node:test";
import {
  MEMORY_CARRY_ON,
  confirmMemoryArgs,
  confirmMemoryUpdate,
  mayConfirmMemory,
  proposeMemoryArgs,
  proposeMemoryUpdate,
} from "./memory";

const UPDATE = "11111111-1111-4111-8111-111111111111";

test("memory writes use the client JWT argument names and a staff confirm needs act-as", async () => {
  assert.equal(mayConfirmMemory({ staffJwt: true, actAs: null }), false);
  assert.equal(mayConfirmMemory({ staffJwt: true, actAs: "act-1" }), true);
  assert.equal(mayConfirmMemory({ staffJwt: false, actAs: null }), true);
  const proposed = proposeMemoryArgs({
    clientId: "client-1",
    sessionId: "session-1",
    actAs: "act-1",
    factKey: "ideal_client",
    value: { summary: "Yorkshire care providers" },
    section: "ideal_client",
    clientLabel: "Ideal client",
    shownAs: "you_said",
  });
  assert.equal(proposed.error, null);
  assert.equal(proposed.args?.p_client_id, "client-1");
  assert.equal(proposed.args?.p_fact_key, "ideal_client");
  assert.equal(proposed.args?.p_section, "ideal_client");
  assert.equal(proposed.args?.p_shown_as, "you_said");
  assert.equal(proposed.args?.p_cause, "scout_conversation");
  assert.equal(proposed.args?.p_visibility, "client");
  assert.equal(proposed.args?.p_act_as_session, "act-1");
  assert.equal(proposed.args?.p_scout_session_id, "session-1");
  const blocked = confirmMemoryArgs({
    updateIds: [UPDATE],
    decision: "confirm",
    actAs: null,
    staffJwt: true,
  });
  assert.equal(blocked.args, null);
  const confirmed = confirmMemoryArgs({
    updateIds: [UPDATE],
    decision: "edit",
    value: { summary: "Leeds only" },
    note: "Narrower area",
    actAs: "act-1",
    staffJwt: true,
  });
  assert.deepEqual(confirmed.args?.p_update_ids, [UPDATE]);
  assert.equal(confirmed.args?.p_decision, "edit");
  assert.equal(confirmed.args?.p_act_as_session, "act-1");
  assert.equal(confirmed.args?.p_note, "Narrower area");

  const seen: Array<{ name: string; args: Record<string, unknown> }> = [];
  const supabase = {
    schema: () => ({
      rpc: async (name: string, args: Record<string, unknown>) => {
        seen.push({ name, args });
        if (name === "confirm_memory_update" && !args.p_act_as_session) {
          return { data: null, error: { code: "42501", message: "staff only with act-as" } };
        }
        return { data: { update_id: UPDATE }, error: null };
      },
    }),
  };
  const saved = await proposeMemoryUpdate(supabase as never, proposed.args || {});
  assert.equal(saved.ok, true);
  assert.equal(saved.update_id, UPDATE);
  assert.equal(String(saved.note).toLowerCase().includes("profile"), false);
  assert.equal(seen[0]?.name, "propose_memory_update");
  const refused = await confirmMemoryUpdate(supabase as never, {
    p_update_ids: [UPDATE],
    p_decision: "confirm",
    p_act_as_session: null,
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.note, MEMORY_CARRY_ON);
  assert.equal(String(refused.note).toLowerCase().includes("profile"), false);
});
