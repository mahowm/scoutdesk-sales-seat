import assert from "node:assert/strict";
import test from "node:test";
import {
  classifiedIndustryKey,
  fitResearchJson,
  recordV2Research,
  RESEARCH_JSON_LIMIT,
  researchByteSize,
  toolIndustryKey,
} from "@/lib/scout/v2/research-record";

test("an industry key on the draft sequence is kept, and a later empty draft does not clear it", () => {
  assert.equal(toolIndustryKey({ industry_key: "facilities_management" }), "facilities_management");
  assert.equal(toolIndustryKey({
    sequences: [{ client_label: "Roof owners", industry_key: "msp_it_cyber" }],
  }), "msp_it_cyber");
  assert.equal(toolIndustryKey({
    industry_key: null,
    sequence: { settings: { industry_key: "solar_hvac_energy" } },
  }), "solar_hvac_energy");
  assert.equal(toolIndustryKey({ industry_key: "generic", sequences: [{ industry_key: "b2b_recruitment" }] }), "b2b_recruitment");
  assert.equal(toolIndustryKey({ industry_key: "fleet_van_plant_hire", sequences: [{ industry_key: "lead_reseller" }] }), "fleet_van_plant_hire");
  assert.equal(toolIndustryKey({ client_label: "Roof owners", industry_key: null }), null);
  assert.equal(toolIndustryKey({ sequences: [{ client_label: "Roof owners" }] }), null);
});

test("a research payload stays under the finish limit and generic is not an industry", () => {
  assert.equal(classifiedIndustryKey("solar_hvac_energy"), "solar_hvac_energy");
  assert.equal(classifiedIndustryKey("msp_it_cyber"), "msp_it_cyber");
  assert.equal(classifiedIndustryKey("generic"), null);
  assert.equal(classifiedIndustryKey("care"), null);
  assert.equal(classifiedIndustryKey("  "), null);
  const small = { facts: ["Care"] };
  assert.deepEqual(fitResearchJson(small), small);
  const huge = "x".repeat(RESEARCH_JSON_LIMIT + 50);
  const fitted = fitResearchJson(huge);
  assert.equal(typeof fitted, "string");
  assert.ok(researchByteSize(fitted) <= RESEARCH_JSON_LIMIT);
  const list = fitResearchJson([huge, "kept"]);
  assert.ok(researchByteSize(list) <= RESEARCH_JSON_LIMIT);
});

test("v2 research starts with a null industry, finishes once, and a failed start still runs the lookup", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const supabase = {
    schema() {
      return {
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push({ name, args });
          if (name === "scout_research_start") {
            return { data: { research_id: "res-1", already_started: false, status: "running" }, error: null };
          }
          if (name === "scout_research_finish") return { data: { ok: true }, error: null };
          return { data: null, error: null };
        },
      };
    },
  };
  const value = await recordV2Research({
    supabase: supabase as never,
    sessionId: "11111111-1111-4111-8111-111111111111",
    actAs: null,
    enabled: true,
    work: async () => ({ facts: [{ fact_key: "trade", value: "Care" }] }),
    results: (found) => ({
      brief: { facts: found.facts },
      internal: null,
      hypothesis: null,
      pagesRead: null,
      industryKey: "generic",
      error: null,
    }),
  });
  assert.deepEqual(value.value?.facts, [{ fact_key: "trade", value: "Care" }]);
  await value.close(null);
  assert.equal(calls[0]?.name, "scout_research_start");
  assert.equal(calls[0]?.args.p_industry_key, null);
  assert.equal(calls.filter((item) => item.name === "scout_research_finish").length, 1);
  const finished = calls.find((item) => item.name === "scout_research_finish");
  assert.equal(finished?.args.p_research_id, "res-1");
  assert.equal(finished?.args.p_status, "done");
  assert.equal(finished?.args.p_industry_key, null);
  assert.deepEqual(finished?.args.p_brief, { facts: [{ fact_key: "trade", value: "Care" }] });

  const broken = {
    schema() {
      return {
        rpc: async (name: string) => {
          if (name === "scout_research_start") return { data: null, error: { message: "not found" } };
          throw new Error("finish should not run");
        },
      };
    },
  };
  const carried = await recordV2Research({
    supabase: broken as never,
    sessionId: "11111111-1111-4111-8111-111111111111",
    actAs: null,
    enabled: true,
    work: async () => "looked up",
    results: () => ({ brief: null, internal: null, hypothesis: null, pagesRead: null, industryKey: null, error: null }),
  });
  assert.equal(carried.value, "looked up");
  await carried.close("generic");
});

test("a classified industry is stamped on the session, and a session that already has one is left alone", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const supabase = {
    schema() {
      return {
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push({ name, args });
          if (name === "scout_research_start") return { data: { research_id: "res-3", already_started: false, status: "running" }, error: null };
          return { data: { ok: true, applied: true }, error: null };
        },
      };
    },
  };
  const stamped = await recordV2Research({
    supabase: supabase as never,
    sessionId: "11111111-1111-4111-8111-111111111111",
    actAs: null,
    enabled: true,
    work: async () => "done",
    results: () => ({ brief: { facts: ["Roofs"] }, internal: null, hypothesis: null, pagesRead: null, industryKey: "solar_hvac_energy", error: null }),
  });
  await stamped.close("solar_hvac_energy");
  const finish = calls.find((item) => item.name === "scout_research_finish");
  const stamp = calls.find((item) => item.name === "scout_session_set_industry");
  assert.equal(finish?.args.p_industry_key, "solar_hvac_energy");
  assert.equal(stamp?.args.p_industry_key, "solar_hvac_energy");
  assert.equal(stamp?.args.p_session_id, "11111111-1111-4111-8111-111111111111");
  calls.length = 0;
  const skipped = await recordV2Research({
    supabase: supabase as never,
    sessionId: "11111111-1111-4111-8111-111111111111",
    actAs: "act-1",
    enabled: true,
    alreadyHasIndustry: true,
    work: async () => "done",
    results: () => ({ brief: null, internal: null, hypothesis: null, pagesRead: null, industryKey: "msp_it_cyber", error: null }),
  });
  await skipped.close("msp_it_cyber", true);
  assert.equal(calls.some((item) => item.name === "scout_session_set_industry"), false);
  assert.equal(calls.find((item) => item.name === "scout_research_finish")?.args.p_industry_key, "msp_it_cyber");
});

test("a research lookup that throws is finished once as failed and the chat still gets a result", async () => {
  const finishes: Array<Record<string, unknown>> = [];
  const supabase = {
    schema() {
      return {
        rpc: async (name: string, args: Record<string, unknown>) => {
          if (name === "scout_research_start") {
            return { data: { research_id: "res-2", already_started: false, status: "running" }, error: null };
          }
          if (name === "scout_research_finish") {
            finishes.push(args);
            return { data: { ok: true }, error: null };
          }
          return { data: null, error: null };
        },
      };
    },
  };
  const value = await recordV2Research({
    supabase: supabase as never,
    sessionId: "11111111-1111-4111-8111-111111111111",
    actAs: "act-1",
    enabled: true,
    timeoutMs: 20,
    work: async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return "late";
    },
    results: () => ({ brief: { late: true }, internal: null, hypothesis: null, pagesRead: 3, industryKey: "solar_hvac_energy", error: null }),
  });
  assert.equal(value.value, null);
  assert.equal(finishes.length, 1);
  assert.equal(finishes[0]?.p_status, "failed");
  assert.equal(finishes[0]?.p_industry_key, null);
  assert.equal(finishes[0]?.p_brief, null);
  assert.match(String(finishes[0]?.p_error), /timed out/i);
  assert.equal(finishes[0]?.p_act_as_session, "act-1");
});
