import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  PipelineStepStatusPanel,
  STEP_STATUS_UNAVAILABLE,
  StepStatusRow,
  StepStatusSection,
} from "@/components/sequences/step-status";
import { PIPELINE_STEP_STATUS_FIXTURE } from "@/lib/sequences/step-status.fixture";
import { formatWhen } from "@/lib/format";
import {
  PIPELINE_STEP_STATUS_FIELDS,
  STEP_STATUS_REFRESH_MS,
  STEP_STATUS_STRIP,
  intakeTodayLine,
  isMissingStepStatusRpc,
  loadPipelineStepStatus,
  parsePipelineStepStatus,
  passedLine,
  stepDetail,
  summaryLine,
  waitingLine,
  type PipelineStepView,
} from "@/lib/sequences/step-status";

const SEQUENCE_ID = "6d0b6a4e-2c1a-4f0a-9c1e-1b2a3c4d5e6f";
const SESSION = "a1b2c3d4-e5f6-4789-a012-3456789abcde";
const RAW_MISS = "Could not find the function sales.pipeline_step_status(p_sequence_id) in the schema cache";
const STAFF = "STAFF_ONLY_DETAIL";

function html(node: ReactElement) {
  return renderToStaticMarkup(node);
}

function client(
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string | null; message?: string | null } | null }>,
): SupabaseClient {
  return {
    schema(name: string) {
      assert.equal(name, "sales");
      return { rpc };
    },
  } as unknown as SupabaseClient;
}

function viewOf() {
  const view = parsePipelineStepStatus(PIPELINE_STEP_STATUS_FIXTURE);
  assert.ok(view);
  return view;
}

function row(label: string) {
  const step = viewOf().steps.find((item) => item.label === label);
  assert.ok(step, label);
  return html(createElement(StepStatusRow, { step }));
}

test("QUAL-0002 matches the interface and drops staff", () => {
  const fields = PIPELINE_STEP_STATUS_FIELDS;
  const fixture = PIPELINE_STEP_STATUS_FIXTURE;
  assert.equal(fields.pipeline in fixture, true);
  assert.equal(fields.checkedAt in fixture, true);
  assert.equal(fields.staff in fixture, true);
  assert.equal(fields.colour in fixture.pipeline, true);
  assert.equal(fields.headline in fixture.pipeline, true);
  assert.equal(fields.summary in fixture.pipeline, true);
  assert.equal(fields.intakeToday in fixture.pipeline, true);
  assert.equal(fields.dailyLimit in fixture.pipeline, true);
  const site = fixture.steps.find((item) => item.step_key === "site_check");
  assert.ok(site);
  assert.equal(fields.label in site, true);
  assert.equal(fields.order in site, true);
  assert.equal(fields.statusCode in site, true);
  assert.equal(fields.statusText in site, true);
  assert.equal(fields.sharesCountsWith in site, true);
  assert.equal(site.counts && fields.held in site.counts, true);
  assert.equal(site.counts && fields.passed in site.counts, true);

  const view = viewOf();
  assert.equal(view.colour, "amber");
  assert.equal(view.headline, "4 steps are being built, connected or waiting. Everything else is working.");
  assert.deepEqual(view.summary, { green: 10, amber: 4, red: 0, grey: 4 });
  assert.equal(view.intakeToday, 30);
  assert.equal(view.dailyLimit, 50);
  assert.equal(view.enrolmentText, "Leads are being added automatically.");
  assert.equal(view.steps.length, 18);
  assert.deepEqual(view.steps.map((item) => item.order), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
  const colours = view.steps.map((item) => item.colour);
  assert.equal(colours.filter((colour) => colour === "green").length, 10);
  assert.equal(colours.filter((colour) => colour === "amber").length, 4);
  assert.equal(colours.filter((colour) => colour === "red").length, 0);
  assert.equal(colours.filter((colour) => colour === "grey").length, 4);

  const siteView = view.steps.find((item) => item.label === "Check the site and power use");
  const roofView = view.steps.find((item) => item.label === "Check the roof");
  assert.equal(siteView?.colour, "amber");
  assert.equal(siteView?.counts?.held, 55);
  assert.equal(siteView?.counts?.passed, 2);
  assert.equal(siteView?.statusText, "Being built by our team. 55 leads are waiting here and will carry on by itself once it is ready.");
  assert.equal(roofView?.colour, "amber");
  assert.equal(roofView?.counts?.held, 0);
  assert.equal(roofView?.statusText, "55 leads at this stage are waiting at \"Check the site and power use\" first.");
  assert.deepEqual(site?.shares_counts_with, ["roof_check"]);
  assert.deepEqual(fixture.steps.find((item) => item.step_key === "roof_check")?.shares_counts_with, ["site_check"]);

  const rendered = JSON.stringify(view);
  assert.equal(rendered.includes(STAFF), false);
  assert.equal(rendered.includes("waiting_on_other_step"), false);
  assert.equal(rendered.includes("being_built"), false);
  assert.equal(rendered.includes("site_check"), false);
  assert.equal(rendered.includes("staff"), false);
});

test("steps sort by order, and a shuffled payload still reads", () => {
  const fields = PIPELINE_STEP_STATUS_FIELDS;
  const shuffled = {
    ...PIPELINE_STEP_STATUS_FIXTURE,
    [fields.steps]: [...PIPELINE_STEP_STATUS_FIXTURE.steps].reverse(),
  };
  const view = parsePipelineStepStatus(shuffled);
  assert.equal(view?.steps[0].label, "Site work");
  assert.equal(view?.steps[8].label, "Check the site and power use");
  assert.equal(view?.steps.at(-1)?.label, "Second conversation");
});

test("grey counts are a dash, shared counts are not added, and waiting is only held", () => {
  assert.equal(passedLine(null), "—");
  assert.equal(passedLine(0), "0 passed");
  assert.equal(passedLine(2), "2 passed");
  assert.equal(waitingLine(null), null);
  assert.equal(waitingLine(0), null);
  assert.equal(waitingLine(55), "55 waiting");
  assert.equal(intakeTodayLine(30, 50), "30 of 50 today");
  assert.equal(summaryLine({ green: 10, amber: 4, red: 0, grey: 4 }), "10 running, 4 in progress, 0 need attention, 4 not tracked");

  const site = viewOf().steps.find((item) => item.label === "Check the site and power use");
  assert.ok(site);
  assert.match(stepDetail(site), /Looks into the company in more depth/);
  assert.match(stepDetail(site), /8 did not fit/);
  assert.match(stepDetail(site), /12 with our team for review/);
  assert.match(stepDetail(site), /55 at this step/);
  assert.equal(stepDetail(site).includes("77"), false);
});

test("the panel renders the QUAL-0002 header and the two amber stage steps", () => {
  const view = viewOf();
  const panel = html(createElement(PipelineStepStatusPanel, { view }));
  assert.match(panel, /data-overall="amber"/);
  assert.match(panel, /In progress/);
  assert.match(panel, /4 steps are being built, connected or waiting\. Everything else is working\./);
  assert.match(panel, /30 of 50 today/);
  assert.match(panel, /Leads are being added automatically\./);
  assert.match(panel, /10 running, 4 in progress, 0 need attention, 4 not tracked/);
  assert.match(panel, new RegExp(formatWhen(view.checkedAt).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(panel, /Check the site and power use/);
  assert.match(panel, /Being built by our team\. 55 leads are waiting here and will carry on by itself once it is ready\./);
  assert.match(panel, /55 waiting/);
  assert.match(panel, /55 leads at this stage are waiting at &quot;Check the site and power use&quot; first\./);
  assert.match(panel, /Looks into the company in more depth/);
  assert.equal(panel.includes(STAFF), false);
  const raw = JSON.stringify(PIPELINE_STEP_STATUS_FIXTURE);
  for (const word of ["match_strictness", "signals_only", "events_only", "strict"]) {
    assert.equal(raw.includes(word), true, word);
  }
  const shown = `${JSON.stringify(view)}\n${panel}`.toLowerCase();
  for (const word of STEP_STATUS_STRIP) {
    assert.equal(shown.includes(word), false, word);
  }
  assert.equal(panel.includes("waiting_on_other_step"), false);
  assert.equal(panel.includes("being_built"), false);
  assert.equal(panel.includes("site_check"), false);
  assert.equal(panel.includes("roof_check"), false);
  assert.equal(panel.includes("154"), false);
  assert.equal(panel.includes("4 passed"), false);
  assert.equal(panel.includes("110 waiting"), false);
  assert.equal(panel.includes("16 did not fit"), false);
  assert.equal((panel.match(/77 passed/g) || []).length, 2);
  assert.equal(/sequence/i.test(panel), false);

  const site = row("Check the site and power use");
  assert.match(site, /In progress/);
  assert.match(site, /2 passed/);
  assert.match(site, /55 waiting/);
  assert.equal(site.includes("Needs attention"), false);
  assert.equal(site.includes("77 passed"), false);

  const roof = row("Check the roof");
  assert.match(roof, /In progress/);
  assert.match(roof, /2 passed/);
  assert.match(roof, /55 at this step/);
  assert.equal(roof.includes("55 waiting"), false);
  assert.equal(roof.includes("waiting_on_other_step"), false);

  const grey = row("Wait");
  assert.match(grey, /Not tracked/);
  assert.match(grey, /Your team handles this step, so we do not track it here\./);
  assert.match(grey, /—/);
  assert.equal(grey.includes("0 passed"), false);
  assert.equal(grey.includes("waiting"), false);

  const built = row("Site work");
  assert.match(built, /In progress/);
  assert.match(built, /0 passed/);
  assert.equal(built.includes("waiting"), false);
});

test("a finish step says lead pipeline, not sequence", () => {
  const view = parsePipelineStepStatus({
    pipeline: {
      colour: "green",
      headline: "Working.",
      summary: { green: 1, amber: 0, red: 0, grey: 0 },
      intake_today: 1,
      daily_intake_limit: 50,
    },
    steps: [{
      order: 1,
      label: "Finish",
      description: "Ends the sequence for the lead.",
      status_text: "The sequence has finished.",
      colour: "green",
    }],
  });
  assert.equal(view?.steps[0].description, "Ends the lead pipeline for the lead.");
  assert.equal(view?.steps[0].statusText, "The lead pipeline has finished.");
  assert.equal(JSON.stringify(view).includes("sequence"), false);
});

test("match_strictness is stripped even when it is the only text", () => {
  const planted = parsePipelineStepStatus({
    pipeline: {
      colour: "amber",
      headline: "signals_only",
      match_strictness: "strict",
      summary: { green: 0, amber: 1, red: 0, grey: 0 },
      intake_today: 30,
      daily_intake_limit: 50,
      enrolment: { on: true, text: "events_only" },
    },
    steps: [{
      order: 1,
      label: "strict",
      description: "match_strictness",
      status_text: "signals_only",
      colour: "amber",
      counts: { passed: 1, held: 1 },
    }],
    staff: { match_strictness: "events_only" },
  });
  assert.ok(planted);
  assert.equal(planted.headline, "");
  assert.equal(planted.enrolmentText, "");
  assert.equal(planted.steps[0].label, "Step");
  assert.equal(planted.steps[0].statusText, "");
  assert.equal(planted.steps[0].description, "");
  const plantedHtml = html(createElement(PipelineStepStatusPanel, { view: planted }));
  const shown = `${JSON.stringify(planted)}\n${plantedHtml}`.toLowerCase();
  for (const word of STEP_STATUS_STRIP) {
    assert.equal(shown.includes(word), false, word);
  }
  assert.match(plantedHtml, /In progress/);
  assert.match(plantedHtml, /1 passed/);
  assert.match(plantedHtml, /1 waiting/);
});

test("a real fault stays red and an unknown colour does not become red", () => {
  const fault: PipelineStepView = {
    order: 1,
    label: "Check the company",
    description: "Checks the company.",
    required: true,
    colour: "red",
    statusText: "This step has stopped.",
    counts: { entered: 4, passed: 1, atStep: 1, held: 2, rejected: 0, review: 0, errored: 1, passed7d: 0 },
  };
  const htmlFault = html(createElement(StepStatusRow, { step: fault }));
  assert.match(htmlFault, /Needs attention/);
  assert.match(htmlFault, /bg-danger/);
  assert.match(htmlFault, /1 passed/);
  assert.match(htmlFault, /2 waiting/);

  const unknown = parsePipelineStepStatus({
    pipeline: { colour: "broken", headline: "Working.", summary: { green: 1, amber: 0, red: 0, grey: 0 }, intake_today: 1, daily_intake_limit: 50 },
    steps: [{ order: 1, label: "Check the company", colour: "purple", status_code: "mystery", status_text: "Working.", counts: { passed: 1, held: 0 } }],
    checked_at: "2026-12-06T10:03:00.000Z",
  });
  assert.equal(unknown?.colour, "grey");
  assert.equal(unknown?.steps[0].colour, "grey");
});

test("a missing function hides the panel; another client's pipeline stays quiet; signed out goes to sign-in", async () => {
  assert.equal(STEP_STATUS_REFRESH_MS, 60_000);
  assert.equal(isMissingStepStatusRpc("PGRST202", RAW_MISS), true);
  assert.equal(isMissingStepStatusRpc("42883", "function sales.pipeline_step_status() does not exist"), true);
  assert.equal(isMissingStepStatusRpc("P0002", "pipeline not found"), false);
  assert.equal(isMissingStepStatusRpc("42501", "sign-in required"), false);

  for (const code of ["PGRST202", "42883"]) {
    const result = await loadPipelineStepStatus(client(async (name, args) => {
      assert.equal(name, PIPELINE_STEP_STATUS_FIELDS.rpc);
      assert.equal(args[PIPELINE_STEP_STATUS_FIELDS.sequenceId], SEQUENCE_ID);
      assert.equal(args[PIPELINE_STEP_STATUS_FIELDS.actAsSession], SESSION);
      return { data: null, error: { code, message: RAW_MISS } };
    }), SESSION, SEQUENCE_ID);
    assert.deepEqual(result, { state: "hidden" });
    assert.equal(JSON.stringify(result).includes("schema cache"), false);
    assert.equal(html(createElement(StepStatusSection, { load: result })), "");
  }

  const other = await loadPipelineStepStatus(client(async () => ({
    data: null,
    error: { code: "P0002", message: "pipeline not found" },
  })), SESSION, SEQUENCE_ID);
  assert.deepEqual(other, { state: "unavailable" });
  const otherHtml = html(createElement(StepStatusSection, { load: other }));
  assert.equal(otherHtml.includes(STEP_STATUS_UNAVAILABLE), true);
  assert.equal(otherHtml.includes("pipeline not found"), false);
  assert.equal(otherHtml.includes("P0002"), false);

  const signedOut = await loadPipelineStepStatus(client(async () => ({
    data: null,
    error: { code: "42501", message: "sign-in required" },
  })), null, SEQUENCE_ID);
  assert.deepEqual(signedOut, { state: "signed_out" });
  assert.equal(html(createElement(StepStatusSection, { load: signedOut })), "");
  assert.equal(JSON.stringify(signedOut).includes("sign-in required"), false);

  const ready = await loadPipelineStepStatus(client(async (name, args) => {
    assert.equal(name, PIPELINE_STEP_STATUS_FIELDS.rpc);
    assert.equal(args[PIPELINE_STEP_STATUS_FIELDS.actAsSession], null);
    return { data: PIPELINE_STEP_STATUS_FIXTURE, error: null };
  }), null, SEQUENCE_ID);
  assert.equal(ready.state, "ready");
  if (ready.state === "ready") {
    assert.equal(ready.view.intakeToday, 30);
    assert.equal(JSON.stringify(ready.view).includes(STAFF), false);
  }
});
