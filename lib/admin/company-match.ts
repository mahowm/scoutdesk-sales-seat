/**
 * Automatic company matching on Company checks.
 * Shapes follow sales.admin_company_match_* (migration 0159). Unknown keys are ignored.
 * Calls stay on the signed-in staff session. Nothing here writes to core.
 */

export const COMPANY_MATCH_SCORE_LIMIT = 1000;

export const MATCH_MODES = ["off", "watch", "live"] as const;

export type MatchMode = (typeof MATCH_MODES)[number];

export type MatchSignal = {
  signal: string;
  points: number | null;
  label: string;
};

export type MatchCandidate = {
  ch_number: string;
  title: string;
  status: string;
  postcode: string;
  active: boolean;
  score: number | null;
  rank: number | null;
  signals: MatchSignal[];
};

export type CompanyMatchScore = {
  review_id: string;
  mode: string;
  outcome: string;
  proposed_decision: string | null;
  proposed_ch_number: string | null;
  proposed_title: string | null;
  reason: string;
  applied: boolean | null;
  apply_error: string | null;
  candidates: MatchCandidate[];
};

export type MatchSplit = {
  accept: number;
  reject: number;
  grey: number;
  unscored: number;
};

export type MatchFeedback = {
  closed: number;
  human: number;
  auto: number;
  agreed: number;
  disagreed: number;
  no_prediction: number;
};

export type CompanyMatchSummary = {
  preview: boolean;
  mode: string;
  rule_version: string | null;
  open: number;
  split: MatchSplit;
  feedback: MatchFeedback;
  checked_at: string | null;
};

export type ClientMatchOverride = {
  client_id: string;
  client: string;
  effective_mode: string;
};

export type CompanyMatchConfig = {
  platform: {
    config: Record<string, unknown>;
    note: string | null;
    updated_by: string | null;
    updated_at: string | null;
  };
  clients: ClientMatchOverride[];
  can_configure: boolean;
  checked_at: string | null;
};

export type MatchDraft = {
  mode: string;
  accept_score: string;
  reject_score: string;
  min_margin: string;
  accept_min_name_points: string;
  accept_inactive: boolean;
};

export const THRESHOLD_FIELDS = [
  { key: "accept_score", label: "Accept at a score of" },
  { key: "reject_score", label: "Not found when every candidate scores at or below" },
  { key: "min_margin", label: "Lead over the next candidate" },
  { key: "accept_min_name_points", label: "Name points needed to match" },
] as const satisfies ReadonlyArray<{ key: keyof MatchDraft; label: string }>;

export class CompanyMatchError extends Error {
  code: string | null;
  constructor(message: string, code?: string | null) {
    super(message);
    this.name = "CompanyMatchError";
    this.code = code ?? null;
  }
}

const REVIEW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMBER_TEXT = /^-?\d+(\.\d+)?$/;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown): string | null {
  return text(value) || null;
}

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && NUMBER_TEXT.test(value.trim())) return Number(value.trim());
  return null;
}

function countOf(value: unknown): number {
  const parsed = num(value);
  if (parsed == null) return 0;
  return Math.max(0, Math.trunc(parsed));
}

export function reviewFocusId(value: string | null | undefined): string | null {
  const id = value?.trim() ?? "";
  return REVIEW_ID.test(id) ? id.toLowerCase() : null;
}

export function companyCheckDomId(reviewId: string): string {
  return `company-check-${reviewId.toLowerCase()}`;
}

export function reviewInRows(rows: Array<{ review_id?: unknown }>, focus: string | null): boolean {
  if (!focus) return false;
  return rows.some((row) => typeof row.review_id === "string" && row.review_id.toLowerCase() === focus);
}

/** Open the All list once when a staff-action link is not in the open checks. */
export function nextStatusForFocus(
  status: "open" | "all",
  rows: Array<{ review_id?: unknown }> | null,
  focus: string | null,
): "open" | "all" {
  if (!focus || !rows || status === "all") return status;
  return reviewInRows(rows, focus) ? status : "all";
}

export function outcomeChip(score: { outcome: string; mode: string; applied: boolean | null }): string | null {
  if (score.outcome === "accept" && score.mode === "live" && score.applied !== false) return "Matched automatically";
  if (score.outcome === "accept") return "Would match";
  if (score.outcome === "reject") return "Would mark not found";
  if (score.outcome === "grey") return "Needs a person";
  return null;
}

export function outcomeChipClass(outcome: string): string {
  if (outcome === "accept") return "bg-moss text-pine";
  if (outcome === "grey") return "bg-warn-bg text-warn";
  return "bg-line text-ink";
}

export function signalClass(points: number | null): string {
  if (points == null || points === 0) return "bg-line text-muted";
  return points > 0 ? "bg-moss text-pine" : "bg-danger-bg text-danger";
}

export function initialResolution(score: Pick<CompanyMatchScore, "outcome" | "proposed_ch_number"> | null): {
  decision: "match" | "not_found" | "not_a_company";
  chNumber: string;
} {
  if (score?.outcome === "accept") {
    return { decision: "match", chNumber: score.proposed_ch_number ?? "" };
  }
  return { decision: "not_found", chNumber: "" };
}

export function scoreForReview(scores: CompanyMatchScore[], reviewId: unknown): CompanyMatchScore | null {
  if (typeof reviewId !== "string" || !reviewId.trim()) return null;
  const id = reviewId.toLowerCase();
  return scores.find((score) => score.review_id.toLowerCase() === id) ?? null;
}

export function modeName(mode: string): string {
  if (mode === "off") return "Off";
  if (mode === "watch") return "Watch";
  if (mode === "live") return "Live";
  return "Not set";
}

export function modeLine(mode: string, ruleVersion: string | null): string {
  const rules = ruleVersion ? ` Rules ${ruleVersion}.` : "";
  if (mode === "off") return `Mode: Off.${rules}`;
  if (mode === "watch") return `Mode: Watch. Scores are stored and company checks stay open.${rules}`;
  if (mode === "live") return `Mode: Live. A match is applied on its own, and a held lead returns to the lead pipeline.${rules}`;
  return `Mode: Not set.${rules}`;
}

export function splitLine(split: MatchSplit): string {
  return `Would match ${split.accept}. Would mark not found ${split.reject}. Needs a person ${split.grey}. Not scored ${split.unscored}.`;
}

/**
 * Agreed and disagreed are not split by who decided. When every comparison is
 * automatic, this does not call that an agreement with a person.
 */
export function agreementLine(feedback: MatchFeedback): string {
  if (feedback.human === 0) return "The scorer has not been compared with a person's decision yet.";
  const none = feedback.no_prediction > 0 ? ` ${feedback.no_prediction} had no prediction.` : "";
  if (feedback.auto === 0) {
    const compared = feedback.agreed + feedback.disagreed;
    if (compared === 0) return "The scorer has not been compared with a person's decision yet.";
    return `The scorer agrees with people on ${feedback.agreed} of ${compared} checks.${none}`;
  }
  return `People decided ${feedback.human} closed checks and the scorer decided ${feedback.auto}. Predictions agreed ${feedback.agreed} times and differed ${feedback.disagreed} times.${none}`;
}

export function matchSummaryLines(summary: CompanyMatchSummary): { mode: string; split: string; agreement: string } {
  return {
    mode: modeLine(summary.mode, summary.rule_version),
    split: splitLine(summary.split),
    agreement: agreementLine(summary.feedback),
  };
}

export function showMatchSettings(config: { can_configure?: boolean } | null | undefined): boolean {
  return config?.can_configure === true;
}

export function draftFromConfig(config: unknown): MatchDraft {
  const row = asRecord(config) ?? {};
  return {
    mode: text(row.mode),
    accept_score: numberField(row.accept_score),
    reject_score: numberField(row.reject_score),
    min_margin: numberField(row.min_margin),
    accept_min_name_points: numberField(row.accept_min_name_points),
    accept_inactive: row.accept_inactive === true,
  };
}

function numberField(value: unknown): string {
  const parsed = num(value);
  return parsed == null ? "" : String(parsed);
}

export function draftPayload(draft: MatchDraft): { ok: true; payload: Record<string, unknown> } | { ok: false; error: string } {
  if (!MATCH_MODES.includes(draft.mode as MatchMode)) return { ok: false, error: "Choose off, watch or live." };
  const payload: Record<string, unknown> = {
    mode: draft.mode,
    accept_inactive: draft.accept_inactive,
  };
  for (const field of THRESHOLD_FIELDS) {
    const raw = String(draft[field.key] ?? "").trim();
    if (!NUMBER_TEXT.test(raw)) return { ok: false, error: "Enter a number for each threshold." };
    payload[field.key] = Number(raw);
  }
  return { ok: true, payload };
}

export function noteIssue(note: string): string | null {
  if (note.trim().length > 500) return "A note can be at most 500 characters.";
  return null;
}

export function stablePayload(value: Record<string, unknown>): string {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) sorted[key] = value[key];
  return JSON.stringify(sorted);
}

export function configSaveAllowed(current: Record<string, unknown> | null, previewed: Record<string, unknown> | null): boolean {
  if (!current || !previewed) return false;
  return stablePayload(current) === stablePayload(previewed);
}

export function matchScoresArgs(status: "open" | "all"): Record<string, unknown> {
  return { p_status: status, p_limit: COMPANY_MATCH_SCORE_LIMIT };
}

export function matchSummaryArgs(config: Record<string, unknown> | null): Record<string, unknown> {
  return config ? { p_config: config } : {};
}

/** Platform settings. p_client_id null merges into the platform row. */
export function matchConfigSaveArgs(payload: Record<string, unknown>, note: string): Record<string, unknown> {
  const args: Record<string, unknown> = { p_client_id: null, p_config: payload };
  const trimmed = note.trim();
  if (trimmed) args.p_note = trimmed;
  return args;
}

export function clientOverrideLines(clients: ClientMatchOverride[]): string[] {
  return clients.map((client) => `${client.client || "Client"}: ${modeName(client.effective_mode)}`);
}

export function uniqueMessages(messages: Array<string | null | undefined>): string[] {
  const out: string[] = [];
  for (const message of messages) {
    const value = message?.trim();
    if (value && !out.includes(value)) out.push(value);
  }
  return out;
}

function plainEngineText(message: string): string | null {
  if (!message || message.length > 300) return null;
  if (/[<>]/.test(message)) return null;
  if (/\b(select|insert|update|delete|drop)\b/i.test(message)) return null;
  if (/^(42501|P0002|22023|55000)$/.test(message)) return null;
  return message;
}

export function companyMatchErrorMessage(error: { code?: string | null; message?: string | null } | null | undefined): string {
  const code = error?.code ?? "";
  const message = error?.message?.trim() ?? "";
  if (code === "PGRST202" || code === "42883" || /could not find the function|schema cache/i.test(message)) {
    return "Company matching is not on this database yet.";
  }
  if (code === "42501") {
    if (/sign-in required/i.test(message)) return "Sign in to continue.";
    if (/mfa|aal2/i.test(message)) return "Confirm your authenticator, then try again.";
    return "You don't have permission to do that.";
  }
  if (code === "P0002") {
    if (/client/i.test(message)) return "That client could not be found.";
    return "That company check could not be found.";
  }
  if (code === "22023") {
    if (/note too long/i.test(message)) return "A note can be at most 500 characters.";
    return plainEngineText(message) ?? "That was not accepted. Check the fields and try again.";
  }
  if (code === "55000") return "That company check is not in the right state.";
  return "That could not be loaded.";
}

function parseSignal(value: unknown): MatchSignal | null {
  const row = asRecord(value);
  if (!row) return null;
  const label = text(row.label);
  if (!label) return null;
  return { signal: text(row.signal), points: num(row.points), label };
}

function parseCandidate(value: unknown): MatchCandidate | null {
  const row = asRecord(value);
  if (!row) return null;
  const chNumber = text(row.ch_number);
  const title = text(row.title);
  if (!chNumber && !title) return null;
  const signals = Array.isArray(row.signals) ? row.signals.flatMap((item) => {
    const signal = parseSignal(item);
    return signal ? [signal] : [];
  }) : [];
  return {
    ch_number: chNumber,
    title,
    status: text(row.status),
    postcode: text(row.postcode),
    active: row.active === true,
    score: num(row.score),
    rank: num(row.rank),
    signals,
  };
}

export function parseCompanyMatchScore(value: unknown): CompanyMatchScore | null {
  const row = asRecord(value);
  const reviewId = text(row?.review_id);
  if (!reviewId) return null;
  const applied = row?.applied === true ? true : row?.applied === false ? false : null;
  const candidates = Array.isArray(row?.candidates) ? row.candidates.flatMap((item) => {
    const candidate = parseCandidate(item);
    return candidate ? [candidate] : [];
  }) : [];
  return {
    review_id: reviewId,
    mode: text(row?.mode),
    outcome: text(row?.outcome),
    proposed_decision: optionalText(row?.proposed_decision),
    proposed_ch_number: optionalText(row?.proposed_ch_number),
    proposed_title: optionalText(row?.proposed_title),
    reason: text(row?.reason),
    applied,
    apply_error: optionalText(row?.apply_error),
    candidates,
  };
}

export function parseCompanyMatchScores(value: unknown): CompanyMatchScore[] {
  const row = asRecord(value);
  const items = Array.isArray(row?.items) ? row.items : [];
  return items.flatMap((item) => {
    const score = parseCompanyMatchScore(item);
    return score ? [score] : [];
  });
}

function parseSplit(value: unknown): MatchSplit {
  const row = asRecord(value);
  return {
    accept: countOf(row?.accept),
    reject: countOf(row?.reject),
    grey: countOf(row?.grey),
    unscored: countOf(row?.unscored),
  };
}

function parseFeedback(value: unknown): MatchFeedback {
  const row = asRecord(value);
  return {
    closed: countOf(row?.closed),
    human: countOf(row?.human),
    auto: countOf(row?.auto),
    agreed: countOf(row?.agreed),
    disagreed: countOf(row?.disagreed),
    no_prediction: countOf(row?.no_prediction),
  };
}

export function parseCompanyMatchSummary(value: unknown): CompanyMatchSummary | null {
  const row = asRecord(value);
  if (!row) return null;
  return {
    preview: row.preview === true,
    mode: text(row.mode),
    rule_version: optionalText(row.rule_version),
    open: countOf(row.open),
    split: parseSplit(row.split),
    feedback: parseFeedback(row.feedback),
    checked_at: optionalText(row.checked_at),
  };
}

function parseClient(value: unknown): ClientMatchOverride | null {
  const row = asRecord(value);
  if (!row) return null;
  const clientId = text(row.client_id);
  if (!clientId) return null;
  return {
    client_id: clientId,
    client: text(row.client),
    effective_mode: text(row.effective_mode),
  };
}

export function parseCompanyMatchConfig(value: unknown): CompanyMatchConfig {
  const row = asRecord(value);
  const platform = asRecord(row?.platform);
  const clients = Array.isArray(row?.clients) ? row.clients.flatMap((item) => {
    const client = parseClient(item);
    return client ? [client] : [];
  }) : [];
  return {
    platform: {
      config: asRecord(platform?.config) ?? {},
      note: optionalText(platform?.note),
      updated_by: optionalText(platform?.updated_by),
      updated_at: optionalText(platform?.updated_at),
    },
    clients,
    can_configure: row?.can_configure === true,
    checked_at: optionalText(row?.checked_at),
  };
}

/* ---------- Company check card: lead box, found company box, one-tap match ---------- */

export type ResolveDecision = "match" | "not_found" | "not_a_company";

/** UK Companies House number once tidied: 8 digits, or 2 letters and 6 digits (like SC123456). */
export const CH_NUMBER_PATTERN = /^(?:\d{8}|[A-Z]{2}\d{6})$/;

/** Mirrors core.normalise_ch_number: upper case, letters and digits only, a digits-only number padded to 8. */
export function normaliseChNumber(raw: string): string {
  const cleaned = String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (/^\d{1,7}$/.test(cleaned)) return cleaned.padStart(8, "0");
  return cleaned;
}

export function chNumberIssue(raw: string): string | null {
  const value = normaliseChNumber(raw);
  if (!value) return "Enter a Companies House number to match.";
  if (!CH_NUMBER_PATTERN.test(value)) return "A Companies House number is 8 characters: 8 digits, or 2 letters and 6 digits (like SC123456).";
  return null;
}

const REASON_PHRASES: Record<string, string> = {
  similar_name_same_postcode: "Similar name, same postcode",
  clean_name_no_postcode: "Name found, but no postcode to check against",
  multiple_active_same_name: "Several active companies share this name",
  only_dissolved_same_name: "Only dissolved companies share this name",
};

/** A plain phrase for a review reason code. Unknown codes are tidied, never shown raw. */
export function reasonPhrase(code: unknown): string {
  const value = text(code);
  if (!value) return "";
  if (REASON_PHRASES[value]) return REASON_PHRASES[value];
  const words = value.replace(/[_-]+/g, " ").trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
}

export function companyStatusText(status: string, active: boolean | null): string {
  const value = status.replace(/[_-]+/g, " ").trim().toLowerCase();
  if (value) return value.charAt(0).toUpperCase() + value.slice(1);
  if (active === true) return "Active";
  if (active === false) return "Not active";
  return "";
}

export type FoundCompany = {
  ch_number: string;
  title: string;
  postcode: string;
  address: string;
  status: string;
  incorporated: string | null;
  score: number | null;
  signals: MatchSignal[];
  best: boolean;
};

export type LeadSide = {
  name: string;
  postcode: string;
  searchedAs: string;
  why: string;
  status: string;
  opened: string | null;
  waiting: string;
};

function addressText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  const row = asRecord(value);
  if (!row) return "";
  const keys = ["premises", "address_line_1", "address_line_2", "locality", "region", "postal_code", "country"];
  return keys.map((key) => text(row[key])).filter(Boolean).join(", ");
}

type RawCandidate = { ch_number: string; title: string; postcode: string; address: string; status: string; active: boolean | null; incorporated: string | null };

function rawCandidates(row: Record<string, unknown>): RawCandidate[] {
  const list = Array.isArray(row.candidates) ? row.candidates : [];
  return list.flatMap((item) => {
    const value = asRecord(item);
    if (!value) return [];
    const chNumber = text(value.ch_number);
    const title = text(value.title);
    if (!chNumber && !title) return [];
    return [{
      ch_number: chNumber,
      title,
      postcode: text(value.postcode),
      address: addressText(value.address),
      status: text(value.status),
      active: value.active === true ? true : value.active === false ? false : null,
      incorporated: optionalText(value.date_of_creation),
    }];
  });
}

/** The lead as we hold it, from admin_company_reviews. */
export function leadSide(row: Record<string, unknown>): LeadSide {
  const name = text(row.company_name);
  const query = asRecord(row.query);
  const searched = text(query?.q);
  const leads = Array.isArray(row.waiting_leads) ? row.waiting_leads.flatMap((item) => { const lead = asRecord(item); return lead ? [lead] : []; }) : [];
  const clients = uniqueMessages(leads.map((lead) => text(lead.client)));
  const waiting = leads.length === 0
    ? ""
    : `${leads.length} ${leads.length === 1 ? "lead" : "leads"}${clients.length ? ` for ${clients.join(", ")}` : ""}`;
  const status = text(row.status);
  return {
    name,
    postcode: text(row.postcode),
    searchedAs: searched && searched.toLowerCase() !== name.toLowerCase() ? searched : "",
    why: reasonPhrase(row.reason),
    status: status ? status.charAt(0).toUpperCase() + status.slice(1) : "",
    opened: optionalText(row.created_at),
    waiting,
  };
}

/**
 * Companies we found, best first. Scored candidates come from admin_company_match_scores;
 * address, status and incorporation date are joined from the review's own candidates by number.
 */
export function foundCompanies(row: Record<string, unknown>, score: CompanyMatchScore | null): FoundCompany[] {
  const raw = rawCandidates(row);
  const byNumber = new Map(raw.filter((item) => item.ch_number).map((item) => [normaliseChNumber(item.ch_number), item]));
  const scored = score?.candidates ?? [];
  const base: FoundCompany[] = scored.length > 0
    ? scored.map((candidate) => {
        const extra = candidate.ch_number ? byNumber.get(normaliseChNumber(candidate.ch_number)) : undefined;
        return {
          ch_number: candidate.ch_number,
          title: candidate.title || extra?.title || "",
          postcode: candidate.postcode || extra?.postcode || "",
          address: extra?.address ?? "",
          status: companyStatusText(candidate.status || extra?.status || "", candidate.status || extra?.status ? null : candidate.active),
          incorporated: extra?.incorporated ?? null,
          score: candidate.score,
          signals: candidate.signals,
          best: false,
        };
      })
    : raw.map((item) => ({
        ch_number: item.ch_number,
        title: item.title,
        postcode: item.postcode,
        address: item.address,
        status: companyStatusText(item.status, item.active),
        incorporated: item.incorporated,
        score: null,
        signals: [],
        best: false,
      }));
  const bestNumber = bestCandidateNumber(score, base);
  const ordered = [...base];
  if (bestNumber) {
    const at = ordered.findIndex((item) => normaliseChNumber(item.ch_number) === bestNumber);
    if (at > 0) ordered.unshift(...ordered.splice(at, 1));
    if (at >= 0) ordered[0] = { ...ordered[0], best: true };
  }
  return ordered;
}

/**
 * The number to fill in: the scorer's proposed number, else its top-scoring candidate.
 * With no score, only a single candidate is filled in, so a guess is never pre-filled.
 */
export function bestCandidateNumber(score: Pick<CompanyMatchScore, "proposed_ch_number"> | null, candidates: Array<{ ch_number: string; score: number | null }>): string | null {
  const numbered = candidates.filter((item) => CH_NUMBER_PATTERN.test(normaliseChNumber(item.ch_number)));
  const proposed = score?.proposed_ch_number ? normaliseChNumber(score.proposed_ch_number) : "";
  if (proposed && numbered.some((item) => normaliseChNumber(item.ch_number) === proposed)) return proposed;
  if (score) {
    let top: { ch_number: string; score: number | null } | null = null;
    for (const item of numbered) {
      if (item.score == null) continue;
      if (!top || (top.score ?? -Infinity) < item.score) top = item;
    }
    if (top) return normaliseChNumber(top.ch_number);
    if (proposed && CH_NUMBER_PATTERN.test(proposed)) return proposed;
  }
  if (numbered.length === 1) return normaliseChNumber(numbered[0].ch_number);
  return null;
}

/** What the main match button does for the number in the box. */
export function matchAction(input: string, companies: FoundCompany[]): { number: string; label: string; issue: string | null; target: FoundCompany | null } {
  const number = normaliseChNumber(input);
  const issue = chNumberIssue(input);
  const target = issue ? null : companies.find((item) => normaliseChNumber(item.ch_number) === number) ?? null;
  const label = issue ? "Match" : target?.title ? `Match to ${target.title}` : `Match to ${number}`;
  return { number, label, issue, target };
}

/** Arguments for adminResolveCompanyReview. A match always carries a tidied number; a note is optional. */
export function resolveInput(reviewId: string, decision: ResolveDecision, chNumber: string, note: string): {
  reviewId: string;
  decision: ResolveDecision;
  chNumber?: string;
  note?: string;
} {
  const out: { reviewId: string; decision: ResolveDecision; chNumber?: string; note?: string } = { reviewId, decision };
  if (decision === "match") out.chNumber = normaliseChNumber(chNumber);
  const trimmed = note.trim();
  if (trimmed) out.note = trimmed;
  return out;
}

export function resolvedMessage(decision: ResolveDecision, result: unknown, target: { title: string; number: string } | null): string {
  const row = asRecord(result);
  const requeued = countOf(row?.leads_requeued);
  const first = decision === "match"
    ? target?.title ? `Matched to ${target.title} (${target?.number}).` : `Matched to ${target?.number ?? "that company"}.`
    : decision === "not_found" ? "Marked as not on Companies House." : "Marked as not a company.";
  if (requeued === 0) return first;
  return `${first} ${requeued === 1 ? "1 held lead is" : `${requeued} held leads are`} back in the lead pipeline.`;
}
