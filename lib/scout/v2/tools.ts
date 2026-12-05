import { SUBMIT_SEQUENCES_TOOL } from "@/lib/scout/tool";
import { CLASSIFIED_INDUSTRY_KEYS } from "@/lib/scout/v2/research-record";
import { V2_STEP_TYPES } from "@/lib/scout/v2/submit";

const internalSettingsSchema = {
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
  },
};

const submit = {
  ...SUBMIT_SEQUENCES_TOOL,
  description: `Save the one lead pipeline the client has just confirmed. Step type is one of: ${V2_STEP_TYPES.join(", ")}. watchlist is the audience-led start and belongs in buying_moments, with internal.audience. settings.start_mode is event_led or audience_led. settings.watchlist_action is wait_for_signal or enrich_now, and only for audience_led. internal_settings.source_notes is an object { note } or an array of strings, never a bare string. List each source ref or directory code once per step. Call this once. Do not say anything is saved until this tool returns ok.`,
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
            internal_settings: internalSettingsSchema,
            steps: {
              type: "array",
              description: "Each source ref or directory code is listed once per step.",
              items: { type: "object" },
            },
          },
        },
      },
    },
  },
};

export const V2_TOOLS = [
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
    description: "Show the draft in the chat. Send client_label or name, audience_summary, and steps with client_label. Exclusion steps must carry role 'suppressor'. Put industry_key on this call, or on the sequence, when it is one of the active keys. A later call that omits it leaves the recorded key as it is. This does not save the lead pipeline. shown is true only when that draft will appear on screen. If shown is false, do not say a draft is on screen. You may say it is coming.",
    input_schema: {
      type: "object",
      additionalProperties: true,
      properties: {
        name: { type: "string" },
        client_label: { type: "string" },
        audience_summary: { type: "string" },
        steps: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: true,
            properties: {
              client_label: { type: "string" },
              type: { type: "string" },
              role: { type: "string", description: "Exclusion steps must carry role 'suppressor'." },
              client_settings: { type: "object" },
            },
          },
        },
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
