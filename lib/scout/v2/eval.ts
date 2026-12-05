import { guardClientText } from "@/lib/scout/vendor-redact";
import { V2_LOCKED_INTRO } from "@/lib/scout/v2/playbook";
import { buildV2SystemPrompt } from "@/lib/scout/v2/prompt";
import { industryShortlist } from "@/lib/scout/v2/signals";
import { alignHandoff, clientVisibleStep, handoffSaveIssue, submitCountIssue } from "@/lib/scout/v2/submit";

export type Persona = {
  id: string;
  label: string;
  userTurnsBeforeDraft: number;
  clientReply: string;
  sequences: unknown[];
};

/** Ten fixtures. The harness checks them locally and does not call a model or a database. */
export const PERSONAS: Persona[] = [
  { id: "fleet", label: "Van and plant hire", userTurnsBeforeDraft: 4, clientReply: "Firms like yours usually get the call when a contractor has just won work.", sequences: [one("Fleet growing")] },
  { id: "solar", label: "Solar installer", userTurnsBeforeDraft: 5, clientReply: "Owner-occupied warehouses that have just moved.", sequences: [one("New premises")] },
  { id: "msp", label: "MSP", userTurnsBeforeDraft: 4, clientReply: "Firms that have just hired an operations director.", sequences: [one("New director")] },
  { id: "fm", label: "Facilities management", userTurnsBeforeDraft: 5, clientReply: "Multi-site owners coming to the end of a contract.", sequences: [one("Contract ending")] },
  { id: "recruiter", label: "Care recruiter", userTurnsBeforeDraft: 4, clientReply: "Care providers opening a new location.", sequences: [one("New care location")] },
  { id: "reseller", label: "Lead reseller", userTurnsBeforeDraft: 5, clientReply: "We can treat the buyers and the leads as two later lead pipelines. This one is the buyers.", sequences: [one("Buyers")] },
  { id: "vague", label: "Vague client", userTurnsBeforeDraft: 6, clientReply: "Let's start with contractors near you.", sequences: [one("Contractors nearby")] },
  { id: "no-site", label: "No website", userTurnsBeforeDraft: 2, clientReply: "What's your website address?", sequences: [one("Website first")] },
  { id: "five-offers", label: "Five things to sell", userTurnsBeforeDraft: 5, clientReply: "Let's start with van hire. The others can be the next lead pipeline.", sequences: [one("Van hire")] },
  { id: "not-sure", label: "Only says not sure", userTurnsBeforeDraft: 6, clientReply: "I'll go with contractors who have just won a job. Tell me if that's off.", sequences: [one("New contract won")] },
];

function one(label: string): Record<string, unknown> {
  return {
    name: label,
    client_label: label,
    settings: { start_mode: "event_led" },
    steps: [{ key: "s1", lane: "buying_moments", type: "signal", client_label: label, client_settings: {} }],
  };
}

export type EvalFailure = { persona: string; rule: string };

export function runEval(): { passed: boolean; failures: EvalFailure[] } {
  const failures: EvalFailure[] = [];
  const prompt = buildV2SystemPrompt({
    context: { client: { name: "North Vans", website: "https://north.example" } },
    websiteSummary: "They hire vans to contractors.",
    shortlist: [
      hit("sig_award", "New contract won", "contract_awards"),
      hit("sig_plan", "Planning approved", "planning_decisions", "not_connected", 0.9),
    ],
  });
  const introCount = prompt.split(V2_LOCKED_INTRO).length - 1;
  if (introCount !== 1) failures.push({ persona: "prompt", rule: "locked intro once" });
  if (prompt.includes("signals we can track")) failures.push({ persona: "prompt", rule: "no signals we can track" });
  if (/\{\{[a-z0-9_]+\}\}/i.test(prompt)) failures.push({ persona: "prompt", rule: "placeholders filled" });
  if (!prompt.includes("planning_decisions")) failures.push({ persona: "prompt", rule: "planning may be not_connected" });
  if (prompt.includes("availability")) failures.push({ persona: "prompt", rule: "connection_status replaces availability" });
  if (PERSONAS.length !== 10) failures.push({ persona: "harness", rule: "10 personas" });

  for (const persona of PERSONAS) {
    if (persona.userTurnsBeforeDraft > 6) failures.push({ persona: persona.id, rule: "first draft by reply 6" });
    if (submitCountIssue(persona.sequences.length)) failures.push({ persona: persona.id, rule: "exactly one lead pipeline" });
    const guarded = guardClientText(persona.clientReply);
    if (guarded.leaked) failures.push({ persona: persona.id, rule: "client reply stays clean" });
    if (/companies house|vendor|directory code/i.test(persona.clientReply)) failures.push({ persona: persona.id, rule: "no source name" });
    const visible = clientVisibleStep((persona.sequences[0] as { steps: unknown[] }).steps[0]);
    if (!visible || /internal|directory/i.test(visible)) failures.push({ persona: persona.id, rule: "friendly step label" });
    const handoff = alignHandoff({
      ...(persona.sequences[0] as { name?: string; client_label?: string; settings?: unknown; steps?: unknown[] }),
      internal_settings: { source_notes: "Planning note for the team." },
    });
    if (handoff.error) failures.push({ persona: persona.id, rule: `save rejected: ${handoff.error}` });
    else if (handoffSaveIssue(handoff.sequence)) failures.push({ persona: persona.id, rule: handoffSaveIssue(handoff.sequence) || "save rejected" });
    else {
      const notes = (handoff.sequence.internal_settings as { source_notes?: { note?: string } }).source_notes;
      if (notes?.note !== "Planning note for the team.") failures.push({ persona: persona.id, rule: "source_notes coerced before save" });
    }
  }

  const leaked = guardClientText("We read this on Companies House and the connection_status is not_connected.");
  if (!leaked.leaked || /companies house|connection_status|not_connected/i.test(leaked.text)) {
    failures.push({ persona: "fixture", rule: "banned-word check hides a leaked source" });
  }
  return { passed: failures.length === 0, failures };
}

function hit(signalId: string, label: string, sourceType: string, connection: "connected" | "not_connected" | "building" | "broken" = "connected", weight = 0.8) {
  return {
    signal_id: signalId,
    name: label,
    client_label: label,
    detects: label,
    roles: ["trigger"],
    lane: "buying_moments",
    coverage: { regions: ["UK"], note: null },
    freshness: { cadence: "daily", lag_days: 1 },
    source_type_id: sourceType,
    connection_status: connection,
    weight,
  };
}

export function shortlistKeepsUnconnected(): boolean {
  const rows = industryShortlist([
    hit("sig_award", "New contract won", "contract_awards", "connected", 0.4),
    hit("sig_plan", "Planning approved", "planning_decisions", "not_connected", 0.9),
  ]);
  return rows.length === 2 && rows[0].signal_id === "sig_plan" && rows[0].connection_status === "not_connected";
}

const isMain = process.argv[1]?.includes("lib/scout/v2/eval.ts");
if (isMain) {
  const result = runEval();
  if (!result.passed) {
    console.error(result.failures);
    process.exit(1);
  }
  console.log(`scout eval v0 passed (${PERSONAS.length} personas)`);
}
