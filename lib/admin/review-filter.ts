/** Query values for /admin/review. The queue field on each row uses the longer approved name. */
export const REVIEW_STATE_AWAITING = "awaiting_signoff";
export const REVIEW_STATE_APPROVED = "approved_unpublished";
export const REVIEW_QUEUE_APPROVED = "approved_awaiting_publish";

const KNOWN = new Set([REVIEW_STATE_AWAITING, REVIEW_STATE_APPROVED, "on_hold", ""]);

/** Keep a known filter, and accept the queue's own approved value as the same filter. */
export function reviewQueueParam(value: string | null | undefined): string {
  const raw = (value || "").trim();
  if (raw === REVIEW_QUEUE_APPROVED) return REVIEW_STATE_APPROVED;
  return KNOWN.has(raw) ? raw : "";
}

/** The queue value a filter selects. An empty filter keeps every row. */
export function reviewQueueForParam(state: string): string | null {
  const param = reviewQueueParam(state);
  if (!param) return null;
  if (param === REVIEW_STATE_APPROVED) return REVIEW_QUEUE_APPROVED;
  return param;
}

export function reviewRowMatches(queue: string | null | undefined, state: string): boolean {
  const wanted = reviewQueueForParam(state);
  if (!wanted) return true;
  return (queue || "") === wanted;
}

export function reviewFilterHref(state: typeof REVIEW_STATE_AWAITING | typeof REVIEW_STATE_APPROVED): string {
  return `/admin/review?state=${state}`;
}

export type ReviewSort = "oldest" | "newest";

/** Filters the review page can apply from the columns admin_review_queue already returns. */
export const REVIEW_PIPELINE_NONE = "none";

export type ReviewFilters = {
  state: string;
  client: string;
  pipeline: string;
  search: string;
  olderThan: number | null;
  sort: ReviewSort;
  verdict: string;
};

export function emptyReviewFilters(): ReviewFilters {
  return { state: "", client: "", pipeline: "", search: "", olderThan: null, sort: "oldest", verdict: "" };
}

export function reviewFiltersFromSearch(params: URLSearchParams): ReviewFilters {
  const older = Number(params.get("older"));
  return {
    state: reviewQueueParam(params.get("state")),
    client: (params.get("client") || "").trim(),
    pipeline: reviewPipelineParam(params.get("pipeline")),
    search: (params.get("q") || "").trim().slice(0, 80),
    olderThan: Number.isFinite(older) && older > 0 ? Math.min(3650, Math.floor(older)) : null,
    sort: params.get("sort") === "newest" ? "newest" : "oldest",
    verdict: (params.get("verdict") || "").trim(),
  };
}

export function reviewSearchFromFilters(filters: ReviewFilters): string {
  const params = new URLSearchParams();
  if (filters.state) params.set("state", filters.state);
  if (filters.client) params.set("client", filters.client);
  if (filters.pipeline) params.set("pipeline", filters.pipeline);
  if (filters.search) params.set("q", filters.search);
  if (filters.olderThan) params.set("older", String(filters.olderThan));
  if (filters.sort === "newest") params.set("sort", "newest");
  if (filters.verdict) params.set("verdict", filters.verdict);
  return params.toString();
}

export function reviewFiltersActive(filters: ReviewFilters): boolean {
  return Boolean(filters.state || filters.client || filters.pipeline || filters.search || filters.olderThan || filters.verdict || filters.sort === "newest");
}

const PIPELINE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `none` is the rows with no lead pipeline. Anything else must be a sequence id. */
export function reviewPipelineParam(value: string | null | undefined): string {
  const raw = (value || "").trim();
  if (raw === REVIEW_PIPELINE_NONE) return REVIEW_PIPELINE_NONE;
  return PIPELINE_ID.test(raw) ? raw : "";
}

export type ReviewListRow = {
  client_id?: unknown;
  client_name?: unknown;
  company_name?: unknown;
  sequence_id?: unknown;
  sequence_ref?: unknown;
  sequence_name?: unknown;
  queue?: unknown;
  qa_verdict?: unknown;
  ready_since?: unknown;
};

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function reviewRowVisible(row: ReviewListRow, filters: ReviewFilters, now = Date.now()): boolean {
  if (!reviewRowMatches(textOf(row.queue), filters.state)) return false;
  if (filters.client && textOf(row.client_id) !== filters.client) return false;
  if (filters.pipeline === REVIEW_PIPELINE_NONE && textOf(row.sequence_id)) return false;
  if (filters.pipeline && filters.pipeline !== REVIEW_PIPELINE_NONE && textOf(row.sequence_id) !== filters.pipeline) return false;
  if (filters.verdict && textOf(row.qa_verdict) !== filters.verdict) return false;
  if (filters.search && !textOf(row.company_name).toLowerCase().includes(filters.search.toLowerCase())) return false;
  if (filters.olderThan != null) {
    const since = Date.parse(textOf(row.ready_since));
    if (!Number.isFinite(since)) return false;
    if ((now - since) / 86_400_000 < filters.olderThan) return false;
  }
  return true;
}

export function sortReviewRows<T extends ReviewListRow>(rows: T[], sort: ReviewSort): T[] {
  return [...rows].sort((left, right) => {
    const a = Date.parse(textOf(left.ready_since));
    const b = Date.parse(textOf(right.ready_since));
    const at = Number.isFinite(a) ? a : 0;
    const bt = Number.isFinite(b) ? b : 0;
    return sort === "newest" ? bt - at : at - bt;
  });
}

export function reviewClientOptions(rows: ReviewListRow[]): Array<{ id: string; name: string; count: number }> {
  const map = new Map<string, { id: string; name: string; count: number }>();
  for (const row of rows) {
    const id = textOf(row.client_id);
    if (!id) continue;
    const current = map.get(id);
    if (current) current.count += 1;
    else map.set(id, { id, name: textOf(row.client_name) || "Client", count: 1 });
  }
  return [...map.values()].sort((left, right) => left.name.localeCompare(right.name, "en-GB"));
}

export function reviewPipelineOptions(rows: ReviewListRow[]): Array<{ id: string; name: string; ref: string; count: number }> {
  const map = new Map<string, { id: string; name: string; ref: string; count: number }>();
  let none = 0;
  for (const row of rows) {
    const id = textOf(row.sequence_id);
    if (!id) {
      none += 1;
      continue;
    }
    const current = map.get(id);
    if (current) current.count += 1;
    else map.set(id, { id, name: textOf(row.sequence_name) || "Lead pipeline", ref: textOf(row.sequence_ref), count: 1 });
  }
  const named = [...map.values()].sort((left, right) => left.name.localeCompare(right.name, "en-GB") || left.ref.localeCompare(right.ref, "en-GB"));
  if (none > 0) named.push({ id: REVIEW_PIPELINE_NONE, name: "No lead pipeline", ref: "", count: none });
  return named;
}

export function reviewVerdictOptions(rows: ReviewListRow[]): Array<{ verdict: string; count: number }> {
  const map = new Map<string, number>();
  for (const row of rows) {
    const verdict = textOf(row.qa_verdict);
    if (!verdict) continue;
    map.set(verdict, (map.get(verdict) ?? 0) + 1);
  }
  return [...map.entries()]
    .sort((left, right) => left[0].localeCompare(right[0], "en-GB"))
    .map(([verdict, count]) => ({ verdict, count }));
}
