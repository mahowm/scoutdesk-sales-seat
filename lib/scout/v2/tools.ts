import { SUBMIT_SEQUENCES_TOOL } from "@/lib/scout/tool";
import { V2_STEP_TYPES } from "@/lib/scout/v2/submit";

const submit = {
  ...SUBMIT_SEQUENCES_TOOL,
  description: `Save the one sequence the client has just confirmed. Step type is one of: ${V2_STEP_TYPES.join(", ")}. watchlist is the audience-led start and belongs in buying_moments, with internal.audience. settings.start_mode is event_led or audience_led. settings.watchlist_action is wait_for_signal or enrich_now, and only for audience_led. Call this once. Do not say anything is saved until this tool returns ok.`,
  input_schema: {
    ...SUBMIT_SEQUENCES_TOOL.input_schema,
    properties: {
      sequences: {
        ...SUBMIT_SEQUENCES_TOOL.input_schema.properties.sequences,
        minItems: 1,
        maxItems: 1,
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
    description: "Update the draft the client sees. This does not save the sequence.",
    input_schema: { type: "object", additionalProperties: true },
  },
  submit,
  {
    name: "propose_memory_update",
    description: "Propose one confirmed business fact. The client confirms it later.",
    input_schema: { type: "object", additionalProperties: true },
  },
  {
    name: "confirm_memory_update",
    description: "Confirm the proposed facts after the recap.",
    input_schema: { type: "object", additionalProperties: true },
  },
  {
    name: "note_for_team",
    description: "A staff-only note. The client never sees it.",
    input_schema: { type: "object", additionalProperties: true },
  },
  {
    name: "research_company",
    description: "Read the registry profile for this client. Do not read the result out as a source name.",
    input_schema: { type: "object", additionalProperties: true },
  },
] as const;
