import { personName } from "@/lib/sequences/model";

const STATUS = /^[a-z][a-z0-9_]{0,39}$/;
const CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type PipelineListFilters = {
  status: string;
  clientId: string;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** The queue tab. An empty or unknown value is Awaiting approval. */
export function queueStatusParam(value: string | null | undefined): string {
  const raw = (value || "").trim();
  if (!raw || raw === "awaiting_approval" || !STATUS.test(raw)) return "awaiting_approval";
  return raw;
}

/** A client filter. Anything that is not an id is all clients. */
export function queueClientParam(value: string | null | undefined): string {
  const raw = (value || "").trim();
  return CLIENT_ID.test(raw) ? raw : "";
}

export function pipelineListFilters(params: { get(name: string): string | null }): PipelineListFilters {
  return {
    status: queueStatusParam(params.get("status")),
    clientId: queueClientParam(params.get("client")),
  };
}

/** Query for the list. The default tab and all clients stay off the address. */
export function queueSearch(filters: PipelineListFilters): string {
  const params = new URLSearchParams();
  if (filters.status && filters.status !== "awaiting_approval") params.set("status", filters.status);
  if (filters.clientId) params.set("client", filters.clientId);
  return params.toString();
}

export function pipelineListHref(filters: PipelineListFilters): string {
  const search = queueSearch(filters);
  return search ? `/admin/lead-pipelines?${search}` : "/admin/lead-pipelines";
}

/** The detail address keeps the list filters, so Back and the link return to the same tab. */
export function pipelineReviewHref(versionId: string, filters: PipelineListFilters): string {
  const search = queueSearch(filters);
  const path = `/admin/lead-pipelines/${encodeURIComponent(versionId)}`;
  return search ? `${path}?${search}` : path;
}

export type PipelineClientView = {
  href: string;
  name: string;
  creator: string | null;
};

/**
 * The owning client on a sequence card. No client id means no link.
 * created_by is the creator's name when the engine sent one.
 */
export function pipelineClientView(sequence: unknown): PipelineClientView | null {
  const row = record(sequence);
  if (!row) return null;
  const id = text(row.client_id);
  if (!id) return null;
  const name = text(row.client_name) || text(row.client_label) || "Client";
  const creator = personName(row.created_by) || null;
  return { href: `/admin/clients/${id}`, name, creator };
}
