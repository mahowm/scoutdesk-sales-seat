import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { MatchStrictnessControl } from "@/components/admin/match-strictness";
import { ClientChatSurface } from "@/components/sequences/scout-chat";
import {
  adjustmentNote,
  liveMatchReasonIssue,
  matchStrictnessArgs,
  matchStrictnessCanSave,
  draftMatchSaveError,
  draftStrictnessError,
  draftVersionSettings,
  matchStrictnessDefinition,
  matchStrictnessEditorMode,
  matchStrictnessError,
  matchStrictnessIsLiveLocked,
  matchStrictnessReasonIssue,
  matchStrictnessView,
  parseDraftMatchWrite,
  parseStaffMatchStrictness,
  showLiveDraftLine,
  staffMatchFromSetter,
  withMatchStrictness,
  type StaffMatchStatus,
} from "@/lib/admin/match-strictness";
import { setDraftMatchStrictness, setMatchStrictness } from "@/lib/admin/sequence-staff";
import { visibleDraft } from "@/lib/scout/v2/draft";
import { parseCard, type SequenceStep } from "@/lib/sequences/model";
import type { SupabaseClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const step: SequenceStep = {
  key: "s1",
  lane: "buying_moments",
  type: "signal",
  client_label: "New contract won",
  client_settings: { region: "Yorkshire" },
};

const stored = {
  region: "Yorkshire",
  pipeline_settings: {
    refuse_insolvent: true,
    daily_intake_limit: 50,
    match_strictness: "open",
    staff_note: "keep me",
  },
  qualification_rules: { list_spec: { sic_prefixes: ["41"] } },
};

test("a draft save writes only match_strictness and leaves every other key", () => {
  const next = withMatchStrictness(stored, "strict");
  assert.equal(stored.pipeline_settings.match_strictness, "open");
  const pipeline = next.pipeline_settings as Record<string, unknown>;
  assert.equal(pipeline.match_strictness, "strict");
  assert.equal(pipeline.refuse_insolvent, true);
  assert.equal(pipeline.daily_intake_limit, 50);
  assert.equal(pipeline.staff_note, "keep me");
  assert.equal(next.region, "Yorkshire");
  assert.deepEqual(next.qualification_rules, stored.qualification_rules);

  const definition = matchStrictnessDefinition({
    versionStatus: "draft",
    canEdit: true,
    steps: [step],
    settings: stored,
    value: "strict",
  });
  assert.ok(definition);
  const saved = (definition.settings as { pipeline_settings: Record<string, unknown>; qualification_rules: unknown }).pipeline_settings;
  assert.equal(saved.match_strictness, "strict");
  assert.equal(saved.refuse_insolvent, true);
  assert.equal(saved.daily_intake_limit, 50);
  assert.equal(saved.staff_note, "keep me");
  assert.deepEqual((definition.settings as { qualification_rules: unknown }).qualification_rules, stored.qualification_rules);
  assert.equal((definition.steps as Array<{ key: string }>)[0].key, "s1");

  const returned = matchStrictnessDefinition({
    versionStatus: "changes_requested",
    canEdit: true,
    steps: [step],
    settings: stored,
    value: "events_only",
  });
  assert.equal((returned?.settings as { pipeline_settings: { match_strictness: string } }).pipeline_settings.match_strictness, "events_only");
  assert.equal(matchStrictnessReasonIssue(""), "A reason is required.");
  assert.equal(matchStrictnessReasonIssue("  "), "A reason is required.");
  assert.equal(matchStrictnessReasonIssue("Client asked"), null);
});

test("a draft strictness save shows the step-order sentence and does not call the live setter", () => {
  const sentence = "step g_contacts looks up paid contact details before the qualify step. Move find_contacts after qualify.";
  assert.equal(draftMatchSaveError({ code: "22023", message: sentence }), sentence);
  assert.equal(draftMatchSaveError({ code: "22023", message: "", details: sentence }), sentence);
  assert.match(draftMatchSaveError({ code: "P0002", message: "not found" }), /could not be found/);
  assert.equal(matchStrictnessDefinition({
    versionStatus: "live",
    canEdit: true,
    steps: [step],
    settings: stored,
    value: "strict",
  }), null);
});

test("a live or approved version produces no definition to write", () => {
  for (const versionStatus of ["live", "approved", "awaiting_approval"]) {
    assert.equal(matchStrictnessDefinition({
      versionStatus,
      canEdit: true,
      steps: [step],
      settings: stored,
      value: "strict",
    }), null, versionStatus);
  }
  assert.equal(matchStrictnessDefinition({
    versionStatus: "draft",
    canEdit: false,
    steps: [step],
    settings: stored,
    value: "strict",
  }), null);
  assert.equal(matchStrictnessDefinition({
    versionStatus: "draft",
    canEdit: true,
    steps: [step],
    settings: stored,
    value: "loose",
  }), null);
  assert.equal(matchStrictnessCanSave("draft", true), true);
  assert.equal(matchStrictnessCanSave("changes_requested", true), true);
  assert.equal(matchStrictnessCanSave("live", true), false);
  assert.equal(matchStrictnessCanSave("approved", true), false);
  assert.equal(matchStrictnessIsLiveLocked("live"), true);
  assert.equal(matchStrictnessIsLiveLocked("approved"), true);
  assert.equal(matchStrictnessIsLiveLocked("draft"), false);
});

test("the effective value and its source come from the version, or the global default", () => {
  const missing = matchStrictnessView({ settings: { pipeline_settings: { refuse_insolvent: true } } });
  assert.equal(missing.value, "signals_only");
  assert.equal(missing.sourceLabel, "global default");
  assert.equal(missing.explicit, false);
  assert.equal(missing.staffKept, false);

  const strict = matchStrictnessView({
    settings: { pipeline_settings: { match_strictness: "strict", refuse_insolvent: true } },
    internal: { staff_strict_preserved: true },
  });
  assert.equal(strict.value, "strict");
  assert.equal(strict.sourceLabel, "set on this version");
  assert.equal(strict.explicit, true);
  assert.equal(strict.staffKept, true);

  const filledDefault = matchStrictnessView({
    settings: { pipeline_settings: { match_strictness: "signals_only" } },
    internal: { defaults_applied: ["match_strictness"] },
  });
  assert.equal(filledDefault.value, "signals_only");
  assert.equal(filledDefault.sourceLabel, "global default");
  assert.equal(filledDefault.explicit, false);

  const reported = matchStrictnessView({
    settings: {
      pipeline_settings: {
        match_strictness: "open",
        effective: { match_strictness: "events_only", match_strictness_source: "explicit" },
      },
    },
  });
  assert.equal(reported.value, "events_only");
  assert.equal(reported.sourceLabel, "set on this version");
  assert.equal(reported.explicit, true);
});

test("staff see the choice, and a client render never shows the control or the word strict", () => {
  const staff = renderToStaticMarkup(
    <MatchStrictnessControl
      settings={{ pipeline_settings: { refuse_insolvent: true, match_strictness: "strict", daily_intake_limit: 40 } }}
      internal={{ staff_strict_preserved: true }}
      versionStatus="draft"
      canEdit
      onSaveDraft={async () => undefined}
    />,
  );
  assert.match(staff, /Events only/);
  assert.match(staff, /Strict \(all required steps connected\)/);
  assert.match(staff, /Signals only \(default\)/);
  assert.match(staff, />Open</);
  assert.match(staff, /Effective: Strict \(all required steps connected\)\. Source: From this draft\./);
  assert.match(staff, /every required step is connected/);
  assert.match(staff, /Staff set this\. A Scout draft cannot replace it\./);
  assert.match(staff, /Reason for This draft/);
  assert.match(staff, /Save on this draft/);
  assert.match(staff, /Clear draft choice/);
  assert.equal(staff.includes("Save on the live lead pipeline"), false);
  assert.equal(/<select[^>]*disabled/.test(staff), false);

  let wrote = false;
  const live = renderToStaticMarkup(
    <MatchStrictnessControl
      settings={{ pipeline_settings: { match_strictness: "open", refuse_insolvent: false } }}
      internal={{}}
      versionStatus="live"
      canEdit
      onSaveDraft={async () => {
        wrote = true;
      }}
    />,
  );
  assert.match(live, /<select[^>]*disabled/);
  assert.match(live, /Changes to a live lead pipeline go into a new draft for approval\./);
  assert.equal(live.includes("Save on this draft"), false);
  assert.equal(live.includes("Save on the live lead pipeline"), false);
  assert.equal(live.includes("Reason for how closely"), false);
  assert.equal(/start new draft/i.test(live), false);
  assert.equal(wrote, false);

  const approved = renderToStaticMarkup(
    <MatchStrictnessControl
      settings={{ pipeline_settings: { match_strictness: "signals_only" } }}
      internal={{}}
      versionStatus="approved"
      canEdit
      onSaveDraft={async () => undefined}
    />,
  );
  assert.match(approved, /<select[^>]*disabled/);
  assert.match(approved, /Changes to a live lead pipeline go into a new draft for approval\./);
  assert.equal(approved.includes("Save on this draft"), false);

  const shown = visibleDraft({
    client_label: "Roofing leads",
    audience_summary: "Roofing contractors in Yorkshire",
    settings: { pipeline_settings: { refuse_insolvent: true, match_strictness: "strict", daily_intake_limit: 50 } },
    steps: [{ key: "s1", type: "signal", lane: "buying_moments", client_label: "New contract won" }],
  });
  assert.ok(shown.draft);
  const client = renderToStaticMarkup(
    <ClientChatSurface reply="Here is the lead pipeline for roofing contractors." draft={shown.draft} />,
  );
  assert.equal(/\bstrict\b/i.test(client), false);
  assert.equal(client.includes("Strict (all required steps connected)"), false);
  assert.equal(client.includes("How closely a lead must match"), false);
  assert.equal(client.includes("<select"), false);
  assert.match(client, /every part of this lead pipeline is ready/);
});

const LIVE_CARD = {
  match_strictness: {
    value: "strict",
    source: "adjusted",
    pipeline_value: "signals_only",
    global_default: "signals_only",
    applies_to: "live_version",
    version_id: "ver-1",
    version: 3,
    can_adjust_live: true,
    adjustment: {
      value: "strict",
      set_at: "2026-12-06T10:14:00.000Z",
      set_by_kind: "staff",
      set_by: "Ada",
      reason: "Every step is connected",
      in_force: true,
      superseded_by_version: null,
    },
  },
};

test("a live pipeline uses the setter, and a draft still keeps its own value", () => {
  const status = parseStaffMatchStrictness(LIVE_CARD);
  assert.ok(status);
  assert.equal(status.value, "strict");
  assert.equal(status.sourceLabel, "Set by staff");
  assert.equal(status.canAdjustLive, true);
  assert.equal(status.pipelineValue, "signals_only");
  assert.match(adjustmentNote(status.adjustment) || "", /Set by Ada on 6 Dec 2026/);
  assert.match(adjustmentNote(status.adjustment) || "", /Every step is connected/);
  assert.equal(liveMatchReasonIssue("No"), "A reason needs at least 5 characters.");
  assert.equal(liveMatchReasonIssue("Client asked"), null);
  assert.deepEqual(matchStrictnessArgs({ sequenceId: "s1", value: "strict", reason: "  Every step is ready  " }), {
    p_sequence_id: "s1",
    p_value: "strict",
    p_reason: "Every step is ready",
  });
  assert.equal(matchStrictnessArgs({ sequenceId: "s1", value: null, reason: "Clear this adjustment" }).p_value, null);
  assert.equal(matchStrictnessEditorMode({ versionStatus: "draft", canEdit: true, canAdjustLive: true }), "draft");
  assert.equal(matchStrictnessEditorMode({ versionStatus: "changes_requested", canEdit: true, canAdjustLive: true }), "draft");
  assert.equal(matchStrictnessEditorMode({ versionStatus: "live", canEdit: false, canAdjustLive: true }), "live");
  assert.equal(matchStrictnessEditorMode({ versionStatus: "live", canEdit: true, canAdjustLive: false }), "locked");
  assert.equal(matchStrictnessEditorMode({ versionStatus: "awaiting_approval", canEdit: true, canAdjustLive: true }), "locked");
  assert.equal(showLiveDraftLine("live", false), true);
  assert.equal(showLiveDraftLine("live", true), false);
  assert.equal(showLiveDraftLine("draft", false), false);
  assert.equal(matchStrictnessError("42501", "sign-in required"), "Sign in to continue.");
  assert.equal(matchStrictnessError("42501", "MFA (aal2) required"), "Confirm your authenticator, then try again.");
  assert.equal(matchStrictnessError("42501", "needs staff role operator"), "Your role cannot change how closely a lead must match.");
  assert.equal(matchStrictnessError("42501", ""), "You cannot change how closely a lead must match.");
  assert.equal(matchStrictnessError("22023", "p_reason needs at least 5 characters"), "A reason needs at least 5 characters.");
  assert.equal(matchStrictnessError("22023", "p_value is not allowed"), "That choice was not accepted.");
  assert.equal(matchStrictnessError("P0002", "sequence not found"), "That lead pipeline could not be found.");
  assert.equal(matchStrictnessError("55000", "sequence is archived"), "This lead pipeline is archived.");
  assert.equal(matchStrictnessError("55000", "no live version"), "This lead pipeline has no live version. Save the choice on its draft.");

  const saved = staffMatchFromSetter({
    sequence_id: "s1",
    ref: "SEQ-1",
    before: { value: "signals_only", source: "global", can_adjust_live: true },
    after: LIVE_CARD.match_strictness,
  });
  assert.equal(saved?.source, "adjusted");
  assert.equal(saved?.adjustment?.inForce, true);

  const superseded = adjustmentNote({
    value: "strict",
    setAt: "2026-12-06T10:14:00.000Z",
    setByKind: "staff",
    setBy: "Ada",
    reason: "Earlier choice",
    inForce: false,
    supersededByVersion: 4,
  });
  assert.match(superseded || "", /Superseded by version 4/);
  const hidden = parseStaffMatchStrictness({
    value: "open",
    source: "pipeline",
    can_adjust_live: true,
    adjustment: { value: "open", set_by: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", in_force: true, reason: "Kept firms flowing" },
  });
  assert.equal(hidden?.adjustment?.setBy, null);
  assert.equal(hidden?.sourceLabel, "From the lead pipeline");
  const fallback = parseStaffMatchStrictness({
    value: "signals_only",
    source: "global",
    global_default: "signals_only",
    applies_to: "live_version",
    can_adjust_live: false,
    adjustment: null,
  });
  assert.equal(fallback?.sourceLabel, "Default");
  assert.equal(fallback?.canAdjustLive, false);

  const card = parseCard({
    sequence_id: "s1",
    ref: "SEQ-1",
    status: "live",
    client_label: "Roofing leads",
    match_strictness: LIVE_CARD.match_strictness,
  });
  assert.equal(JSON.stringify(card).toLowerCase().includes("strict"), false);
  assert.equal(JSON.stringify(card).includes("match_strictness"), false);
  const cardHtml = renderToStaticMarkup(<p>{card?.client_label}</p>);
  assert.equal(/\bstrict\b/i.test(cardHtml), false);
});

test("staff can adjust a live lead pipeline, and the locked line stays only when they cannot", () => {
  const status = parseStaffMatchStrictness(LIVE_CARD) as StaffMatchStatus;
  const live = renderToStaticMarkup(
    <MatchStrictnessControl
      settings={{ pipeline_settings: { match_strictness: "signals_only", refuse_insolvent: true } }}
      internal={{}}
      versionStatus="live"
      canEdit={false}
      live={status}
      onSaveDraft={async () => {
        throw new Error("draft save");
      }}
      onAdjust={async () => undefined}
    />,
  );
  assert.match(live, /Effective: Strict \(all required steps connected\)\. Source: Set by staff\./);
  assert.match(live, /Set by Ada on 6 Dec 2026/);
  assert.match(live, /Every step is connected/);
  assert.match(live, /At least 5 characters/);
  assert.match(live, /Clear adjustment/);
  assert.match(live, /Save on the live lead pipeline/);
  assert.equal(live.includes("Save on this draft"), false);
  assert.equal(/<select[^>]*disabled/.test(live), false);
  assert.equal(live.includes(LIVE_LINE), false);

  const blocked = renderToStaticMarkup(
    <MatchStrictnessControl
      settings={{ pipeline_settings: { match_strictness: "open" } }}
      internal={{}}
      versionStatus="live"
      canEdit
      live={{ ...status, canAdjustLive: false, source: "pipeline", sourceLabel: "From the lead pipeline", value: "open", adjustment: null }}
      onSaveDraft={async () => undefined}
    />,
  );
  assert.match(blocked, /<select[^>]*disabled/);
  assert.match(blocked, /Source: From the lead pipeline/);
  assert.match(blocked, new RegExp(LIVE_LINE.replace(/[.]/g, "\\.")));
  assert.equal(blocked.includes("Clear adjustment"), false);
  assert.equal(blocked.includes("Save on the live lead pipeline"), false);

  const draft = renderToStaticMarkup(
    <MatchStrictnessControl
      settings={{ pipeline_settings: { match_strictness: "open", refuse_insolvent: true } }}
      internal={{}}
      versionStatus="draft"
      canEdit
      live={status}
      onSaveDraft={async () => undefined}
      onAdjust={async () => {
        throw new Error("setter");
      }}
    />,
  );
  assert.match(draft, /This draft/);
  assert.match(draft, /Effective: Open\. Source: From this draft\./);
  assert.match(draft, /Live lead pipeline/);
  assert.match(draft, /Source: Set by staff/);
  assert.match(draft, /Clear adjustment/);
  assert.match(draft, /Clear draft choice/);
  assert.match(draft, /Save on this draft/);
  assert.match(draft, /Save on the live lead pipeline/);
  assert.equal(/<select[^>]*disabled/.test(draft), false);

  const fromDraft = renderToStaticMarkup(
    <MatchStrictnessControl
      settings={{ pipeline_settings: { match_strictness: "strict" } }}
      internal={{}}
      versionStatus="live"
      canEdit
      live={status}
      draftSettings={{ pipeline_settings: { match_strictness: "open" } }}
      onSaveDraft={async () => undefined}
      onAdjust={async () => undefined}
    />,
  );
  assert.match(fromDraft, /Effective: Open\. Source: From this draft\./);
  assert.match(fromDraft, /Effective: Strict \(all required steps connected\)\. Source: Set by staff\./);
  assert.equal(fromDraft.includes("Source: set on this version"), false);

  const requested = renderToStaticMarkup(
    <MatchStrictnessControl
      settings={{ pipeline_settings: { match_strictness: "strict" } }}
      internal={{}}
      versionStatus="changes_requested"
      canEdit
      onSaveDraft={async () => {
        throw new Error("no save");
      }}
    />,
  );
  assert.match(requested, /Strictness can be changed once there(?:'|&#x27;)s a draft or a live version\./);
  assert.equal(requested.includes("Save on this draft"), false);
  assert.equal(requested.includes("<select"), false);
});

test("the live setter sends the reason and null to clear", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const supabase = {
    schema(name: string) {
      assert.equal(name, "sales");
      return {
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push({ name, args });
          return { data: { sequence_id: "s1", ref: "SEQ-1", before: null, after: LIVE_CARD.match_strictness }, error: null };
        },
      };
    },
  } as unknown as SupabaseClient;
  const saved = await setMatchStrictness(supabase, { sequenceId: "s1", value: "strict", reason: "  Every step is ready " });
  assert.equal(calls[0].name, "admin_set_match_strictness");
  assert.deepEqual(calls[0].args, { p_sequence_id: "s1", p_value: "strict", p_reason: "Every step is ready" });
  assert.equal(staffMatchFromSetter(saved)?.value, "strict");
  await setMatchStrictness(supabase, { sequenceId: "s1", value: null, reason: "Clear this adjustment" });
  assert.equal(calls[1].args.p_value, null);
  const archived = {
    schema() {
      return { rpc: async () => ({ data: null, error: { code: "55000", message: "sequence is archived" } }) };
    },
  } as unknown as SupabaseClient;
  await assert.rejects(
    () => setMatchStrictness(archived, { sequenceId: "s1", value: "open", reason: "Try anyway please" }),
    /This lead pipeline is archived/,
  );
});

test("a draft strictness change uses the draft setter and then the returned version", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const supabase = {
    schema(name: string) {
      assert.equal(name, "sales");
      return {
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push({ name, args });
          return {
            data: {
              sequence_id: "s1",
              ref: "SEQ-1",
              before: null,
              after: null,
              draft: {
                version_id: "ver-2",
                version: 2,
                status: "draft",
                before: "signals_only",
                after: null,
                effective: "open",
              },
            },
            error: null,
          };
        },
      };
    },
  } as unknown as SupabaseClient;
  const saved = await setDraftMatchStrictness(supabase, { sequenceId: "s1", value: "open", reason: "  Open this draft " });
  assert.equal(calls[0].name, "admin_set_draft_match_strictness");
  assert.equal(calls.some((call) => call.name === "save_sequence_draft"), false);
  assert.deepEqual(calls[0].args, { p_sequence_id: "s1", p_value: "open", p_reason: "Open this draft" });
  const written = parseDraftMatchWrite(saved);
  assert.equal(written?.version, 2);
  assert.equal(written?.versionId, "ver-2");
  assert.equal(written?.status, "draft");
  assert.equal(written?.before, "signals_only");
  assert.equal(written?.after, null);
  assert.equal(written?.effective, "open");
  await setDraftMatchStrictness(supabase, { sequenceId: "s1", value: null, reason: "Clear the draft choice" });
  assert.equal(calls[1].args.p_value, null);

  assert.equal(draftStrictnessError({ code: "42501", message: "no staff session" }), "Sign in to continue.");
  assert.equal(draftStrictnessError({ code: "42501", message: "aal2 required" }), "Confirm your authenticator, then try again.");
  assert.equal(draftStrictnessError({ code: "22023", message: "reason too short" }), "A reason needs at least 5 characters.");
  assert.equal(draftStrictnessError({ code: "22023", message: "bad value" }), "That choice was not accepted.");
  assert.equal(draftStrictnessError({ code: "P0002", message: "missing" }), "That lead pipeline could not be found.");
  assert.equal(draftStrictnessError({ code: "55000", message: "no", hint: "no_draft_version" }), "Strictness can be changed once there's a draft or a live version.");
  assert.equal(draftStrictnessError({ code: "55000", message: "archived in the message", hint: "no_draft_version" }), "Strictness can be changed once there's a draft or a live version.");
  assert.equal(draftStrictnessError({ code: "55000", message: "no", hint: "pipeline_archived" }), "This lead pipeline is archived.");
  const pending = draftVersionSettings({
    draft_version: {
      status: "draft",
      settings: { pipeline_settings: { match_strictness: "open" } },
      internal_settings: { staff_strict_preserved: true },
    },
  }, "live");
  assert.equal((pending?.settings.pipeline_settings as { match_strictness: string }).match_strictness, "open");
  assert.equal(pending?.internal.staff_strict_preserved, true);
  assert.equal(draftVersionSettings({
    review_version: { status: "draft", settings: { pipeline_settings: { match_strictness: "open" } } },
  }, "draft"), null);
  assert.equal(draftVersionSettings({ sequence: { latest_version: { status: "draft" } } }, "live"), null);
});

const LIVE_LINE = "Changes to a live lead pipeline go into a new draft for approval.";

test("desk screens do not import the staff match control", () => {
  const seeds = [
    ...walk(path.join(root, "app/(desk)")),
    ...walk(path.join(root, "app/signup")),
    path.join(root, "app/ready/page.tsx"),
    path.join(root, "components/sequences/sequence-detail.tsx"),
    path.join(root, "components/sequences/scout-chat.tsx"),
  ];
  const seen = new Set<string>();
  const hits: string[] = [];
  const queue = [...seeds];
  while (queue.length) {
    const file = queue.pop();
    if (!file) continue;
    const resolved = existing(file);
    if (!resolved || seen.has(resolved)) continue;
    if (resolved.includes(`${path.sep}app${path.sep}admin${path.sep}`)) continue;
    if (resolved.includes(`${path.sep}components${path.sep}admin${path.sep}`)) continue;
    seen.add(resolved);
    let source = "";
    try {
      source = readFileSync(resolved, "utf8");
    } catch {
      continue;
    }
    if (source.includes("match-strictness") || source.includes("MatchStrictnessControl")) {
      hits.push(path.relative(root, resolved));
    }
    const pattern = /(?:from\s+|import\()\s*["']([^"']+)["']/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source))) {
      const spec = match[1];
      const next = spec.startsWith("@/")
        ? path.join(root, spec.slice(2))
        : spec.startsWith(".")
          ? path.resolve(path.dirname(resolved), spec)
          : null;
      if (next) queue.push(next);
    }
  }
  assert.deepEqual(hits, []);
});

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

function existing(file: string): string | null {
  const candidates = [file, `${file}.ts`, `${file}.tsx`, path.join(file, "index.ts"), path.join(file, "index.tsx")];
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // try the next suffix
    }
  }
  return null;
}
