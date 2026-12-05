/**
 * Research a held lead already carries on sales.admin_get_lead.
 * The queue call does not return this object, so the review board
 * loads the same lead call. Missing keys stay empty and render later.
 */

const PASSING_QA = new Set(["pass", "passed", "approve", "approved", "ok", "accept", "accepted"]);

/**
 * A held lead needs a person, or it is qualified and QA failed.
 * The review drawer treats the same leads as queue `on_hold`.
 */
export function isHeldLead(input: {
  queue?: string | null;
  state?: string | null;
  decision?: string | null;
  qaFailure?: string | null;
}): boolean {
  if (input.queue === "on_hold" || input.state === "on_hold") return true;
  if (input.decision === "needs_human") return true;
  return input.decision === "qualified" && Boolean(input.qaFailure?.trim());
}

/** The reason line repeats the summary text, so the panel should not show it twice. */
export function heldWhyDuplicatesSummary(why: string | null, summary: string | null): boolean {
  const reason = why?.trim() ?? "";
  const line = summary?.trim() ?? "";
  return reason.length > 0 && reason === line;
}

/** Raw parent-company codes. Anything else is already words and stays as written. */
export function parentBasisLabel(basis: string | null | undefined): string | null {
  const value = basis?.trim() ?? "";
  if (!value) return null;
  const code = value.toLowerCase();
  if (code === "psc") return "Person with significant control";
  if (code === "parent") return "Parent company";
  return value;
}

export type HeldDepot = { address: string | null; postcode: string | null };
export type HeldParent = { name: string; basis: string | null; number: string | null };

export type HeldResearch = {
  summary: string | null;
  decision: string | null;
  decisionLabel: string | null;
  confidence: string | null;
  /** A reason field when one exists, otherwise the summary for a needs-a-person decision. */
  why: string | null;
  contractValue: string | null;
  startDate: string | null;
  duration: string | null;
  fleetNotes: string | null;
  fitBasis: string | null;
  depots: HeldDepot[];
  parents: HeldParent[];
  nearestBranch: string | null;
  qaFailure: string | null;
  held: boolean;
};

const EMPTY: HeldResearch = {
  summary: null,
  decision: null,
  decisionLabel: null,
  confidence: null,
  why: null,
  contractValue: null,
  startDate: null,
  duration: null,
    fleetNotes: null,
    fitBasis: null,
    depots: [],
  parents: [],
  nearestBranch: null,
  qaFailure: null,
  held: false,
};

export function readHeldResearch(payload: unknown): HeldResearch {
  const root = record(payload);
  if (!root) return EMPTY;
  const lead = record(root.lead) ?? root;
  const attributes = record(lead.attributes) ?? record(root.attributes) ?? {};
  const research = record(attributes.research) ?? record(root.research);
  const state = text(lead.state) ?? text(root.state);
  const summary = text(research?.summary) ?? (typeof attributes.research === "string" ? text(attributes.research) : null);
  const decision = decisionOf(research?.decision);
  const why = whyLine(research, decision, summary);
  const contract = record(research?.contract);
  const failure = qaFailure(root.qa_reviews) ?? reworkReason(root.state_history);
  return {
    summary,
    decision,
    decisionLabel: decision ? decisionLabel(decision) : null,
    confidence: confidenceOf(research?.confidence),
    why,
    contractValue: contractValue(contract),
    startDate: formatDate(text(contract?.start_date) ?? text(contract?.start)),
    duration: durationOf(contract),
    fleetNotes: text(record(research?.fleet)?.notes) ?? text(research?.fleet_notes),
    fitBasis: fitBasisOf(research?.fit),
    depots: depotsOf(research?.depots),
    parents: parentsOf(research?.parent_company ?? attributes.parent_company),
    nearestBranch: branchName(attributes.nearest_branch) ?? text(root.nearest_branch),
    qaFailure: failure,
    held: isHeldLead({ state, decision, qaFailure: failure }),
  };
}

export function heldResearchVisible(research: HeldResearch): boolean {
  return research.held || Boolean(
    research.summary || research.decision || research.contractValue || research.startDate
    || research.duration || research.fleetNotes || research.fitBasis || research.depots.length || research.parents.length
    || research.qaFailure,
  );
}

function whyLine(research: Record<string, unknown> | null, decision: string | null, summary: string | null): string | null {
  const reason = text(research?.decision_reason)
    ?? text(research?.reason)
    ?? text(research?.why)
    ?? text(research?.why_human)
    ?? text(record(research?.decision)?.reason);
  if (reason) return reason;
  if (decision === "needs_human") return summary;
  return null;
}

function decisionOf(value: unknown): string | null {
  if (typeof value === "string") return text(value);
  return text(record(value)?.decision) ?? text(record(value)?.value);
}

function decisionLabel(decision: string): string {
  if (decision === "needs_human") return "Needs a person";
  return decision.replaceAll("_", " ").replace(/^\w/, (letter) => letter.toUpperCase());
}

function confidenceOf(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const percent = value >= 0 && value <= 1 ? Math.round(value * 100) : Math.round(value);
  return `${percent}%`;
}

function contractValue(contract: Record<string, unknown> | null): string | null {
  if (!contract) return null;
  const raw = contract.value ?? contract.contract_value ?? contract.value_gbp ?? contract.amount ?? contract.annual_value ?? contract.total_value;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 }).format(raw);
  }
  return text(raw);
}

function durationOf(contract: Record<string, unknown> | null): string | null {
  if (!contract) return null;
  const months = contract.duration_months ?? contract.duration;
  if (typeof months === "number" && Number.isFinite(months)) {
    const rounded = Math.round(months);
    return `${rounded} month${rounded === 1 ? "" : "s"}`;
  }
  return text(months);
}

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
}

function fitBasisOf(value: unknown): string | null {
  const direct = text(value);
  if (direct) return direct;
  const fit = record(value);
  return text(fit?.basis) ?? text(fit?.summary) ?? text(fit?.reason);
}

function depotsOf(value: unknown): HeldDepot[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const depot = record(item);
    if (!depot) return [];
    const address = text(depot.address);
    const postcode = text(depot.postcode);
    if (!address && !postcode) return [];
    return [{ address, postcode }];
  });
}

function parentsOf(value: unknown): HeldParent[] {
  const items = Array.isArray(value) ? value : value ? [value] : [];
  return items.flatMap((item) => {
    if (typeof item === "string") {
      const name = text(item);
      return name ? [{ name, basis: null, number: null }] : [];
    }
    const parent = record(item);
    const name = text(parent?.name) ?? text(parent?.legal_name);
    if (!name) return [];
    return [{ name, basis: text(parent?.basis), number: text(parent?.companies_house_number) }];
  });
}

function branchName(value: unknown): string | null {
  return text(value) ?? text(record(value)?.name);
}

function qaFailure(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  for (const item of value) {
    const review = record(item);
    if (!review) continue;
    const verdict = text(review.verdict);
    if (!verdict || PASSING_QA.has(verdict.toLowerCase())) continue;
    const reason = qaReason(review);
    const label = decisionLabel(verdict);
    return reason ? `${label}: ${reason}` : label;
  }
  return null;
}

function qaReason(review: Record<string, unknown>): string | null {
  const codes = Array.isArray(review.reason_codes)
    ? review.reason_codes.map((code) => text(code)).filter((code): code is string => Boolean(code))
    : [];
  const rubric = record(review.rubric);
  const notes = text(rubric?.notes);
  const errors = Array.isArray(rubric?.layer_a_errors)
    ? rubric.layer_a_errors.map(errorText).filter((line): line is string => Boolean(line))
    : [];
  const parts = [...codes.map((code) => code.replaceAll("_", " ")), notes, ...errors].filter(Boolean);
  return parts.length ? parts.join(". ") : null;
}

function errorText(value: unknown): string | null {
  return text(value) ?? text(record(value)?.message) ?? text(record(value)?.reason) ?? text(record(value)?.text);
}

function reworkReason(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  for (const item of value) {
    const row = record(item);
    if (!row) continue;
    const to = text(row.to) ?? text(row.to_state);
    const reason = text(row.reason);
    if (!reason) continue;
    if (to === "rework" || /rework|qa/i.test(reason)) return reason;
  }
  return null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
