import { SUBMIT_SEQUENCES_TOOL } from "@/lib/scout/tool";

const submit = {
  ...SUBMIT_SEQUENCES_TOOL,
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
