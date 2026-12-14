import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CompanyCheckCard, CompanyMatchHeader, CompanyMatchSettings } from "@/components/admin/company-checks";
import { adminResolveCompanyReview } from "@/lib/admin/api";
import {
  adminCompanyMatchScores,
  adminCompanyMatchSummary,
  adminSetCompanyMatchConfig,
} from "@/lib/admin/company-match-api";
import {
  COMPANY_MATCH_SCORE_LIMIT,
  bestCandidateNumber,
  chNumberIssue,
  foundCompanies,
  leadSide,
  matchAction,
  normaliseChNumber,
  reasonPhrase,
  resolveInput,
  resolvedMessage,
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
  assert.match(html, /Score<\/dt><dd[^>]*>90</);
  assert.match(html, /best match/);
  assert.match(html, /Match to Acme Ltd/);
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

const HARINGEY_ROW = {
  review_id: REVIEW,
  company_name: "Haringey GP Federation",
  postcode: "N22 7TY",
  reason: "similar_name_same_postcode",
  status: "open",
  created_at: "2026-12-09T08:10:00.000Z",
  query: { q: "Haringey GP Federation", postcode: "N22 7TY" },
  candidates: [
    { ch_number: "10180486", title: "HARINGEY GP GROUP LTD", postcode: "N22 7TY", address: "Bounds Green Group Practice, Gordon Road, London, N11 2PF", status: "active", active: true, date_of_creation: "2016-05-11" },
    { ch_number: "SC123456", title: "HARINGEY HEALTH LTD", postcode: "N22 6UJ", address: { address_line_1: "1 High Road", locality: "London" }, status: "dissolved", active: false },
  ],
  waiting_leads: [{ lead_id: "l1", client: "Dawsongroup Vans", state: "on_hold" }],
};

function haringeyScore(partial: Record<string, unknown> = {}): CompanyMatchScore {
  return score({
    outcome: "grey",
    proposed_decision: null,
    proposed_ch_number: null,
    proposed_title: null,
    reason: "Needs a person: best is HARINGEY GP GROUP LTD (10180486), score 40.",
    candidates: [
      { ch_number: "SC123456", title: "HARINGEY HEALTH LTD", postcode: "N22 6UJ", score: 12, rank: 2, signals: [] },
      { ch_number: "10180486", title: "HARINGEY GP GROUP LTD", postcode: "N22 7TY", score: 40, rank: 1, signals: [
        { signal: "name", points: -10, label: "names only partly overlap" },
        { signal: "postcode", points: 30, label: "same postcode" },
      ] },
    ],
    ...partial,
  });
}

test("the best candidate's number is filled in, even when a person still has to decide", () => {
  const companies = foundCompanies(HARINGEY_ROW, haringeyScore());
  assert.equal(companies[0].ch_number, "10180486");
  assert.equal(companies[0].best, true);
  assert.equal(companies[0].address, "Bounds Green Group Practice, Gordon Road, London, N11 2PF");
  assert.equal(companies[0].status, "Active");
  assert.equal(companies[1].address, "1 High Road, London");
  assert.equal(bestCandidateNumber(haringeyScore(), companies), "10180486");
  assert.equal(bestCandidateNumber(haringeyScore({ proposed_ch_number: "SC123456" }), companies), "SC123456");
  // With no score and several candidates nothing is guessed; with one it is filled in.
  assert.equal(bestCandidateNumber(null, foundCompanies(HARINGEY_ROW, null)), null);
  assert.equal(bestCandidateNumber(null, [{ ch_number: "10180486", score: null }]), "10180486");
  const html = renderToStaticMarkup(
    <CompanyCheckCard row={HARINGEY_ROW} score={haringeyScore()} canResolve focused={false} onResolve={async () => undefined} />,
  );
  assert.match(html, /value="10180486"/);
  assert.match(html, /Match to HARINGEY GP GROUP LTD/);
  assert.match(html, /Other possible matches/);
  assert.match(html, /Match to HARINGEY HEALTH LTD/);
  assert.match(html, /Similar name, same postcode/);
  assert.equal(html.includes("similar_name_same_postcode"), false);
  assert.match(html, /md:grid-cols-2/);
  assert.match(html, /aria-label="Lead"/);
  assert.match(html, /1 lead for Dawsongroup Vans/);
  assert.match(html, /Not on Companies House/);
  assert.match(html, /Not a company/);
  assert.equal(/<button[^>]*type="submit"[^>]*disabled/.test(html), false);
  assert.ok(html.indexOf('aria-label="Lead"') < html.indexOf("Company we found"));
});

test("typing a different number changes what the button matches to", () => {
  const companies = foundCompanies(HARINGEY_ROW, haringeyScore());
  assert.deepEqual(
    { label: matchAction("10180486", companies).label, number: matchAction("10180486", companies).number },
    { label: "Match to HARINGEY GP GROUP LTD", number: "10180486" },
  );
  assert.equal(matchAction("01234567", companies).label, "Match to 01234567");
  assert.equal(matchAction(" sc 123456 ", companies).label, "Match to HARINGEY HEALTH LTD");
  assert.equal(matchAction("1234567", companies).number, "01234567");
  assert.equal(normaliseChNumber("sc-123 456"), "SC123456");
});

test("an invalid number blocks the match button and says why", () => {
  assert.equal(chNumberIssue("10180486"), null);
  assert.equal(chNumberIssue("SC123456"), null);
  assert.match(chNumberIssue("") ?? "", /Enter a Companies House number/);
  assert.match(chNumberIssue("ABC12345") ?? "", /8 characters/);
  assert.match(chNumberIssue("123456789") ?? "", /8 characters/);
  assert.match(chNumberIssue("S1234567") ?? "", /8 characters/);
  const companies = foundCompanies(HARINGEY_ROW, haringeyScore());
  assert.equal(matchAction("ABC", companies).issue !== null, true);
  assert.equal(matchAction("ABC", companies).label, "Match");
  // No best match and nothing typed: the button starts disabled.
  const html = renderToStaticMarkup(
    <CompanyCheckCard row={{ ...HARINGEY_ROW, candidates: [] }} score={null} canResolve focused={false} onResolve={async () => undefined} />,
  );
  assert.match(html, /value=""/);
  assert.match(html, /<button[^>]*type="submit"[^>]*disabled/);
});

test("one-tap match sends the review, decision and tidied number to admin_resolve_company_review", async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const supabase = {
    schema(name: string) {
      assert.equal(name, "sales");
      return {
        rpc: async (rpcName: string, args: Record<string, unknown>) => {
          calls.push({ name: rpcName, args });
          return { data: { company_id: "c1", decision: args.p_decision, leads_requeued: 1 }, error: null };
        },
      };
    },
  } as unknown as SupabaseClient;
  const match = resolveInput(REVIEW, "match", " 10180486 ", "  ");
  const result = await adminResolveCompanyReview(supabase, match);
  assert.deepEqual(calls[0], { name: "admin_resolve_company_review", args: { p_review_id: REVIEW, p_decision: "match", p_ch_number: "10180486" } });
  assert.equal(resolvedMessage("match", result, { title: "HARINGEY GP GROUP LTD", number: "10180486" }), "Matched to HARINGEY GP GROUP LTD (10180486). 1 held lead is back in the lead pipeline.");
  await adminResolveCompanyReview(supabase, resolveInput(REVIEW, "match", "sc123456", "Checked the address"));
  assert.deepEqual(calls[1].args, { p_review_id: REVIEW, p_decision: "match", p_ch_number: "SC123456", p_note: "Checked the address" });
});

test("not found and not a company still work, with no number sent", async () => {
  const calls: Record<string, unknown>[] = [];
  const supabase = {
    schema() {
      return { rpc: async (_name: string, args: Record<string, unknown>) => { calls.push(args); return { data: { leads_requeued: 0 }, error: null }; } };
    },
  } as unknown as SupabaseClient;
  await adminResolveCompanyReview(supabase, resolveInput(REVIEW, "not_found", "10180486", ""));
  await adminResolveCompanyReview(supabase, resolveInput(REVIEW, "not_a_company", "", "A GP surgery, not a company"));
  assert.deepEqual(calls[0], { p_review_id: REVIEW, p_decision: "not_found" });
  assert.deepEqual(calls[1], { p_review_id: REVIEW, p_decision: "not_a_company", p_note: "A GP surgery, not a company" });
  assert.equal(resolvedMessage("not_found", { leads_requeued: 0 }, null), "Marked as not on Companies House.");
  assert.equal(resolvedMessage("not_a_company", { leads_requeued: 2 }, null), "Marked as not a company. 2 held leads are back in the lead pipeline.");
});

test("review reasons read as plain phrases and the lead box uses what the engine returns", () => {
  assert.equal(reasonPhrase("similar_name_same_postcode"), "Similar name, same postcode");
  assert.equal(reasonPhrase("multiple_active_same_name"), "Several active companies share this name");
  assert.equal(reasonPhrase("some_new_reason"), "Some new reason");
  const lead = leadSide({ ...HARINGEY_ROW, query: { q: "Haringey GP Fed" } });
  assert.equal(lead.searchedAs, "Haringey GP Fed");
  assert.equal(lead.status, "Open");
  assert.equal(leadSide(HARINGEY_ROW).searchedAs, "");
});
