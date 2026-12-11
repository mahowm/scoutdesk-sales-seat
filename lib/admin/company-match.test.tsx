import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CompanyCheckCard, CompanyMatchHeader, CompanyMatchSettings } from "@/components/admin/company-checks";
import {
  adminCompanyMatchScores,
  adminCompanyMatchSummary,
  adminSetCompanyMatchConfig,
} from "@/lib/admin/company-match-api";
import {
  COMPANY_MATCH_SCORE_LIMIT,
  agreementLine,
  companyCheckDomId,
  companyMatchErrorMessage,
  configSaveAllowed,
  draftFromConfig,
  draftPayload,
  initialResolution,
  matchConfigSaveArgs,
  matchScoresArgs,
  nextStatusForFocus,
  outcomeChip,
  parseCompanyMatchConfig,
  parseCompanyMatchScore,
  parseCompanyMatchScores,
  parseCompanyMatchSummary,
  reviewFocusId,
  scoreForReview,
  showMatchSettings,
  splitLine,
  type CompanyMatchConfig,
  type CompanyMatchScore,
  type CompanyMatchSummary,
} from "@/lib/admin/company-match";
import { safeAppPath } from "@/lib/admin/staff-actions";

const root = fileURLToPath(new URL("../..", import.meta.url));
const REVIEW = "00ee6d21-09eb-4c18-8e63-1ec64a24c24f";

function summary(partial: Partial<CompanyMatchSummary> = {}): CompanyMatchSummary {
  return {
    preview: false,
    mode: "live",
    rule_version: "cm-1.0",
    open: 156,
    split: { accept: 0, reject: 0, grey: 156, unscored: 0 },
    feedback: { closed: 46, human: 0, auto: 46, agreed: 46, disagreed: 0, no_prediction: 0 },
    checked_at: "2026-12-06T21:13:00.000Z",
    ...partial,
  };
}

function score(partial: Record<string, unknown> = {}): CompanyMatchScore {
  const parsed = parseCompanyMatchScore({
    review_id: REVIEW,
    mode: "watch",
    outcome: "accept",
    proposed_decision: "match",
    proposed_ch_number: "12345678",
    proposed_title: "Acme Ltd",
    reason: "The name and postcode point to this company.",
    applied: false,
    candidates: [
      {
        ch_number: "12345678",
        title: "Acme Ltd",
        postcode: "SW1A 1AA",
        score: 90,
        rank: 1,
        signals: [
          { signal: "name", points: 40, label: "name matches exactly", detail: { secret: "do-not-show" } },
          { signal: "status", points: -20, label: "company is dissolved" },
          { signal: "neutral", points: 0, label: "no website to compare" },
        ],
        leaked: "drop-me",
      },
    ],
    leaked: "<script>alert(1)</script>",
    ...partial,
  });
  assert.ok(parsed);
  return parsed;
}

function config(canConfigure = true): CompanyMatchConfig {
  return parseCompanyMatchConfig({
    can_configure: canConfigure,
    platform: {
      config: {
        mode: "watch",
        accept_score: 75,
        reject_score: 10,
        min_margin: 20,
        accept_min_name_points: 20,
        accept_inactive: false,
        weights: { name_exact: 40 },
        rule_version: "cm-1.0",
      },
      note: "seed",
    },
    clients: [{ client_id: "c1", client: "Acme <b>Ltd</b>", effective_mode: "live", note: "hidden" }],
    effective: { mode: "watch" },
  });
}

test("chips follow the outcome, and a live match says it was applied", () => {
  assert.equal(outcomeChip({ outcome: "accept", mode: "watch", applied: false }), "Would match");
  assert.equal(outcomeChip({ outcome: "accept", mode: "live", applied: true }), "Matched automatically");
  assert.equal(outcomeChip({ outcome: "accept", mode: "live", applied: false }), "Would match");
  assert.equal(outcomeChip({ outcome: "accept", mode: "live", applied: null }), "Matched automatically");
  assert.equal(outcomeChip({ outcome: "reject", mode: "watch", applied: false }), "Would mark not found");
  assert.equal(outcomeChip({ outcome: "grey", mode: "live", applied: false }), "Needs a person");
  assert.equal(outcomeChip({ outcome: "later", mode: "live", applied: true }), null);
});

test("an accept pre-selects the proposed Companies House number", () => {
  assert.deepEqual(initialResolution(score()), { decision: "match", chNumber: "12345678" });
  assert.deepEqual(initialResolution(score({ outcome: "grey", proposed_ch_number: "12345678", proposed_decision: null })), {
    decision: "not_found",
    chNumber: "",
  });
  assert.deepEqual(initialResolution(null), { decision: "not_found", chNumber: "" });
});

test("scores join on review id and unknown keys stay off the model", () => {
  const parsed = score();
  assert.equal(JSON.stringify(parsed).includes("drop-me"), false);
  assert.equal(JSON.stringify(parsed).includes("do-not-show"), false);
  assert.equal(JSON.stringify(parsed).includes("leaked"), false);
  assert.equal(parsed.candidates[0].signals[0].label, "name matches exactly");
  assert.equal(parsed.candidates[0].signals[1].points, -20);
  const scores = parseCompanyMatchScores({
    items: [parsed, { review_id: "", company_name: "Skip" }, { review_id: "other", outcome: "grey", mode: "watch" }],
    config: { weights: { name_exact: 40 } },
    future_key: true,
  });
  assert.equal(scores.length, 2);
  assert.equal(scoreForReview(scores, REVIEW.toUpperCase())?.outcome, "accept");
  assert.equal(scoreForReview(scores, "missing"), null);
});

test("the header shows the mode, the split and agreement with people", () => {
  const lines = summary();
  assert.match(modeText(lines), /lead pipeline/);
  assert.equal(splitLine(lines.split), "Would match 0. Would mark not found 0. Needs a person 156. Not scored 0.");
  assert.equal(agreementLine(lines.feedback), "The scorer has not been compared with a person's decision yet.");
  assert.equal(
    agreementLine({ closed: 10, human: 10, auto: 0, agreed: 8, disagreed: 2, no_prediction: 0 }),
    "The scorer agrees with people on 8 of 10 checks.",
  );
  assert.match(
    agreementLine({ closed: 12, human: 10, auto: 2, agreed: 9, disagreed: 1, no_prediction: 2 }),
    /People decided 10 closed checks and the scorer decided 2/,
  );
  const html = renderToStaticMarkup(<CompanyMatchHeader summary={lines} />);
  assert.match(html, /Mode: Live/);
  assert.match(html, /Needs a person 156/);
  assert.match(html, /not been compared with a person/);
  assert.match(html, /Checked /);
  assert.equal(html.includes("by_reason"), false);
});

function modeText(value: CompanyMatchSummary): string {
  return renderToStaticMarkup(<CompanyMatchHeader summary={value} />);
}

test("a check renders the reason and signal labels as text, with the proposed number selected", () => {
  const html = renderToStaticMarkup(
    <CompanyCheckCard
      row={{
        review_id: REVIEW,
        company_name: "Acme <script>alert(1)</script>",
        postcode: "SW1A 1AA",
        reason: "only_dissolved_same_name",
        status: "open",
        created_at: "2026-12-01T12:00:00.000Z",
        candidate_count: 4,
      }}
      score={score({ reason: "Do <b>not</b> render this" })}
      canResolve
      focused
      onResolve={async () => undefined}
    />,
  );
  assert.match(html, new RegExp(`id="${companyCheckDomId(REVIEW)}"`));
  assert.match(html, /ring-2 ring-copper/);
  assert.match(html, /Would match/);
  assert.match(html, /bg-moss text-pine/);
  assert.match(html, /bg-danger-bg text-danger/);
  assert.match(html, /name matches exactly/);
  assert.match(html, /company is dissolved/);
  assert.match(html, /no website to compare/);
  assert.match(html, /Score 90/);
  assert.match(html, /Proposed/);
  assert.match(html, /value="12345678"/);
  assert.match(html, /Do &lt;b&gt;not&lt;\/b&gt; render this/);
  assert.match(html, /Acme &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.equal(html.includes("<script>"), false);
  assert.equal(html.includes("<b>"), false);
  assert.equal(html.includes("do-not-show"), false);
  assert.match(html, /bg-line text-muted/);
});

test("a check with no score keeps the candidate count", () => {
  const html = renderToStaticMarkup(
    <CompanyCheckCard
      row={{ review_id: REVIEW, company_name: "Plain Co", status: "open", candidate_count: 3 }}
      score={null}
      canResolve={false}
      focused={false}
      onResolve={async () => undefined}
    />,
  );
  assert.match(html, /3 candidates/);
  assert.equal(html.includes("Would match"), false);
  assert.equal(html.includes("Resolve"), false);
});

test("a staff action review link opens that company check", () => {
  const path = `/admin/company-checks?review=${REVIEW}`;
  assert.equal(safeAppPath(path), path);
  assert.equal(reviewFocusId(REVIEW), REVIEW);
  assert.equal(reviewFocusId("not-an-id"), null);
  assert.equal(reviewFocusId(`${REVIEW}&next=/admin`), null);
  assert.equal(nextStatusForFocus("open", [{ review_id: "other" }], REVIEW), "all");
  assert.equal(nextStatusForFocus("open", [{ review_id: REVIEW }], REVIEW), "open");
  assert.equal(nextStatusForFocus("all", [{ review_id: "other" }], REVIEW), "all");
  const screen = readFileSync(join(root, "components/admin/company-checks.tsx"), "utf8");
  const page = readFileSync(join(root, "app/admin/company-checks/page.tsx"), "utf8");
  assert.match(screen, /reviewFocusId/);
  assert.match(screen, /scrollIntoView/);
  assert.match(page, /Suspense/);
  assert.equal(screen.includes("dangerouslySetInnerHTML"), false);
});

test("settings appear only when can_configure is true, and save waits for a preview", () => {
  assert.equal(showMatchSettings(config(false)), false);
  assert.equal(showMatchSettings(null), false);
  const saved = config(true);
  assert.equal(saved.clients[0].client, "Acme <b>Ltd</b>");
  assert.equal(Object.hasOwn(saved, "effective"), false);
  const draft = draftFromConfig(saved.platform.config);
  const built = draftPayload(draft);
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.equal(configSaveAllowed(built.payload, null), false);
  assert.equal(configSaveAllowed(built.payload, { ...built.payload, accept_score: 85 }), false);
  assert.equal(configSaveAllowed(built.payload, built.payload), true);
  assert.deepEqual(matchConfigSaveArgs(built.payload, "  "), { p_client_id: null, p_config: built.payload });
  assert.equal(matchConfigSaveArgs(built.payload, " Compass asked ").p_note, "Compass asked");
  assert.equal("weights" in built.payload, false);
  const html = renderToStaticMarkup(
    <CompanyMatchSettings config={saved} onPreview={async () => summary({ preview: true })} onSave={async () => undefined} />,
  );
  assert.match(html, /Switching to live is Compass/);
  assert.match(html, /<button[^>]*>Preview<\/button>/);
  assert.match(html, /<button[^>]*disabled[^>]*>Save<\/button>/);
  assert.match(html, /Acme &lt;b&gt;Ltd&lt;\/b&gt;/);
  assert.equal(html.includes("<b>"), false);
  assert.equal(html.includes("name_exact"), false);
  const changed = draftPayload({ ...draft, accept_score: "" });
  assert.equal(changed.ok, false);
});

test("summary and config parsers keep added keys from breaking the page", () => {
  const parsed = parseCompanyMatchSummary({
    preview: true,
    mode: "watch",
    rule_version: "cm-1.0",
    open: "4",
    split: { accept: 1, reject: 1, grey: 1, unscored: 1, later: 9 },
    by_reason: [{ reason: "clean_name_no_postcode", total: 1 }],
    feedback: { closed: 2, human: 2, auto: 0, agreed: 2, disagreed: 0, no_prediction: 0, extra: 1 },
    checked_at: "2026-12-06T21:13:00.000Z",
  });
  assert.equal(parsed?.preview, true);
  assert.equal(parsed?.open, 4);
  assert.equal(parsed?.split.unscored, 1);
  assert.equal(JSON.stringify(parsed).includes("by_reason"), false);
  assert.equal(JSON.stringify(parsed).includes("clean_name"), false);
  assert.equal(parseCompanyMatchSummary(null), null);
  assert.deepEqual(matchScoresArgs("all"), { p_status: "all", p_limit: COMPANY_MATCH_SCORE_LIMIT });
  assert.equal(COMPANY_MATCH_SCORE_LIMIT, 1000);
});

test("database errors become plain British English and the code stays off the page", () => {
  const cases: Array<[string, string, RegExp]> = [
    ["42501", "sign-in required", /Sign in to continue/],
    ["42501", "MFA (aal2) required", /Confirm your authenticator/],
    ["42501", "needs permission company_checks.resolve", /don't have permission/],
    ["P0002", "review not found", /company check could not be found/],
    ["P0002", "client not found", /client could not be found/],
    ["22023", "accept_score must be a number between -500 and 500", /between -500 and 500/],
    ["22023", "note too long", /at most 500 characters/],
    ["22023", "<script>alert(1)</script>", /not accepted/],
    ["55000", "not open", /not in the right state/],
  ];
  for (const [code, message, pattern] of cases) {
    const text = companyMatchErrorMessage({ code, message });
    assert.match(text, pattern);
    assert.equal(text.includes(code), false);
    assert.equal(text.includes("<script>"), false);
  }
  assert.equal(companyMatchErrorMessage({ code: "42883", message: "could not find the function" }), "Company matching is not on this database yet.");
  assert.equal(companyMatchErrorMessage({ code: "XX000", message: "select secret from vault" }), "That could not be loaded.");
});

test("matching calls stay on the staff session and preview before a platform save", async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const supabase = {
    schema(name: string) {
      assert.equal(name, "sales");
      return {
        rpc: async (rpcName: string, args: Record<string, unknown>) => {
          calls.push({ name: rpcName, args });
          if (rpcName === "admin_company_match_scores") {
            if (args.p_status === "all") return { data: null, error: { code: "55000", message: "not open" } };
            return { data: { items: [{ review_id: REVIEW, outcome: "grey", mode: "live", reason: "Needs a person" }] }, error: null };
          }
          if (rpcName === "admin_company_match_summary") {
            return { data: summary({ preview: Boolean(args.p_config) }), error: null };
          }
          if (rpcName === "admin_company_match_config") return { data: config(true), error: null };
          if (rpcName === "admin_set_company_match_config") return { data: config(true), error: null };
          return { data: null, error: { code: "55000", message: "not open" } };
        },
      };
    },
  } as unknown as SupabaseClient;
  const scores = await adminCompanyMatchScores(supabase, "open");
  assert.equal(scores[0].outcome, "grey");
  assert.equal((await adminCompanyMatchSummary(supabase)).preview, false);
  const draft = draftPayload(draftFromConfig(config().platform.config));
  assert.equal(draft.ok, true);
  if (!draft.ok) return;
  const preview = await adminCompanyMatchSummary(supabase, draft.payload);
  assert.equal(preview.preview, true);
  await adminSetCompanyMatchConfig(supabase, { config: draft.payload, note: "Checked the preview" });
  await assert.rejects(() => adminCompanyMatchScores(supabase, "all"), /not in the right state/);
  assert.deepEqual(calls.map((call) => call.name), [
    "admin_company_match_scores",
    "admin_company_match_summary",
    "admin_company_match_summary",
    "admin_set_company_match_config",
    "admin_company_match_scores",
  ]);
  assert.deepEqual(calls[0].args, { p_status: "open", p_limit: 1000 });
  assert.equal("p_config" in calls[1].args, false);
  assert.deepEqual(calls[2].args.p_config, draft.payload);
  assert.equal(calls[3].args.p_client_id, null);
  assert.equal(calls[3].args.p_note, "Checked the preview");
  assert.equal(calls[4].args.p_status, "all");
  const api = readFileSync(join(root, "lib/admin/company-match-api.ts"), "utf8");
  const logic = readFileSync(join(root, "lib/admin/company-match.ts"), "utf8");
  assert.equal(api.includes("service_role"), false);
  assert.equal(logic.includes("service_role"), false);
  assert.equal(api.includes("schema(\"core\")"), false);
  assert.equal(api.includes("fetch("), false);
});
