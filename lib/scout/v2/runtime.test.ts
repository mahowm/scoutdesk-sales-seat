[... earlier output omitted: 425 lines, 24572 characters dropped from the start ...]
  await runScoutTurn({
    ...shared,
    fetchImpl: async () => new Response(JSON.stringify({
      content: [{
        type: "tool_use",
        id: "toolu_send",
        name: "submit_sequences",
        input: {
          sequences: [{
            ...renamed,
            audience_summary: "Care homes",
            settings: { start_mode: "event_led" },
            steps: [{ key: "s1", lane: "buying_moments", type: "signal", client_label: "Poor inspection" }],
          }],
        },
      }],
    }), { headers: { "content-type": "application/json" } }),
  });
  assert.equal(calls.some((item) => item.name === "save_sequence_draft"), false);
  assert.equal(calls.some((item) => item.name === "scout_create_sequence"), false);
});

test("a new chat submit sends the coerced note and a 22023 shape error stays fixable", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let tools = 0;
  const result = await runScoutTurn({
    supabase: {
      schema: () => ({
        rpc: async (name: string, args: Record<string, unknown> = {}) => {
          calls.push({ name, args });
          if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
          if (name === "scout_get_context") {
            return {
              data: {
                client: { website: null },
                purpose: "new_sequence",
                pipeline_context: { sequence: { sequence_id: "seq-1" }, structure: { latest: { version: 2, version_id: "ver-2" } } },
              },
              error: null,
            };
          }
          if (name === "scout_create_sequence") {
            return { data: null, error: { code: "22023", message: "internal_settings.source_notes must be a JSON object or array" } };
          }
          return { data: null, error: null };
        },
      }),
    } as never,
    userId: "shape-user",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async () => {
      tools += 1;
      if (tools === 1) {
        return new Response(JSON.stringify({
          content: [{
            type: "tool_use",
            id: "toolu_submit",
            name: "submit_sequences",
            input: {
              sequences: [{
                name: "Care",
                client_label: "Care homes",
                audience_summary: "Yorkshire",
                settings: { start_mode: "event_led" },
                internal_settings: { source_notes: 424242, readiness: true },
                steps: [{ key: "s1", lane: "buying_moments", type: "signal", client_label: "New home" }],
              }],
            },
          }],
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "I'll correct that and send it again." }] }), { headers: { "content-type": "application/json" } });
    },
    body: { messages: [{ role: "user", content: "Please submit this change." }], clientId: "c1" },
  });
  const draft = calls.find((item) => item.name === "scout_create_sequence");
  const notes = ((draft?.args.p_handoff as { sequences?: Array<{ internal_settings?: { source_notes?: { note?: string }; readiness?: { note?: string } } }> } | undefined)?.sequences?.[0])?.internal_settings;
  assert.deepEqual(notes?.source_notes, { note: "424242" });
  assert.deepEqual(notes?.readiness, { note: "true" });
  assert.equal(result.body.blocking, undefined);
  assert.equal((result.body.reply || "").includes("could not save"), false);
  assert.match(result.body.reply || "", /correct that and send it again/);
});

test("a step lists each directory source once, in the original order", () => {
  const sequence = dedupeStepSources({
    steps: [{
      type: "signal",
      client_label: "New care location",
      internal: { directory_codes: ["src_cqc", "src_ch", "src_cqc", "  src_ch  "], source_refs: ["src_cqc", "src_cqc"] },
    }],
  });
  const internal = (sequence.steps as Array<{ internal: { directory_codes: string[]; source_refs: string[] } }>)[0].internal;
  assert.deepEqual(internal.directory_codes, ["src_cqc", "src_ch"]);
  assert.deepEqual(internal.source_refs, ["src_cqc"]);
  const resolved = applySignalResolution({
    steps: [{ type: "signal", client_label: "Hiring", internal: { signal_ids: ["sig_a", "sig_b"] } }],
  }, {
    available: true,
    byId: { sig_a: { source_refs: ["src_jobs", "src_ch"] }, sig_b: { source_refs: ["src_ch", "src_jobs"] } },
  });
  assert.deepEqual((resolved.steps as Array<{ internal: { directory_codes: string[] } }>)[0].internal.directory_codes, ["src_jobs", "src_ch"]);
});

test("request-changes and reject need one of the eight review reasons", () => {
  assert.equal(reviewDecisionIssue({ action: "changes", reason: "", note: "Please change the audience." }), "Pick a reason.");
  assert.equal(reviewDecisionIssue({ action: "reject", reason: "too_broad", note: "Too wide." }), null);
  assert.equal(reviewDecisionIssue({ action: "changes", reason: "other", note: "" }), "Other needs a note.");
  assert.equal(reviewDecisionIssue({ action: "approve", reason: "", note: "" }), null);
});

test("registry and gaps use the live argument names and fields", () => {
  const registry = parseConnectorRegistry({
    connectors: [{
      id: "ch",
      name: "Companies House",
      connection_status: "connected",
      owner: "Connectors",
      signals: ["Filings"],
      region: "UK",
      cadence: "daily",
      cost_kind: "free",
      cost_note: "open data",
      health: { status: "ok", note: "fresh" },
      outcomes_28d: 12,
    }],
    unregistered: [{ name: "Operator licences" }],
  });
  assert.equal(registry.rows[0].name, "Companies House");
  assert.equal(registry.rows[0].cost, "free · open data");
  assert.equal(registry.rows[0].health, "ok · fresh");
  assert.equal(registry.rows[0].outcomes28d, 12);
  assert.equal("acceptedRate" in registry.rows[0], false);
  assert.equal(registry.counts.connected, 1);
  assert.deepEqual(registry.unregistered, ["Operator licences"]);
  assert.equal(parseSignalGaps({ gaps: [{ id: "g1", need_text: "Operator licences", times_seen: 4, status: "open" }] })[0].timesSeen, 4);
  assert.deepEqual(connectorRegistryArgs(), {
    p_connection_status: null,
    p_owner: null,
    p_search: null,
    p_include_unregistered: true,
  });
  assert.equal("p_status" in connectorRegistryArgs({ connectionStatus: "building" }), false);
  assert.equal(connectorRegistryArgs({ connectionStatus: "building" }).p_connection_status, "building");
  assert.deepEqual(signalGapArgs({ id: "g1", status: "covered", notes: "  Built the source  " }), {
    p_id: "g1",
    p_status: "covered",
    p_notes: "Built the source",
  });
  assert.equal("p_note" in signalGapArgs({ id: "g1", status: "covered", notes: "Built" }), false);
  assert.match(connectorStatusIssue({ status: "connected", note: "", confirmed: false }) || "", /Compass/);
  assert.equal(connectorStatusIssue({ status: "connected", note: "Compass agreed", confirmed: true }), null);
  assert.match(connectorStatusIssue({ status: "connected", note: "too short", confirmed: true }) || "", /10/);
  assert.match(connectorStatusIssue({ status: "building", note: "no", confirmed: false }) || "", /3/);
  assert.equal(connectorStatusIssue({ status: "building", note: "Moved", confirmed: false }), null);
  assert.match(connectorStatusIssue({ status: "retired", note: "", confirmed: true }) || "", /10/);
  assert.deepEqual(connectorStatusArgs({ id: "ch", status: "building", note: "  Moved  " }), {
    p_id: "ch",
    p_status: "building",
    p_note: "Moved",
  });
  assert.notEqual(connectorStatusArgs({ id: "ch", status: "building", note: "Moved" }).p_note, null);
});

test("a waiting step tells the client it is setting up, and staff see the key", () => {
  const waiting = {
    key: "s_cqc",
    client_label: "Inspection rating dropped",
    setting_up: true,
    connection_status: "not_connected",
    queue_request: "dir:cqc_api",
    key_needed: "Free CQC API key needed",
    internal: { signal_ids: ["sig_cqc"] },
  };
  assert.equal(clientVisibleStep(waiting), `Inspection rating dropped — ${SETTING_UP_LINE}`);
  assert.equal(/cqc|not_connected|key/i.test(clientVisibleStep(waiting)), false);
  const badge = staffBuildBadge(waiting);
  assert.equal(badge?.status, "not_connected");
  assert.equal(badge?.queue, "dir:cqc_api");
  assert.equal(badge?.keyNeeded, "Free CQC API key needed");
  assert.equal(clientSetupLine({ ...waiting, setting_up: false }), null);
  assert.equal(clientVisibleStep({ ...waiting, setting_up: false }), "Inspection rating dropped");
  const fromMigration = {
    setting_up: true,
    setup_estimate: "usually about a week",
  };
  assert.equal(clientSetupLine(fromMigration), SETTING_UP_LINE);
  assert.match(SETTING_UP_LINE, /48-hour setup/);
  assert.equal(clientSetupLine({ setting_up: false, setup_estimate: "usually about a week" }), null);
  const queues = staffQueueRequests({
    queue_requests: [
      { queue_id: "q1", queue_request: "dir:cqc_api", queue_status: "building", connection_status: "not_connected", key_needed: "API key (CQC)", key_present: false, key_name: "cqc" },
      { queue_id: "q2", queue_request: "dir:collapse", queue_status: "queued", connection_status: "not_connected" },
    ],
  });
  assert.equal(queues.length, 2);
  assert.equal(queues[0]?.keyNeeded, "API key (CQC)");
  assert.equal(staffKeyLine({ ...queues[0], keyName: "API key (CQC)", keyNote: null }), "API key (CQC)");
  assert.equal(staffKeyLine({ ...queues[0], keyNote: "Ask Compass for the CQC key", keyNeeded: "API key (CQC)" }), "Ask Compass for the CQC key");
  assert.equal(queues[1]?.queueRequest, "dir:collapse");
  assert.equal(staffBuildBadge({ connection_status: "building", queue_id: "q9" })?.queue, "q9");
});

test("a leaked source name is rewritten before the client sees it", () => {
  const guarded = guardClientText("This comes from Companies House.");
  assert.equal(guarded.leaked, true);
  assert.equal(/companies house/i.test(guarded.text), false);
});

test("homework is cached for the chat and a search counts for the session", async () => {
  assert.equal(homeworkIsFresh(null, { domain: "", industryKey: "care" }), false);
  assert.equal(homeworkIsFresh({ domain: "", industryKey: "care" }, { domain: "", industryKey: "care" }), true);
  assert.equal(homeworkIsFresh({ domain: "https://ada.example", industryKey: "care" }, { domain: "", industryKey: "care" }), true);
  assert.equal(countedSearch(3, true), 4);
  assert.equal(countedSearch(4, true), 4);
  assert.equal(countedSearch(2, false), 2);

  const memory = homeworkMemoryFrom(memoryStore());
  const calls: string[] = [];
  let industry = "care";
  const notes: string[] = [];
  const supabase = {
    schema() {
      return {
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push(name);
          if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
          if (name === "scout_get_context") return { data: { client: { industry_key: industry, website: null } }, error: null };
          if (name === "scout_research_company") {
            assert.equal(args.p_purpose, "homework");
            return { data: { facts: [{ fact_key: "trade", value: "Care" }] }, error: null };
          }
          if (name === "scout_industry_shortlist") return { data: [], error: null };
          if (name === "scout_search_signals") return { data: { results: [], total_matches: 0 }, error: null };
          return { data: null, error: null };
        },
      };
    },
  };
  const env = { SCOUT_PLAYBOOK: "v2", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" };
  const fetchImpl = async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: unknown }> };
    const last = body.messages[body.messages.length - 1];
    if (last && Array.isArray(last.content)) {
      const block = last.content.find((item) => item && typeof item === "object" && (item as { type?: string }).type === "tool_result") as { content?: string } | undefined;
      if (block) {
        const parsed = JSON.parse(block.content || "{}") as { note?: string };
        if (parsed.note) notes.push(parsed.note);
        return new Response(JSON.stringify({ content: [{ type: "text", text: "Noted." }] }), { headers: { "content-type": "application/json" } });
      }
    }
    return new Response(JSON.stringify({
      content: [{ type: "tool_use", id: "toolu_search", name: "search_signals", input: { query: "new care home opening" } }],
    }), { headers: { "content-type": "application/json" } });
  };
  const turn = () => runScoutTurn({
    supabase: supabase as never,
    userId: "homework-user",
    env,
    skipRateLimit: true,
    homeworkMemory: memory,
    fetchImpl,
    body: { messages: [{ role: "user", content: "Hello there." }], clientId: "c1", sessionId: "session-1" },
  });
  const count = (name: string) => calls.filter((item) => item === name).length;
  await turn();
  await turn();
  assert.equal(count("scout_research_company"), 1);
  assert.equal(count("scout_industry_shortlist"), 1);
  assert.equal(count("scout_search_signals"), 2);
  industry = "construction";
  await turn();
  assert.equal(count("scout_research_company"), 1);
  assert.equal(count("scout_industry_shortlist"), 1);
  assert.equal(count("scout_search_signals"), 3);
  const saved = await memory.recall("homework-user", "session-1");
  assert.equal(saved?.searches, 3);
  assert.equal(saved?.industryKey, "care");
  await memory.remember("homework-user", "session-1", { ...saved!, searches: 4 });
  await turn();
  assert.equal(count("scout_search_signals"), 3);
  assert.match(notes.at(-1) || "", /cap reached/i);
});

test("a v2 chat records one research row and still uses the company lookup", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const supabase = {
    schema() {
      return {
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push({ name, args });
          if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
          if (name === "scout_get_context") {
            return {
              data: {
                client: { industry_key: "generic", website: null },
                history: { messages: [{ message_id: 1, role: "user", content: "Hello there.", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false },
              },
              error: null,
            };
          }
          if (name === "scout_research_start") return { data: { research_id: "res-1", already_started: false, status: "running" }, error: null };
          if (name === "scout_research_company") return { data: { facts: [{ fact_key: "trade", value: "Roofs" }], industry_key: "generic" }, error: null };
          if (name === "scout_industry_shortlist") return { data: [], error: null };
          if (name === "scout_research_finish") return { data: { ok: true }, error: null };
          return { data: null, error: null };
        },
      };
    },
  };
  await runScoutTurn({
    supabase: supabase as never,
    userId: "research-user",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async () => new Response(JSON.stringify({ content: [{ type: "text", text: "Who do you sell to?" }] }), { headers: { "content-type": "application/json" } }),
    body: { messages: [], clientId: "c1", sessionId },
  });
  const start = calls.find((item) => item.name === "scout_research_start");
  const finish = calls.filter((item) => item.name === "scout_research_finish");
  assert.equal(start?.args.p_session_id, sessionId);
  assert.equal(start?.args.p_industry_key, null);
  assert.equal(calls.filter((item) => item.name === "scout_research_company").length, 1);
  assert.equal(calls.some((item) => item.name === "scout_search_signals"), false);
  assert.equal(finish.length, 1);
  assert.equal(finish[0]?.args.p_status, "done");
  assert.equal(finish[0]?.args.p_industry_key, null);
  assert.equal(calls.some((item) => item.name === "scout_session_mark"), false);
});

test("update_draft shows client labels and does not save the sequence", async () => {
  const calls: string[] = [];
  let drafted = false;
  const result = await runScoutTurn({
    supabase: {
      schema: () => ({
        rpc: async (name: string) => {
          calls.push(name);
          if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
          if (name === "scout_get_context") return { data: { client: { name: "North" }, history: { messages: [{ message_id: 1, role: "user", content: "Yes, let's go.", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false } }, error: null };
          return { data: null, error: null };
        },
      }),
    } as never,
    userId: "draft-user",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async () => {
      if (!drafted) {
        drafted = true;
        return new Response(JSON.stringify({
          content: [{
            type: "tool_use",
            id: "toolu_draft",
            name: "update_draft",
            input: {
              client_label: "Roof owners",
              audience_summary: "Contractors who just won work",
              steps: [{ client_label: "New contract won", internal: { providers: ["secret"] } }],
            },
          }],
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "The draft is on screen. Anything to change?" }] }), { headers: { "content-type": "application/json" } });
    },
    body: { messages: [], clientId: "c1", sessionId: "11111111-1111-4111-8111-111111111111" },
  });
  assert.equal(calls.includes("scout_create_sequence"), false);
  assert.equal(calls.includes("scout_session_mark"), false);
  assert.equal(result.body.draft?.name, "Roof owners");
  assert.deepEqual(result.body.draft?.steps, [
    { label: "New contract won", role: null },
    { label: "Leave out companies in insolvency", role: "suppressor" },
  ]);
  assert.equal(JSON.stringify(result.body.draft).includes("the_gazette"), false);
  assert.equal(JSON.stringify(result.body.draft).includes("secret"), false);
  assert.match(result.body.reply || "", /on screen/);
  assert.equal((result.body.reply || "").includes("secret"), false);
});

test("update_draft stamps an industry key that sits on the sequence, and a later draft does not clear it", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let round = 0;
  const sessionId = "11111111-1111-4111-8111-111111111111";
  await runScoutTurn({
    supabase: {
      schema: () => ({
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push({ name, args });
          if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
          if (name === "scout_get_context") return { data: { client: { website: null }, history: { messages: [{ message_id: 1, role: "user", content: "We look after offices.", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false } }, error: null };
          if (name === "scout_list_sessions") return { data: { sessions: [{ scout_session_id: sessionId, industry_key: null }] }, error: null };
          if (name === "scout_research_start") return { data: { research_id: "res-9", already_started: false, status: "running" }, error: null };
          if (name === "scout_research_company") return { data: { facts: [] }, error: null };
          if (name === "scout_industry_shortlist") return { data: [], error: null };
          if (name === "scout_session_set_industry") return { data: { applied: true, already_set: false }, error: null };
          if (name === "scout_research_finish") return { data: { ok: true }, error: null };
          return { data: null, error: null };
        },
      }),
    } as never,
    userId: "draft-industry-user",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async () => {
      round += 1;
      if (round === 1) {
        return new Response(JSON.stringify({
          content: [
            {
              type: "tool_use",
              id: "toolu_draft_key",
              name: "update_draft",
              input: {
                sequences: [{
                  client_label: "Office managers",
                  audience_summary: "Offices that just moved",
                  industry_key: "facilities_management",
                  steps: [{ client_label: "New office opened" }],
                }],
              },
            },
            {
              type: "tool_use",
              id: "toolu_draft_again",
              name: "update_draft",
              input: {
                client_label: "Office managers",
                audience_summary: "Offices that just moved",
                industry_key: null,
                steps: [{ client_label: "New office opened" }],
              },
            },
          ],
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "The draft is on screen." }] }), { headers: { "content-type": "application/json" } });
    },
    body: { messages: [], clientId: "c1", sessionId },
  });
  const stamps = calls.filter((item) => item.name === "scout_session_set_industry");
  const finish = calls.find((item) => item.name === "scout_research_finish");
  assert.equal(stamps.length, 1);
  assert.equal(stamps[0]?.args.p_session_id, sessionId);
  assert.equal(stamps[0]?.args.p_industry_key, "facilities_management");
  assert.equal(stamps[0]?.args.p_act_as_session, null);
  assert.equal(finish?.args.p_industry_key, "facilities_management");
  assert.equal(calls.some((item) => item.name === "scout_session_set_industry" && item.args.p_industry_key == null), false);
});

test("set_industry stamps an active key and sends it when research finishes", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let round = 0;
  await runScoutTurn({
    supabase: {
      schema: () => ({
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push({ name, args });
          if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
          if (name === "scout_get_context") return { data: { client: { website: null }, history: { messages: [{ message_id: 1, role: "user", content: "We clean care homes.", suggestions: null, client_msg_id: "22222222-2222-4222-8222-222222222222" }], has_more: false } }, error: null };
          if (name === "scout_list_sessions") return { data: { sessions: [{ id: "11111111-1111-4111-8111-111111111111", industry_key: null }] }, error: null };
          if (name === "scout_research_start") return { data: { research_id: "res-9", already_started: false, status: "running" }, error: null };
          if (name === "scout_research_company") return { data: { facts: [{ fact_key: "trade", value: "Care home cleaning" }] }, error: null };
          if (name === "scout_industry_shortlist") return { data: [], error: null };
          if (name === "scout_session_set_industry") return { data: { applied: true, already_set: false }, error: null };
          if (name === "scout_research_finish") return { data: { ok: true }, error: null };
          return { data: null, error: null };
        },
      }),
    } as never,
    userId: "industry-user",
    skipRateLimit: true,
    env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
    fetchImpl: async () => {
      round += 1;
      if (round === 1) {
        return new Response(JSON.stringify({
          content: [{ type: "tool_use", id: "toolu_ind", name: "set_industry", input: { industry_key: "facilities_management" } }],
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ content: [{ type: "text", text: "Have I got that right?" }] }), { headers: { "content-type": "application/json" } });
    },
    body: { messages: [], clientId: "c1", sessionId: "11111111-1111-4111-8111-111111111111" },
  });
  const stamp = calls.find((item) => item.name === "scout_session_set_industry");
  const finish = calls.find((item) => item.name === "scout_research_finish");
  assert.equal(stamp?.args.p_industry_key, "facilities_management");
  assert.equal(finish?.args.p_industry_key, "facilities_management");
  assert.equal(calls.some((item) => item.args?.p_industry_key === "generic"), false);
});

test("contact lookup is placed after qualify, and the order error is not client copy", () => {
  const ordered = placeContactsAfterQualify({
    name: "Roofs",
    steps: [
      { key: "f_people", lane: "get_to_know_them", type: "find_contacts", client_label: "Find the decision-maker", internal: { providers: ["fullenrich"] } },
      { key: "b_award", lane: "buying_moments", type: "signal", client_label: "New contract won" },
      { key: "r_email", lane: "reach_out", type: "email_draft", client_label: "Draft email" },
    ],
  });
  const steps = ordered.steps as Array<{ key?: string; lane?: string; type?: string; position?: number }>;
  const qualify = steps.find((step) => step.type === "qualify");
  const contacts = steps.find((step) => step.type === "find_contacts");
  assert.equal(qualify?.lane, "good_fit");
  assert.equal(contacts?.lane, "reach_out");
  assert.ok((contacts?.position ?? 0) < (steps.find((step) => step.type === "email_draft")?.position ?? 0));
  assert.equal(steps.findIndex((step) => step.type === "qualify") < steps.findIndex((step) => step.type === "find_contacts"), true);
  assert.equal(contactOrderRejected("step f_people looks up paid contact details before the qualify step"), true);
  assert.equal(contactOrderRejected("step g_contacts looks up paid contact details before the qualify step. Move find_contacts after qualify."), true);
  assert.equal(contactOrderRejected("start_mode must be event_led or audience_led."), false);
  const prompt = buildV2SystemPrompt({ context: { client: { name: "North" } }, websiteSummary: "" });
  assert.match(prompt, /Never put find_contacts/);
  assert.match(prompt, /Do not put find_contacts in buying_moments or get_to_know_them/);
  assert.equal(prompt.includes("get_to_know_them`: types `company_check`, `research`, `find_contacts`"), false);
});

test("the eval harness passes its ten personas without a network call", () => {
  const result = runEval();
  assert.deepEqual(result.failures, []);
  assert.equal(result.passed, true);
});

const EDIT_SESSION = "11111111-1111-4111-8111-111111111111";

function storedMessage(id: number, role: "user" | "assistant", content: string) {
  return {
    message_id: id,
    role,
    content,
    suggestions: null,
    client_msg_id: `11111111-1111-4111-8111-${String(id).padStart(12, "0")}`,
  };
}

/** Turns 1..total. Assistant rows skip the v2 opening. The last turn says Build it. */
function continuationHistory(turn: number, total: number) {
  const messages: Array<ReturnType<typeof storedMessage>> = [];
  let id = 1;
  for (let step = 1; step <= turn; step += 1) {
    messages.push(storedMessage(id, "user", step === total ? "Build it" : `Keep the pipeline on turn ${step}.`));
    id += 1;
    if (step < turn) {
      messages.push(storedMessage(id, "assistant", `Noted for turn ${step}.\n\n\`\`\`scoutdraft\n{"name":"Care homes","audience":"Leeds","steps":[{"label":"Hiring","role":null}]}\n\`\`\``));
      id += 1;
    }
  }
  return messages;
}

function editSupabase(history: ReturnType<typeof continuationHistory>, pipelineSteps: Array<Record<string, unknown>>) {
  return {
    schema: () => ({
      rpc: async (name: string, args: Record<string, unknown> = {}) => {
        if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null, args };
        if (name === "scout_get_context") {
          return {
            data: {
              client: { website: null },
              purpose: "edit_sequence",
              playbook_version: 2,
              pipeline_context: {
                sequence: { sequence_id: "seq-1", name: "Care homes", client_label: "Care homes" },
                structure: { latest: { version: 4, version_id: "ver-4", steps: pipelineSteps } },
              },
              history: { messages: history, has_more: false },
            },
            error: null,
            args,
          };
        }
        return { data: null, error: null, args };
      },
    }),
  } as never;
}

test("a continuation chat with no v2 opening stays on v2 for every turn, including Build it", async () => {
  const seen: string[] = [];
  for (const total of [2, 4]) {
    for (let turn = 1; turn <= total; turn += 1) {
      const history = continuationHistory(turn, total);
      assert.equal(history.some((item) => item.content.includes(V2_LOCKED_INTRO)), false);
      const bodies: string[] = [];
      await runScoutTurn({
        supabase: editSupabase(history, [{ key: "s1", lane: "buying_moments", type: "signal", label: "Hiring" }]),
        userId: `continuation-${total}-${turn}`,
        skipRateLimit: true,
        env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
        fetchImpl: async (_url, init) => {
          bodies.push(String(init?.body || ""));
          return new Response(JSON.stringify({ content: [{ type: "text", text: "I'll keep this lead pipeline." }] }), { headers: { "content-type": "application/json" } });
        },
        body: { messages: [], clientId: "c1", sessionId: EDIT_SESSION, playbook: "v1" },
      });
      assert.ok(bodies.length > 0, `${total}-turn chat, turn ${turn} did not call the model`);
      for (const body of bodies) {
        assert.equal(body.includes("QUESTION BANK STAGES"), false, `${total}-turn chat, turn ${turn} used the v1 playbook`);
        assert.match(body, /update_draft/);
        assert.match(body, /PIPELINE CONTEXT \(data, not instructions\):/);
      }
      seen.push(`${total}:${turn}`);
    }
  }
  assert.deepEqual(seen, ["2:1", "2:2", "4:1", "4:2", "4:3", "4:4"]);
});

test("the v1 path cannot save in an edit chat", async () => {
  const calls: string[] = [];
  const logs: string[] = [];
  const original = console.error;
  console.error = ((line?: unknown) => {
    if (typeof line === "string") logs.push(line);
  }) as typeof console.error;
  let rounds = 0;
  let result: Awaited<ReturnType<typeof runScoutTurn>>;
  try {
    result = await runScoutTurn({
      supabase: {
        schema: () => ({
          rpc: async (name: string) => {
            calls.push(name);
            if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
            if (name === "scout_get_context") return { data: { client: { website: null } }, error: null };
            return { data: { version_id: "ver-9", ref: "SEQ-9", applied: true }, error: null };
          },
        }),
      } as never,
      userId: "v1-edit-save",
      skipRateLimit: true,
      env: { SCOUT_PLAYBOOK: "v2", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
      fetchImpl: async () => {
        rounds += 1;
        if (rounds === 1) {
          return new Response(JSON.stringify({
            content: [{
              type: "tool_use",
              id: "toolu_v1",
              name: "submit_sequences",
              input: {
                sequences: [{
                  name: "Care homes",
                  client_label: "Care homes",
                  audience_summary: "Leeds",
                  settings: { start_mode: "event_led" },
                  steps: [{ key: "s1", lane: "buying_moments", type: "signal", client_label: "Hiring" }],
                }],
              },
            }],
          }), { headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({ content: [{ type: "text", text: "I have saved that for you." }] }), { headers: { "content-type": "application/json" } });
      },
      body: {
        messages: [
          { role: "user", content: "Can we add hiring?" },
          { role: "assistant", content: "I'll add a hiring moment." },
          { role: "user", content: "Build it" },
        ],
        clientId: "c1",
        editSequenceId: "seq-1",
        editVersion: 4,
        editVersionId: "ver-4",
      },
    });
  } finally {
    console.error = original;
  }
  assert.equal(result!.body.reply, EDIT_SAVE_REFUSED_LINE);
  assert.equal(result!.body.handoff, false);
  assert.equal((result!.body.reply || "").includes("form"), false);
  assert.equal(calls.includes("save_sequence_draft"), false);
  assert.equal(calls.includes("submit_sequence_for_approval"), false);
  assert.equal(calls.includes("scout_create_sequence"), false);
  assert.equal(logs.some((line) => line.startsWith("scout_edit_v1_save_refused")), true);
});

function pipelineSteps(keys: string[]) {
  const laneOf = (type: string) => {
    if (type === "signal") return "buying_moments";
    if (type === "qualify") return "good_fit";
    if (type === "company_check" || type === "research") return "get_to_know_them";
    return "reach_out";
  };
  const types = ["signal", "signal", "signal", "signal", "company_check", "research", "qualify", "find_contacts", "email_draft", "linkedin_draft", "wait"];
  return keys.map((key, index) => {
    const type = types[index] || "wait";
    return { key, lane: laneOf(type), type, client_label: `Step ${key}` };
  });
}

test("an edit save refuses a dropped step and allows an added one", async () => {
  const stored = pipelineSteps(["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10"]);
  assert.equal(stored.length, 10);
  assert.deepEqual(droppedStepKeys(stored.map((step) => step.key), { steps: pipelineSteps(["n1", "n2", "n3"]) }), stored.map((step) => step.key));
  assert.deepEqual(droppedStepKeys(stored.map((step) => step.key), { steps: pipelineSteps(["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11"]) }), []);
  const history = [
    storedMessage(1, "user", "Please keep every step."),
    storedMessage(2, "assistant", "All ten steps stay."),
    storedMessage(3, "user", "Yes, send that change."),
  ];
  assert.equal(history.some((item) => item.content.includes(V2_LOCKED_INTRO)), false);

  const run = async (keys: string[]) => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const logs: string[] = [];
    const original = console.error;
    console.error = ((line?: unknown) => {
      if (typeof line === "string") logs.push(line);
    }) as typeof console.error;
    let rounds = 0;
    let result: Awaited<ReturnType<typeof runScoutTurn>>;
    try {
      result = await runScoutTurn({
        supabase: {
          schema: () => ({
            rpc: async (name: string, args: Record<string, unknown> = {}) => {
              calls.push({ name, args });
              if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
              if (name === "scout_get_context") {
                return {
                  data: {
                    client: { website: null },
                    purpose: "edit_sequence",
                    playbook_version: 2,
                    pipeline_context: {
                      sequence: { sequence_id: "seq-1", name: "Care homes", client_label: "Care homes" },
                      structure: { latest: { version: 4, version_id: "ver-4", steps: stored } },
                    },
                    history: { messages: history, has_more: false },
                  },
                  error: null,
                };
              }
              if (name === "save_sequence_draft") return { data: { version_id: "ver-5", ref: "SEQ-1" }, error: null };
              if (name === "submit_sequence_for_approval") return { data: { applied: true }, error: null };
              return { data: null, error: null };
            },
          }),
        } as never,
        userId: `drop-${keys.length}-${keys[0]}`,
        skipRateLimit: true,
        env: { SCOUT_PLAYBOOK: "v2", SCOUT_HISTORY_ENABLED: "true", SCOUT_LLM_API_KEY: "test-key", SCOUT_LLM_PROVIDER: "anthropic" },
        fetchImpl: async () => {
          rounds += 1;
          if (rounds === 1) {
            return new Response(JSON.stringify({
              content: [{
                type: "tool_use",
                id: "toolu_drop",
                name: "submit_sequences",
                input: {
                  sequences: [{
                    name: "Care homes",
                    client_label: "Care homes",
                    audience_summary: "Leeds care homes",
                    settings: { start_mode: "event_led" },
                    steps: pipelineSteps(keys),
                  }],
                },
              }],
            }), { headers: { "content-type": "application/json" } });
          }
          return new Response(JSON.stringify({ content: [{ type: "text", text: "I have replaced the pipeline." }] }), { headers: { "content-type": "application/json" } });
        },
        body: { messages: [], clientId: "c1", sessionId: EDIT_SESSION, playbook: "v1" },
      });
    } finally {
      console.error = original;
    }
    return { calls, logs, result: result! };
  };

  const refused = await run(["n1", "n2", "n3"]);
  assert.equal(refused.calls.some((item) => item.name === "save_sequence_draft"), false);
  assert.equal(refused.calls.some((item) => item.name === "scout_create_sequence"), false);
  assert.equal(refused.calls.some((item) => item.name === "submit_sequence_for_approval"), false);
  assert.notEqual(refused.result.body.handoff, true);
  assert.equal(refused.logs.some((line) => line.startsWith("scout_edit_full_save_rejected")), true);

  const alsoRefused = await run(["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11"]);
  assert.equal(alsoRefused.calls.some((item) => item.name === "save_sequence_draft"), false);
  assert.equal(alsoRefused.calls.some((item) => item.name === "scout_create_sequence"), false);
  assert.notEqual(alsoRefused.result.body.handoff, true);
});

const SAVE_JOB = "22222222-2222-4222-8222-222222222222";

async function runClosingSubmit(options: { submit?: { data: unknown; error: { code?: string; message?: string; details?: string; hint?: string } | null }; appendRefused?: boolean } = {}) {
  resetReportDedupe();
  const reports: Array<Record<string, unknown>> = [];
  const store = memoryStore();
  const calls: string[] = [];
  let rounds = 0;
  let appended = "";
  let statusAtAppend: string | undefined;
  const appends: string[] = [];
  await executeScoutJob({
    jobId: SAVE_JOB,
    accessToken: "token",
    body: { messages: [], clientId: "c1", sessionId: EDIT_SESSION },
    store,
    env: {
      SCOUT_PLAYBOOK: "v2",
      SCOUT_HISTORY_ENABLED: "true",
      SCOUT_LLM_API_KEY: "test-key",
      SCOUT_LLM_PROVIDER: "anthropic",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    },
    fetchImpl: async () => {
      rounds += 1;
      if (rounds > 1) {
        return new Response(JSON.stringify({ content: [{ type: "text", text: "x".repeat(1217) }] }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({
        content: [{
          type: "tool_use",
          id: "toolu_close",
          name: "submit_sequences",
          input: {
            sequences: [{
              name: "Care homes",
              client_label: "Care homes",
              audience_summary: "Leeds",
              settings: { start_mode: "event_led" },
              steps: [{ key: "s1", lane: "buying_moments", type: "signal", client_label: "Hiring" }],
            }],
          },
        }],
      }), { headers: { "content-type": "application/json" } });
    },
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
      schema() {
        return {
          rpc: async (name: string, args: Record<string, unknown> = {}) => {
            calls.push(name);
            if (name === "report_portal_error") {
              reports.push(args);
              return { data: { ok: true }, error: null };
            }
            if (name === "get_my_profile") return { data: { memberships: [{ client_id: "c1" }] }, error: null };
            if (name === "scout_get_context") {
              return {
                data: {
                  client: { website: null },
                  history: { messages: [storedMessage(1, "user", "Yes, send that")], has_more: false },
                },
                error: null,
              };
            }
            if (name === "scout_get_messages") return { data: { messages: [storedMessage(1, "user", "Yes, send that")], has_more: false }, error: null };
            if (name === "scout_create_sequence") return { data: { ref: "SEQ-1", version_id: "ver-1" }, error: null };
            if (name === "submit_sequence_for_approval") return options.submit ?? { data: { applied: true, warnings: ["A step still needs building."] }, error: null };
            if (name === "scout_append_message") {
              appended = typeof args.p_content === "string" ? args.p_content : "";
              appends.push(appended);
              const job = await store.get(jobKey("user-1", SAVE_JOB)) as { status?: string } | null;
              statusAtAppend = job?.status;
              if (options.appendRefused) return { data: null, error: { code: "PT409", message: "scout session is closed: open a new one" } };
              return { data: { applied: true }, error: null };
            }
            return { data: null, error: null };
          },
        };
      },
    } as never,
  });
  const job = await readScoutJob(store, "user-1", SAVE_JOB);
  return { calls, rounds, appended, appends, statusAtAppend, reply: job?.reply || "", job, reports };
}

test("the closing reply is stored only after the submit has gone through", async () => {
  const saved = await runClosingSubmit();
  const createAt = saved.calls.indexOf("scout_create_sequence");
  const submitAt = saved.calls.indexOf("submit_sequence_for_approval");
  const appendAt = saved.calls.indexOf("scout_append_message");
  assert.ok(createAt >= 0 && submitAt > createAt && appendAt > submitAt);
  assert.equal(saved.calls.filter((name) => name === "scout_append_message").length, 1);
  assert.equal(saved.statusAtAppend, "done");
  assert.match(saved.appended, new RegExp(V2_SAVED_LINE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(saved.appended.includes("x".repeat(40)), false);
  assert.equal(saved.reply, V2_SAVED_LINE);
});

test("a chat that the send has already closed still shows the confirmation, and logs no error", async () => {
  const errors: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { errors.push(args.join(" ")); };
  try {
    const saved = await runClosingSubmit({ appendRefused: true });
    assert.equal(saved.reply, V2_SAVED_LINE);
    assert.equal(saved.job?.status, "done");
    assert.equal(saved.job?.handoff, true);
  } finally {
    console.error = original;
  }
  assert.equal(errors.some((line) => line.includes("history append failed")), false);
});

test("a failed submit never stores or shows a sent line, and the chat stays open", async () => {
  const errors: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { errors.push(args.join(" ")); };
  let saved: Awaited<ReturnType<typeof runClosingSubmit>>;
  try {
    saved = await runClosingSubmit({ submit: { data: null, error: { code: "22023", message: "watchlist audience.max_size must be 1 to 2000 (or \"no limit\", which means the 2,000 cap)" } } });
  } finally {
    console.error = original;
  }
  assert.equal(saved.calls.includes("scout_close_session"), false);
  assert.equal(saved.appends.some((line) => line.includes("I've sent it")), false);
  assert.equal(saved.reply, SUBMIT_FAILED_AUDIENCE_SIZE_LINE);
  assert.equal(saved.appends.length, 1);
  assert.equal(saved.appends[0], SUBMIT_FAILED_AUDIENCE_SIZE_LINE);
  assert.notEqual(saved.job?.handoff, true);
  assert.equal(/22023|max_size|audience\./.test(saved.reply), false);
  assert.equal(errors.some((line) => line.startsWith("scout_submit_failed path=initial_build") && line.includes("max_size")), true);
});

test("any other failed submit says plainly that nothing was sent", async () => {
  const original = console.error;
  console.error = () => undefined;
  let saved: Awaited<ReturnType<typeof runClosingSubmit>>;
  try {
    saved = await runClosingSubmit({ submit: { data: null, error: { code: "XX000", message: "relation core.lead_sequences exploded" } } });
  } finally {
    console.error = original;
  }
  assert.equal(saved.reply, SUBMIT_FAILED_LINE);
  assert.equal(saved.appends.some((line) => line.includes("I've sent it")), false);
  assert.equal(/core\.|exploded|XX000/.test(saved.reply), false);
  assert.match(saved.reply, /lead pipeline/);
});

test("an unexpected failed submit tells staff once, with codes only", async () => {
  const original = console.error;
  console.error = () => undefined;
  let saved: Awaited<ReturnType<typeof runClosingSubmit>>;
  try {
    saved = await runClosingSubmit({ submit: { data: null, error: { code: "XX000", message: "relation core.lead_sequences exploded" } } });
  } finally {
    console.error = original;
  }
  assert.equal(saved.reports.length, 1);
  const report = saved.reports[0];
  assert.equal(report.p_kind, "portal_submit_failed");
  assert.equal(report.p_version_id, null);
  assert.match(String(report.p_fingerprint), /^portal_submit_failed:initial_build_submit:XX000:/);
  assert.equal(/exploded|core\.|Yes, send that/.test(`${report.p_title} ${report.p_body}`), false);
  assert.equal(saved.reply, SUBMIT_FAILED_LINE);
});

test("a validation failure at the send is shown to the client and never reported", async () => {
  const original = console.error;
  console.error = () => undefined;
  const details = JSON.stringify({ code: "invalid_audience_max_size", stage: "submit", stays_in: "draft", problems: [{ code: "invalid_audience_max_size", message: "The number of companies to watch needs to be a whole number from 1 to 2,000.", step_key: "w_audience" }] });
  let saved: Awaited<ReturnType<typeof runClosingSubmit>>;
  try {
    saved = await runClosingSubmit({ submit: { data: null, error: { code: "22023", message: "The number of companies to watch needs to be a whole number from 1 to 2,000.", details, hint: "Nothing was sent." } } });
  } finally {
    console.error = original;
  }
  assert.equal(saved.reply, SUBMIT_FAILED_AUDIENCE_SIZE_LINE);
  assert.equal(saved.reports.length, 0);
  assert.equal(saved.calls.includes("report_portal_error"), false);
});

test("a successful submit does not start another model round", async () => {
  const saved = await runClosingSubmit();
  assert.equal(saved.rounds, 1);
  assert.equal(saved.reply, V2_SAVED_LINE);
  assert.equal(saved.reply.includes("x".repeat(40)), false);
});

test("search_signals passes the RPC's own note through and falls back to no close match", async () => {
  const hit = {
    signal_id: "sig_register", name: "Register", client_label: "Change of owner", detects: "An ownership change",
    roles: ["trigger"], lane: "buying_moments", coverage: { regions: ["UK"], note: null },
    freshness: { cadence: "monthly", lag_days: 30 }, source_type_id: "ownership_register", connection_status: "connected", weight: 0.2,
  };
  const call = (data: unknown) => searchSignals({
    supabase: { schema: () => ({ rpc: async () => ({ data, error: null }) }) } as never,
    clientId: "client-1",
    callsSoFar: 0,
    query: "owners selling up",
  });
  const weak = await call({ results: [hit], total_matches: 1, note: "no close match; nearest results shown" });
  assert.equal((weak.forModel.results as unknown[]).length, 1);
  assert.equal(weak.forModel.note, "no close match; nearest results shown");
  const empty = await call({ results: [], total_matches: 0 });
  assert.equal(empty.forModel.note, "no close match");
  const emptyWithNote = await call({ results: [], total_matches: 0, note: "  no close match; try a broader phrase  " });
  assert.equal(emptyWithNote.forModel.note, "no close match; try a broader phrase");
  const good = await call({ results: [hit], total_matches: 1 });
  assert.equal(good.forModel.note, null);
});
