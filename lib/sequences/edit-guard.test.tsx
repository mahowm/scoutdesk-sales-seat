import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { RemovalTicks, SequenceDiffList } from "@/components/admin/sequence-diff";
import { adminApproveSequence } from "@/lib/admin/sequence-staff";
import { sequenceErrorText, type SequenceStep } from "@/lib/sequences/model";
import {
  clientDefinition,
  parseSeqDiff,
  removalReasonIssue,
  removalWords,
  removalsAcknowledged,
} from "@/lib/sequences/edit-guard";

const step = (key: string, label: string): SequenceStep => ({
  key,
  lane: "buying_moments",
  type: "qualify",
  client_label: label,
  client_settings: {},
});

test("the approval diff colours each step and counts them", () => {
  const view = parseSeqDiff({
    steps: [
      { key: "s_new", action: "add", label: "New check" },
      { key: "s_area", action: "change", label: "Area", changed_fields: ["client_label", "internal"] },
      { key: "s_move", action: "move", label: "Intro" },
      { key: "s_keep", action: "keep", label: "Qualify" },
      { key: "s_old", action: "remove", label: "Wait", reason: "No pause between emails" },
    ],
    summary: { added: 1, changed: 1, moved: 1, removed: 1, unexplained_removals: 2 },
    unexplained_removals: [
      { id: "step:s_old", kind: "step", key: "s_old", label: "Wait" },
      { id: "source:s_email:companies_house", kind: "source", key: "s_email", label: "Intro email", source: "companies_house" },
      "setting:settings.tone",
    ],
    added: [{ client_label: "Ignored by the new list" }],
  });
  assert.equal(view.summary, "Added 1. Changed 1. Moved 1. Kept 1. Removed 1. 2 with no reason.");
  assert.deepEqual(view.steps.map((item) => item.action), ["add", "change", "move", "keep", "remove"]);
  assert.deepEqual(view.steps[1].changedFields, ["client_label"]);
  assert.equal(view.removals[0].text, "Step Wait");
  assert.equal(view.removals[1].text, "Source companies house on “Intro email”");
  assert.equal(removalWords("setting:settings.tone")?.text, "Setting tone");
  const html = renderToStaticMarkup(<SequenceDiffList summary={view.summary} steps={view.steps} />);
  assert.match(html, /Added 1/);
  assert.match(html, /bg-moss text-pine/);
  assert.match(html, /bg-warn-bg text-warn/);
  assert.match(html, /client_label/);
  assert.match(html, /text-muted/);
  assert.match(html, /bg-danger-bg text-danger/);
  assert.match(html, /No pause between emails/);
  assert.equal(html.includes("internal"), false);
  assert.equal(removalsAcknowledged(view.removals, []), false);
  assert.equal(removalsAcknowledged(view.removals, view.removals.map((item) => item.id)), true);
  const ticks = renderToStaticMarkup(
    <RemovalTicks items={view.removals} ticked={["step:s_old"]} onToggle={() => undefined} />,
  );
  assert.match(ticks, /Tick each removal/);
  assert.match(ticks, /type="checkbox"/);
  assert.match(ticks, /Step Wait/);
});

test("approve sends the ticked removals, and a save with none stays on the old arguments", async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const supabase = {
    schema() {
      return {
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push({ name, args });
          if (args.p_note === "missing") return { data: null, error: { code: "22023", message: "This would silently remove 2 item(s) from the live lead pipeline: step:s_old" } };
          return { data: { ok: true }, error: null };
        },
      };
    },
  } as unknown as SupabaseClient;
  await adminApproveSequence(supabase, { versionId: "ver-1", note: "Fine" });
  await adminApproveSequence(supabase, { versionId: "ver-1", note: "Fine", acknowledgeRemovals: ["step:s_old", "setting:settings.tone"] });
  assert.equal("p_acknowledge_removals" in calls[0].args, false);
  assert.deepEqual(calls[1].args.p_acknowledge_removals, ["step:s_old", "setting:settings.tone"]);
  await assert.rejects(
    () => adminApproveSequence(supabase, { versionId: "ver-1", note: "missing" }),
    (err: unknown) => err instanceof Error && /silently remove 2 item\(s\) from the live lead pipeline/.test(err.message),
  );
  assert.match(sequenceErrorText("22023", "This would silently remove 1 item(s) from the live lead pipeline: step:s_old"), /lead pipeline/);
  assert.equal(sequenceErrorText("22023", "type must be one of signal, qualify"), "type must be one of signal, qualify");
});

test("a client removal needs a reason, and a step that was never saved does not", () => {
  assert.equal(removalReasonIssue("no"), "Give a reason of 5 to 500 characters.");
  assert.equal(removalReasonIssue("Client asked to drop the wait"), null);
  const saved = [step("s_wait", "Wait"), step("s_keep", "Qualify")];
  const kept = [step("s_keep", "Qualify")];
  const blocked = clientDefinition({
    steps: kept,
    settings: { tone: "" },
    savedSteps: saved,
    savedSettings: { tone: "Warm" },
    stepReasons: {},
    settingReasons: {},
  });
  assert.equal("error" in blocked, true);
  const savedDefinition = clientDefinition({
    steps: kept,
    settings: { tone: "" },
    savedSteps: saved,
    savedSettings: { tone: "Warm" },
    stepReasons: { s_wait: "Client wants no wait" },
    settingReasons: { tone: "Client asked to drop tone" },
  });
  assert.equal("definition" in savedDefinition, true);
  if (!("definition" in savedDefinition)) return;
  assert.deepEqual(savedDefinition.definition.removals, [
    { key: "s_wait", reason: "Client wants no wait" },
    { path: ["settings", "tone"], reason: "Client asked to drop tone" },
  ]);
  const fresh = clientDefinition({
    steps: [step("s_new", "New")],
    settings: {},
    savedSteps: [],
    savedSettings: {},
    stepReasons: {},
    settingReasons: {},
  });
  assert.equal("definition" in fresh && "removals" in fresh.definition, false);
});
