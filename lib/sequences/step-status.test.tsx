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
import {
  PIPELINE_STEP_STATUS_FIELDS,
  atStepLine,
  heldLine,
  intakeTodayLine,
  isMissingStepStatusRpc,
  loadPipelineStepStatus,
  parsePipelineStepStatus,
  passedLine,
  shownColour,
  type PipelineStepView,
} from "@/lib/sequences/step-status";

const SEQUENCE_ID = "6d0b6a4e-2c1a-4f0a-9c1e-1b2a3c4d5e6f";
const SESSION = "a1b2c3d4-e5f6-4789-a012-3456789abcde";
const RAW_MISS = "Could not find the function sales.pipeline_step_status(p_sequence_id) in the schema cache";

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

function step(partial: Partial<PipelineStepView> & Pick<PipelineStepView, "colour" | "statusText">): PipelineStepView {
  return {
    name: partial.name ?? "Check the company",
    colour: partial.colour,
    statusText: partial.statusText,
    counts: partial.counts ?? { entered: 0, passed: 0, atStep: 0, held: 0 },
  };
}

test("the fixture uses the field map and reads as a live lead pipeline", () => {
  const fields = PIPELINE_STEP_STATUS_FIELDS;
  const fixture = PIPELINE_STEP_STATUS_FIXTURE;
  assert.equal(fields.colour in fixture, true);
  assert.equal(fields.intakeToday in fixture, true);
  assert.equal(fields.dailyLimit in fixture, true);
  assert.equal(fields.steps in fixture, true);
  const first = fixture.steps[0];
  assert.equal(fields.name in first, true);
  assert.equal(fields.statusCode in first, true);
  assert.equal(fields.statusText in first, true);
  assert.equal(fields.counts in first, true);
  assert.equal(fields.entered in first.counts, true);
  assert.equal(fields.passed in first.counts, true);
  assert.equal(fields.atStep in first.counts, true);
  assert.equal(fields.held in first.counts, true);

  const view = parsePipelineStepStatus(fixture);
  assert.ok(view);
  assert.equal(view.colour, "amber");
  assert.equal(view.intakeToday, 32);
  assert.equal(view.dailyLimit, 50);
  assert.deepEqual(view.steps.map((item) => item.colour), ["green", "amber", "red", "grey"]);
  assert.equal(view.steps[0].counts.entered, 140);
  assert.equal(view.steps[0].counts.passed, 128);
  assert.equal(view.steps[1].counts.atStep, 18);
  assert.equal(view.steps[1].counts.held, 4);
  assert.equal(view.steps[1].statusText, "Waiting for roof data");
  assert.equal(view.steps[3].counts.passed, 0);
  assert.equal(JSON.stringify(view).includes("flowing"), false);
  assert.equal(JSON.stringify(view).includes("waiting_result"), false);
  assert.equal(JSON.stringify(view).includes("not_reached"), false);
});

test("a payload built from the field map still parses, including a one-row array", () => {
  const fields = PIPELINE_STEP_STATUS_FIELDS;
  const raw = {
    [fields.colour]: "green",
    [fields.intakeToday]: "7",
    [fields.dailyLimit]: 10,
    [fields.steps]: [{
      [fields.name]: "Draft the email",
      [fields.colour]: "grey",
      [fields.statusCode]: "not_reached",
      [fields.statusText]: "No leads have reached this step yet.",
      [fields.counts]: {
        [fields.entered]: 0,
        [fields.passed]: 0,
        [fields.atStep]: 0,
        [fields.held]: 0,
      },
    }],
  };
  const view = parsePipelineStepStatus([raw]);
  assert.ok(view);
  assert.equal(view.colour, "green");
  assert.equal(view.intakeToday, 7);
  assert.equal(view.dailyLimit, 10);
  assert.equal(view.steps[0].name, "Draft the email");
  assert.equal(view.steps[0].colour, "grey");
});

test("red is kept for a real fault and never used when a step is not built yet", () => {
  assert.equal(shownColour("red", "fault", "This step has stopped."), "red");
  assert.equal(shownColour("red", "not_built", "Not built yet."), "amber");
  assert.equal(shownColour("red", "waiting_result", "Waiting for roof data"), "amber");
  assert.equal(shownColour("amber", "waiting_result", "Waiting for roof data"), "amber");
  assert.equal(shownColour("green", "flowing", "Leads are moving through this step."), "green");

  const building = parsePipelineStepStatus({
    colour: "red",
    intake_today: 0,
    daily_limit: 50,
    steps: [{
      name: "Check the company",
      colour: "red",
      status_code: "not_built",
      status_text: "Not built yet.",
      counts: { entered: 0, passed: 0, at_step: 0, held: 0 },
    }],
  });
  assert.equal(building?.steps[0].colour, "amber");
  assert.equal(building?.colour, "amber");

  const fault = parsePipelineStepStatus({
    colour: "red",
    intake_today: 1,
    daily_limit: 50,
    steps: [{
      name: "Find the right person",
      colour: "red",
      status_code: "fault",
      status_text: "This step has stopped.",
      counts: { entered: 4, passed: 1, at_step: 1, held: 1 },
    }],
  });
  assert.equal(fault?.colour, "red");
  assert.equal(fault?.steps[0].colour, "red");

  const unknown = parsePipelineStepStatus({
    colour: "broken",
    intake_today: 0,
    daily_limit: 50,
    steps: [{ name: "Draft the email", colour: "purple", status_code: "mystery", status_text: "No leads have reached this step yet.", counts: { entered: 0, passed: 0, at_step: 0, held: 0 } }],
  });
  assert.equal(unknown?.colour, "grey");
  assert.equal(unknown?.steps[0].colour, "grey");
});

test("internal names and raw errors are not kept for the client", () => {
  const view = parsePipelineStepStatus({
    colour: "green",
    intake_today: 32,
    daily_limit: 50,
    vendor: "Acme Data",
    error: "relation \"core.leads\" does not exist",
    steps: [{
      name: "core.step_runs",
      colour: "red",
      status_code: "not_built",
      status_text: "Could not find the function sales.pipeline_step_status in the schema cache",
      counts: { entered: 3, passed: 0, at_step: 1, held: 0 },
    }],
  });
  assert.ok(view);
  const rendered = JSON.stringify(view);
  assert.equal(rendered.includes("Acme Data"), false);
  assert.equal(rendered.includes("core."), false);
  assert.equal(rendered.includes("sales."), false);
  assert.equal(rendered.includes("schema cache"), false);
  assert.equal(rendered.includes("not_built"), false);
  assert.equal(view.steps[0].name, "Step");
  assert.equal(view.steps[0].colour, "amber");
  assert.match(view.steps[0].statusText, /being connected|waiting for a result/);
});

test("intake and count lines", () => {
  assert.equal(intakeTodayLine(32, 50), "32 of 50 today");
  assert.equal(intakeTodayLine(1280, 2000), "1,280 of 2,000 today");
  assert.equal(intakeTodayLine(3, null), null);
  assert.equal(passedLine(0), "0 passed");
  assert.equal(passedLine(1), "1 passed");
  assert.equal(passedLine(128), "128 passed");
  assert.equal(atStepLine(0), null);
  assert.equal(atStepLine(18), "18 at this step");
  assert.equal(heldLine(0), null);
  assert.equal(heldLine(4), "4 held");
});

test("a missing pipeline_step_status RPC hides the panel and does not surface the error", async () => {
  assert.equal(isMissingStepStatusRpc("PGRST202", RAW_MISS), true);
  assert.equal(isMissingStepStatusRpc("42883", "function sales.pipeline_step_status() does not exist"), true);
  assert.equal(isMissingStepStatusRpc("42501", "Sign in to continue."), false);

  for (const code of ["PGRST202", "42883"]) {
    let calls = 0;
    const result = await loadPipelineStepStatus(client(async (name, args) => {
      calls += 1;
      assert.equal(name, PIPELINE_STEP_STATUS_FIELDS.rpc);
      assert.equal(args[PIPELINE_STEP_STATUS_FIELDS.sequenceId], SEQUENCE_ID);
      assert.equal(args[PIPELINE_STEP_STATUS_FIELDS.actAsSession], SESSION);
      return { data: null, error: { code, message: RAW_MISS } };
    }), SESSION, SEQUENCE_ID);
    assert.equal(calls, 1);
    assert.deepEqual(result, { state: "hidden" });
    assert.equal(JSON.stringify(result).includes(RAW_MISS), false);
    assert.equal(html(createElement(StepStatusSection, { load: result })), "");
  }
});

test("the adapter passes the act-as session and keeps other failures generic", async () => {
  const ready = await loadPipelineStepStatus(client(async (name, args) => {
    assert.equal(name, PIPELINE_STEP_STATUS_FIELDS.rpc);
    assert.equal(args[PIPELINE_STEP_STATUS_FIELDS.sequenceId], SEQUENCE_ID);
    assert.equal(args[PIPELINE_STEP_STATUS_FIELDS.actAsSession], null);
    return { data: PIPELINE_STEP_STATUS_FIXTURE, error: null };
  }), null, SEQUENCE_ID);
  assert.equal(ready.state, "ready");
  if (ready.state === "ready") assert.equal(ready.view.intakeToday, 32);

  const refused = await loadPipelineStepStatus(client(async () => ({
    data: null,
    error: { code: "42501", message: "permission denied for table core.leads" },
  })), SESSION, SEQUENCE_ID);
  assert.deepEqual(refused, { state: "unavailable" });
  const refusedHtml = html(createElement(StepStatusSection, { load: refused }));
  assert.equal(refusedHtml.includes(STEP_STATUS_UNAVAILABLE), true);
  assert.equal(refusedHtml.includes("core."), false);
  assert.equal(refusedHtml.includes("42501"), false);
  assert.equal(refusedHtml.includes("permission denied"), false);

  let called = false;
  const blank = await loadPipelineStepStatus(client(async () => {
    called = true;
    return { data: null, error: null };
  }), SESSION, "  ");
  assert.equal(called, false);
  assert.deepEqual(blank, { state: "hidden" });

  const thrown = await loadPipelineStepStatus(client(async () => {
    throw new Error(RAW_MISS);
  }), SESSION, SEQUENCE_ID);
  assert.deepEqual(thrown, { state: "unavailable" });
  assert.equal(JSON.stringify(thrown).includes("schema cache"), false);
});

test("the panel shows every colour, the intake line, held leads, and zero counts", () => {
  const view = parsePipelineStepStatus(PIPELINE_STEP_STATUS_FIXTURE);
  assert.ok(view);
  const panel = html(createElement(PipelineStepStatusPanel, { view }));
  assert.match(panel, /data-overall="amber"/);
  assert.match(panel, /32 of 50 today/);
  assert.match(panel, /Where leads are/);
  assert.match(panel, /Steps in this lead pipeline/);
  for (const label of ["Running", "In progress", "Fault", "Not reached"]) {
    assert.equal(panel.includes(label), true, label);
  }
  assert.match(panel, /bg-pine/);
  assert.match(panel, /bg-warn/);
  assert.match(panel, /bg-danger/);
  assert.match(panel, /bg-muted/);
  assert.match(panel, /Waiting for roof data/);
  assert.match(panel, /128 passed/);
  assert.match(panel, /18 at this step/);
  assert.match(panel, /4 held/);
  assert.match(panel, /2 held/);
  assert.match(panel, /0 passed/);
  assert.equal(panel.includes("140"), false);
  assert.equal(panel.includes("flowing"), false);
  assert.equal(panel.includes("waiting_result"), false);
  assert.equal(panel.includes("not_reached"), false);
  assert.equal(panel.includes("fault\""), false);
  assert.equal(/sequence/i.test(panel), false);

  const zero = html(createElement(StepStatusRow, {
    step: step({ colour: "grey", statusText: "No leads have reached this step yet.", counts: { entered: 0, passed: 0, atStep: 0, held: 0 } }),
  }));
  assert.match(zero, /0 passed/);
  assert.match(zero, /Not reached/);
  assert.equal(zero.includes("at this step"), false);
  assert.equal(zero.includes("held"), false);

  const held = html(createElement(StepStatusRow, {
    step: step({
      colour: "amber",
      statusText: "Waiting for roof data",
      counts: { entered: 128, passed: 96, atStep: 18, held: 4 },
    }),
  }));
  assert.match(held, /In progress/);
  assert.match(held, /96 passed/);
  assert.match(held, /18 at this step/);
  assert.match(held, /4 held/);
  assert.equal(held.includes("128"), false);

  const building = html(createElement(PipelineStepStatusPanel, {
    view: parsePipelineStepStatus({
      colour: "red",
      intake_today: 0,
      daily_limit: 50,
      steps: [{
        name: "Check the company",
        colour: "red",
        status_code: "not_built",
        status_text: "Not built yet.",
        counts: { entered: 0, passed: 0, at_step: 0, held: 0 },
      }],
    })!,
  }));
  assert.match(building, /data-overall="amber"/);
  assert.match(building, /In progress/);
  assert.equal(building.includes("bg-danger"), false);
  assert.equal(building.includes("Fault"), false);
  assert.match(building, /0 of 50 today/);
});
