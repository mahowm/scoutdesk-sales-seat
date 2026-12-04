import { reviewFilterHref } from "@/lib/admin/review-filter";
import { londonDate } from "@/lib/format";

/** First of the London month, as YYYY-MM-DD, for the spend and leads date filters. */
export function londonMonthStart(now = new Date()): string {
  return `${londonDate(now).slice(0, 7)}-01`;
}

export type OverviewMetric =
  | "leads_today"
  | "leads_month"
  | "awaiting_signoff"
  | "approved_unpublished"
  | "company_checks"
  | "spend_today"
  | "spend_month"
  | "clients"
  | "sequences";

/**
 * Where an overview card goes. Null means no existing page matches, so the
 * card stays plain text.
 */
export function overviewMetricHref(metric: OverviewMetric, now = new Date()): string {
  const today = londonDate(now);
  const month = londonMonthStart(now);
  switch (metric) {
    case "leads_today":
      return `/admin/leads?from=${today}&to=${today}`;
    case "leads_month":
      return `/admin/leads?from=${month}&to=${today}`;
    case "awaiting_signoff":
      return reviewFilterHref("awaiting_signoff");
    case "approved_unpublished":
      return reviewFilterHref("approved_unpublished");
    case "company_checks":
      return "/admin/company-checks";
    case "spend_today":
      return `/admin/spend?from=${today}&to=${today}`;
    case "spend_month":
      return `/admin/spend?from=${month}&to=${today}`;
    case "clients":
      return "/admin/clients";
    case "sequences":
      return "/admin/lead-pipelines";
  }
}

/** The leads list already filters on a comma-separated state list. */
export function leadStateHref(state: string): string | null {
  const key = state.trim();
  if (!/^[a-z0-9_]+$/.test(key)) return null;
  return `/admin/leads?states=${encodeURIComponent(key)}`;
}

/**
 * Connections is the page that shows agent failures, provider health and
 * cron failures. Work-item and stage-token failures have no page.
 */
export function failureHref(key: string): string | null {
  switch (key) {
    case "agent_runs_failed":
      return "/admin/connections#agents";
    case "provider_jobs_failed":
      return "/admin/connections#providers";
    case "cron_runs_failed":
      return "/admin/connections#cron";
    default:
      return null;
  }
}
