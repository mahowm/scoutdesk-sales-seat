import type { HandoffSequence } from "@/lib/scout/handoff";

export const SUBMIT_SEQUENCES_TOOL = {
  name: "submit_sequences",
  description: "Save the lead pipeline the client has just confirmed. Call this once, after they agree the recap. This is the only action you can take. You cannot send email, leave notes, or post comments. Do not say you have done any of those, and do not say anything is saved until this tool returns ok.",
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

/** A sequence was saved. These sentences stay only after submit_sequences succeeds. */
const SAVE_CLAIM = /\b(built|saved|drafted)\b|put (that|those|it) in your draft/i;
/** The draft panel is on screen. These sentences stay when that panel was returned. */
const SCREEN_CLAIM = /draft sequence is on the right|appearing on the right|on the right|on screen|draft is appearing/i;

export function withoutUnsavedClaims(text: string, saved: boolean, draftShown = false): string {
  if (saved) return text;
  return text
    .split("\n")
    .map((line) => line
      .split(/(?<=[.!?]) +/)
      .filter((sentence) => {
        if (SAVE_CLAIM.test(sentence)) return false;
        if (!draftShown && SCREEN_CLAIM.test(sentence)) return false;
        return true;
      })
      .join(" "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
