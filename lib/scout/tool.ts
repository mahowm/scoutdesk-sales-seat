import type { HandoffSequence } from "@/lib/scout/handoff";

export const SUBMIT_SEQUENCES_TOOL = {
  name: "submit_sequences",
  description: "Save the sequence the client has just confirmed. Call this once, after they agree the recap. Do not tell them anything is built, saved, or drafted until this tool returns ok.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["sequences"],
    properties: {
      sequences: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          additionalProperties: true,
          properties: {
            name: { type: "string" },
            client_label: { type: "string" },
            audience_summary: { type: "string" },
            change_summary: { type: "string" },
            linked_ref: { type: ["string", "null"] },
            link_kind: { type: ["string", "null"] },
            link_back: { type: "boolean" },
            settings: { type: "object" },
            internal_settings: { type: "object" },
            steps: { type: "array", items: { type: "object" } },
            source_ids: { type: "array", items: { type: "string" } },
          },
        },
      },
    },
  },
} as const;

export type ToolUse = { id: string; name: string; input: unknown };

export function sequencesFromTool(input: unknown): HandoffSequence[] {
  if (!input || typeof input !== "object") return [];
  const row = input as { sequences?: unknown };
  if (!Array.isArray(row.sequences)) return [];
  return row.sequences.filter((item): item is HandoffSequence => Boolean(item) && typeof item === "object" && !Array.isArray(item));
}

/** Drop claims that a sequence exists when the tool did not save one. */
export function withoutUnsavedClaims(text: string, saved: boolean): string {
  if (saved) return text;
  const kept = text
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !/\b(built|saved|drafted)\b|draft sequence is on the right|put (that|those|it) in your draft/i.test(sentence));
  return kept.join(" ").trim();
}
