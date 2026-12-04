import type { HandoffSequence } from "@/lib/scout/handoff";

export const SUBMIT_SEQUENCES_TOOL = {
  name: "submit_sequences",
  description: "Save the sequence the client has just confirmed. Call this once, after they agree the recap. This is the only action you can take. You cannot send email, leave notes, or post comments. Do not say you have done any of those, and do not say anything is saved until this tool returns ok.",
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

/** Drop claims that a sequence exists, or is already on screen, when the save did not succeed. */
const UNSAVED_CLAIM = /\b(built|saved|drafted)\b|draft sequence is on the right|appearing on the right|on the right|on screen|draft is appearing|put (that|those|it) in your draft/i;

export function withoutUnsavedClaims(text: string, saved: boolean): string {
  if (saved) return text;
  return text
    .split("\n")
    .map((line) => line
      .split(/(?<=[.!?]) +/)
      .filter((sentence) => !UNSAVED_CLAIM.test(sentence))
      .join(" "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
