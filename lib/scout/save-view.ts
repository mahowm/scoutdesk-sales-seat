import "server-only";
import { buildProgress, type ShownLane } from "@/lib/scout/build-view";
import { stripForClient } from "@/lib/scout/vendor-redact";

export function clientSafeStepName(value: string): string | null {
  const trimmed = value.replace(/\s+/g, " ").trim();
  const stripped = stripForClient(trimmed);
  if (!stripped || stripped !== trimmed) return null;
  if (stripped.length < 2 || stripped.length > 80) return null;
  return stripped;
}

export type ScoutSaveView =
  | { mode: "building"; status: string; lanes: ShownLane[]; progress: number }
  | { mode: "confirmation"; text: string }
  | { mode: "error"; text: string; manual: true }
  | { mode: "idle" };

/** The animation stays only while the job is running. A finished job shows the tool reply. */
export function scoutSaveView(input: {
  status?: string;
  phase?: string;
  reply?: string;
  error?: string;
  reducedMotion: boolean;
  tick: number;
}): ScoutSaveView {
  if (input.status === "error") {
    return {
      mode: "error",
      text: stripForClient(input.error || input.reply || "Scout could not save that lead pipeline. You can fill in the form instead."),
      manual: true,
    };
  }
  if (input.status === "done") {
    return { mode: "confirmation", text: stripForClient(input.reply || "") };
  }
  if (input.status === "running" && input.phase === "building") {
    return { mode: "building", ...buildProgress(input) };
  }
  return { mode: "idle" };
}
