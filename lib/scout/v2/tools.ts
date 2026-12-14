import { SUBMIT_SEQUENCES_TOOL } from "@/lib/scout/tool";
import { CLIENT_NOT_RUNNING_LINE, SCOUT_MATCH_STRICTNESS } from "@/lib/scout/v2/pipeline-settings";
import { CLASSIFIED_INDUSTRY_KEYS } from "@/lib/scout/v2/research-record";
import { fallbackVocabulary, type SeqVocabulary } from "@/lib/scout/v2/vocabulary";

export const listSpecSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    sic_prefixes: { type: "array", maxItems: 25, items: { type: "string", pattern: "^\\d{2,5}$" } },
    postcode_areas: { type: "array", items: { type: "string", pattern: "^[A-Za-z]{1,2}$" } },
    regions: { type: "array", items: { type: "string" } },
    entity_types: { type: "array", items: { type: "string", enum: ["ltd", "llp", "plc"] } },
    min_company_age_years: { type: ["number", "null"], minimum: 0 },
    min_staff: { type: ["integer", "null"], minimum: 0 },
    max_staff: { type: ["integer", "null"], minimum: 0 },
    exclusions: {
      type: "array",
      items: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    },
  },
} as const;

/** Only when the client asks to leave out, or keep only, kinds of company. Values are checked against the vocabulary when the lead pipeline is saved. */
export const companyFilterSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    entity_types: { type: "array", items: { type: "string" } },
    exclude_entity_types: { type: "array", items: { type: "string" } },
    company_status: { type: "array", items: { type: "string" } },
    exclude_company_status: { type: "array", items: { type: "string" } },
    email_policy: { type: "string" },
  },
} as const;

export const pipelineSettingsSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    refuse_insolvent: { type: "boolean" },
    company_filter: companyFilterSchema,
    match_strictness: { type: "string", enum: [...SCOUT_MATCH_STRICTNESS] },
    daily_intake_limit: { type: "integer", minimum: 0, maximum: 1000 },
  },
} as const;

export function settingsSchema() {
  return {
    type: "object",
    additionalProperties: true,
    properties: {
      start_mode: { type: "string", enum: ["event_led", "audience_led"] },
      watchlist_action: { type: "string", enum: ["wait_for_signal", "enrich_now"] },
      pipeline_settings: pipelineSettingsSchema,
      qualification_rules: {
        type: "object",
        additionalProperties: true,
        properties: { list_spec: listSpecSchema },
      },
    },
  };
}

function internalSettingsSchema() {
  return {
    type: "object",
    additionalProperties: true,
    properties: {
      readiness: {
        type: "object",
        additionalProperties: true,
        description: "Object, never a bare string. Use { note } for a sentence.",
        properties: {
          note: { type: "string" },
          ready_now: { type: "array", items: { type: "string" } },
          needs_adapter: { type: "array", items: { type: "string" } },
        },
      },
      source_notes: {
        description: "Object { note } or an array of strings. Never a bare string.",
        anyOf: [
          { type: "object", additionalProperties: true, properties: { note: { type: "string" } } },
          { type: "array", items: { type: "string" } },
        ],
      },
      scout_rationale: {
        type: "object",
        additionalProperties: true,
        description: "Object, never a bare string. Use { note } for a sentence.",
        properties: { note: { type: "string" } },
      },
      open_questions: { type: "array", items: { type: "string" } },
      coverage: {
        type: "object",
        additionalProperties: true,
        description: "Scout's own coverage note for staff. The portal figure is the one that counts.",
        properties: {
          level: { type: "string", enum: ["good", "thin", "none"] },
          weak_steps: { type: "array", items: { type: "string" } },
          fallback: { type: "string", enum: ["target_list", "none"] },
          note: { type: "string" },
        },
      },
    },
  };
}

/** Empty when the vocabulary has no step_type_runnability, which is live before 0136. */
export function stepTypeRunnabilityClause(vocabulary: SeqVocabulary): string {
  const map = vocabulary.step_type_runnability;
  if (!map) return "";
  const parts = Object.entries(map).map(([type, row]) => {
    const reason = row.reason ? ` ${row.reason}` : "";
    return `${type} has_engine_hook ${row.has_engine_hook} handled_by ${row.handled_by} needs_source ${row.needs_source} runs_now ${row.runs_now}.${reason}`;
  });
  return parts.length ? ` step_type_runnability: ${parts.join(" ")}` : "";
}

function stepSchema(vocabulary: SeqVocabulary) {
  return {
    type: "object",
    additionalProperties: true,
    properties: {
      key: { type: "string" },
      lane: { type: "string", enum: vocabulary.lanes },
      type: { type: "string", enum: vocabulary.step_types },
      role: { type: "string", description: "Exclusion steps must carry role suppressor." },
      client_label: { type: "string" },
      client_settings: { type: "object" },
    },
  };
}

export function buildV2Tools(vocabulary: SeqVocabulary = fallbackVocabulary()) {
  const sharedSettings = settingsSchema();
  const steps = {
    type: "array",
    description: "Each source ref or directory code is listed once per step. Exclusion steps must carry role suppressor.",
    items: stepSchema(vocabulary),
  };
  const submit = {
    ...SUBMIT_SEQUENCES_TOOL,
    description: `Save the one lead pipeline the client has just confirmed. Step type is one of: ${vocabulary.step_types.join(", ")}. watchlist is the audience-led start and belongs in buying_moments, with internal.audience. Exclusion steps must carry role suppressor. settings.start_mode is event_led or audience_led. settings.watchlist_action is wait_for_signal or enrich_now, and only for audience_led. settings.pipeline_settings.refuse_insolvent is true or false, and is only sent when the client chose; leave it out otherwise. settings.pipeline_settings.company_filter is only sent when the client asks to leave out, or keep only, kinds of company; it holds the lists entity_types, exclude_entity_types, company_status and exclude_company_status. settings.pipeline_settings.match_strictness is events_only, signals_only or open. Never send strict. settings.pipeline_settings.daily_intake_limit is a whole number from 0 to 1000. The usual number is 50. 0 pauses intake. Only send it when the client asks for a different number. When refuse_insolvent is true, include a signal step with key x_insolvency, role suppressor and the client label for leaving out companies in insolvency. The portal attaches that step's sources only when they are active. settings.qualification_rules.list_spec is the target list: sector codes, areas, company types, age, size and exclusions. Do not send tier keys. internal_settings.source_notes is an object { note } or an array of strings, never a bare string. internal_settings.coverage is the staff note { level, weak_steps, fallback, note }. List each source ref or directory code once per step. Call this once. Do not say anything is saved until this tool returns ok. A step that is not connected yet is still a valid choice. Never mention connection status.`,
    input_schema: {
      ...SUBMIT_SEQUENCES_TOOL.input_schema,
      properties: {
        sequences: {
          ...SUBMIT_SEQUENCES_TOOL.input_schema.properties.sequences,
          minItems: 1,
          maxItems: 1,
          items: {
            ...SUBMIT_SEQUENCES_TOOL.input_schema.properties.sequences.items,
            properties: {
              ...SUBMIT_SEQUENCES_TOOL.input_schema.properties.sequences.items.properties,
              settings: sharedSettings,
              internal_settings: internalSettingsSchema(),
              steps,
            },
          },
        },
      },
    },
  };
  return [
    {
      name: "search_signals",
      description: "Look up the signal library. The client never sees this result.",
      input_schema: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: { type: "string" },
          role: { type: "string" },
          lane: { type: "string" },
          region: { type: "string" },
          limit: { type: "integer" },
        },
      },
    },
    {
      name: "update_draft",
      description: `Show the draft in the chat. Send only the fields that changed. The first call needs client_label or name, audience_summary, steps with client_label, settings.pipeline_settings and settings.qualification_rules.list_spec. A later call can send just the changed fields. Exclusion steps must carry role suppressor. Put industry_key on this call, or on the sequence, when it is one of the active keys. A later call that omits it leaves the recorded key as it is. This does not save the lead pipeline. shown is true only when that draft will appear on screen. If shown is false, do not say a draft is on screen. If ok is false, nothing changed: the client still sees the previous draft, so never say the change is made, on its way or coming. Steps are matched by key, and current_steps lists the keys as they stand. A step you leave out stays. When the client asks you to draft it and there is no draft yet, call this tool in that turn. Do not say it is coming instead. issues lists problems for you, such as an unknown step type, a target-list problem, or a daily intake limit outside 0 to 1000. daily_intake_limit is a whole number from 0 to 1000. The usual number is 50 and 0 pauses intake. Only send it when the client asks for a different number. Tell the client what you did in plain words. Do not quote issue codes. Pick the signal that fits the client, including one that is not connected yet. Never mention connection status. If a step is not running yet, tell the client once: "${CLIENT_NOT_RUNNING_LINE}." Do not name the source.`,
      input_schema: {
        type: "object",
        additionalProperties: true,
        properties: {
          name: { type: "string" },
          client_label: { type: "string" },
          audience_summary: { type: "string" },
          settings: sharedSettings,
          steps,
          sequences: { type: "array", items: { type: "object", additionalProperties: true } },
          industry_key: { type: "string", enum: [...CLASSIFIED_INDUSTRY_KEYS] },
        },
      },
    },
    {
      name: "set_industry",
      description: "Record the industry when you are confident it is one of the active keys. Omit the call if you are not sure. Never send generic.",
      input_schema: {
        type: "object",
        additionalProperties: false,
        required: ["industry_key"],
        properties: {
          industry_key: { type: "string", enum: [...CLASSIFIED_INDUSTRY_KEYS] },
        },
      },
    },
    submit,
    {
      name: "propose_memory_update",
      description: "Note one confirmed business fact for the recap. If this fails, carry on and do not tell the client.",
      input_schema: {
        type: "object",
        additionalProperties: false,
        required: ["fact_key", "value", "section", "client_label"],
        properties: {
          fact_key: { type: "string" },
          value: {},
          section: { type: "string" },
          client_label: { type: "string" },
          sequence_id: { type: "string" },
          shown_as: { type: "string" },
          source: { type: "string" },
          client_summary: { type: "string" },
          sequence_patch: { type: "object" },
        },
      },
    },
    {
      name: "confirm_memory_update",
      description: "Confirm, decline or edit facts after the recap. If this fails, carry on and do not tell the client.",
      input_schema: {
        type: "object",
        additionalProperties: false,
        required: ["update_ids", "decision"],
        properties: {
          update_ids: { type: "array", items: { type: "string" } },
          decision: { type: "string", enum: ["confirm", "decline", "edit"] },
          value: {},
          note: { type: "string" },
        },
      },
    },
    {
      name: "research_company",
      description: "Read the registry profile for this client. Do not read the result out as a source name.",
      input_schema: { type: "object", additionalProperties: true },
    },
  ] as const;
}

export const PROPOSE_EDITS_TOOL = {
  name: "propose_edits",
  description: "Check changes to the lead pipeline without saving them. Each call adds to this chat's pending changes: send only the new ones. Add start_over:true to drop the pending ones first. Name every step by its key. Never restate steps or settings that are not changing. Returns the pending actions, the steps as they would be, and issues. Saves nothing.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["ops", "change_summary"],
    properties: {
      start_over: { type: "boolean" },
      change_summary: { type: "string", maxLength: 300, description: "One line, plain words, for the team." },
      ops: {
        type: "array",
        minItems: 1,
        maxItems: 40,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["op"],
          properties: {
            op: { type: "string", enum: ["add", "replace", "remove", "move", "set_setting", "unset_setting", "set_meta"] },
            key: { type: "string", description: "Existing step key (replace, remove, move)." },
            step: {
              type: "object",
              additionalProperties: false,
              required: ["type", "client_label"],
              properties: {
                key: { type: "string" },
                type: { type: "string" },
                client_label: { type: "string" },
                client_settings: { type: "object" },
                internal: { type: "object", description: "As on a new lead pipeline: role, signal_ids, audience and the other internal fields. A replace cannot use this." },
              },
            },
            lane: { type: "string", enum: ["buying_moments", "get_to_know_them", "good_fit", "reach_out"] },
            after: { type: "string" },
            before: { type: "string" },
            position: { type: "string", enum: ["first", "last"] },
            client_label: { type: "string" },
            client_settings_merge: { type: "object" },
            client_settings_replace: { type: "object" },
            path: { type: "array", minItems: 2, maxItems: 8, items: { type: "string" } },
            value: {},
            mode: { type: "string", enum: ["replace", "append", "remove_value"] },
            name: { type: "string" },
            audience_summary: { type: "string" },
            sources: {
              type: "object",
              description: "Replace only. Send just the lists that change. An empty list removes that source and needs a reason. Omitted lists stay as they are.",
              properties: {
                directory_source_ids: { type: "array", items: { type: "string" } },
                directory_codes: { type: "array", items: { type: "string" } },
                providers: { type: "array", items: { type: "string" } },
                custom_sources: { type: "array", items: { type: "object" } },
              },
            },
            reason: { type: "string", minLength: 5, maxLength: 500, description: "The client's reason, in their words. Required for remove and unset_setting, when a source is removed, and when a setting would empty a value." },
          },
        },
      },
    },
  },
} as const;

export const SUBMIT_EDITS_TOOL = {
  name: "submit_edits",
  description: "Save the pending changes and send them to the ScoutDesk team for approval. Call once, after the client agrees to the recap.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["change_summary"],
    properties: { change_summary: { type: "string", maxLength: 300 } },
  },
} as const;

type ScoutChatTool = { readonly name: string; readonly description: string; readonly input_schema: object };

/** New chats keep update_draft and submit_sequences. Edit chats use the ops tools instead. */
export function toolsForScoutChat(vocabulary: SeqVocabulary = fallbackVocabulary(), editing = false): ScoutChatTool[] {
  const tools: ScoutChatTool[] = [...buildV2Tools(vocabulary)];
  if (!editing) return tools;
  return tools.flatMap((tool) => {
    if (tool.name === "update_draft") return [PROPOSE_EDITS_TOOL];
    if (tool.name === "submit_sequences") return [SUBMIT_EDITS_TOOL];
    return [tool];
  });
}

export const V2_TOOLS = buildV2Tools();
