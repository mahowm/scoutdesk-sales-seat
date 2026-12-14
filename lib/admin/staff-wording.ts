import { entityLabel, statusLabel, type FilterOption } from "@/lib/admin/company-filter";

/** Staff wording for an engine queue request. Raw connector text stays off the page. */
export function plainQueueRequest(value: string): string | null {
  const text = value.trim();
  const piped = text.match(/custom:\s*(.+?)\s*(?:\.{3}|…)?\s*\|\s*(\S+)\s*$/i);
  if (piped) {
    const name = titleCase(piped[1].replace(/\s*(?:\.{3}|…)\s*$/, "").trim());
    return name ? `Custom source: ${name} (${piped[2]})` : null;
  }
  const bare = text.match(/custom:\s*(.+)$/i);
  if (!bare) return null;
  const name = titleCase(bare[1].trim());
  return name ? `Custom source: ${name}` : null;
}

/** A vault or secret line, without the secret's name. Plain notes are returned as they are. */
export function plainSecretLine(value: string): string {
  const text = value.trim();
  if (!text) return "";
  if (!/vault secret|\bopshand_|\b[a-z0-9]+_(?:app_|api_)?key\b/i.test(text)) return text;
  const label = productFromSecret(text);
  return label ? `Needs the ${label} key adding` : "Needs a key adding";
}

const NO_CH_REASONS: Record<string, string> = {
  public_body: "NHS body or public authority",
  gp_partnership: "GP practice or partnership",
  trading_name: "Trading name or sole trader",
  charity_or_unincorporated: "Charity, club or other unincorporated body",
  confirmed_not_found: "Confirmed not on Companies House",
  joint_venture: "Joint venture or consortium",
  not_found_after_retries: "Not found after repeated searches",
  overseas_entity: "Overseas company",
  unregistered_name: "No match, and the name has no company suffix",
};

/** Plain words for a Companies House no-record reason. Unknown codes stay generic. */
export function noChReasonLabel(code: string | null | undefined): string {
  const key = (code || "").trim().toLowerCase();
  if (!key) return "No Companies House record";
  return NO_CH_REASONS[key] ?? "No Companies House record";
}

const STATUS_WORDS: Record<string, string> = { unknown: "not known", other: "is another status", strike_off_proposed: "is proposed for strike-off" };

const KEPT_REFUSALS: Record<string, string> = {
  no_company: "No company is linked to this lead",
  merged: "This company has been merged into another record",
  insolvency_event: "Left out by the lead pipeline's insolvency check",
  excluded_by_sequence: "Left out by this lead pipeline's own exclusions",
  suppressed: "On the suppression list",
  "blocked:client_exclusion": "On the client's never-contact list",
  "blocked:suppressed": "On the suppression list",
};

/**
 * Plain words for an enrol refusal. Since 0189 the company kind and status only
 * refuse a lead when the lead pipeline's company filter says so:
 * `pipeline_filter:entity_type:<kind>` and `pipeline_filter:company_status:<class>`.
 * `labels` can carry the vocabulary's own names; otherwise the plain names are used.
 */
export function plainEnrolRefusal(
  value: string,
  labels?: { entityTypes?: FilterOption[]; statuses?: FilterOption[] },
): string | null {
  const code = value.trim();
  const filter = code.match(/^pipeline_filter:(entity_type|company_status):([a-z0-9_]+)$/i);
  if (filter) {
    const kind = filter[2].toLowerCase();
    return filter[1].toLowerCase() === "entity_type"
      ? `Left out by the company filter: ${lowerFirst(entityLabel(kind, labels?.entityTypes))}`
      : `Left out by the company filter: status ${STATUS_WORDS[kind] ?? statusLabel(kind, labels?.statuses).toLowerCase()}`;
  }
  return KEPT_REFUSALS[code.toLowerCase()] ?? null;
}

/** A mapped staff sentence, or null when the line is not one of these engine strings. */
export function plainStaffReason(value: string): string | null {
  const queue = plainQueueRequest(value);
  if (queue) return queue;
  const refusal = plainEnrolRefusal(value);
  if (refusal) return refusal;
  const secret = plainSecretLine(value);
  if (secret && secret !== value.trim()) return secret;
  return null;
}

function productFromSecret(text: string): string {
  const token = text.match(/opshand_([a-z0-9]+)/i)?.[1]
    || text.match(/\b([a-z0-9]+)_(?:app_|api_)?key\b/i)?.[1]
    || "";
  if (!token || token === "opshand" || token === "app" || token === "api") return "";
  return token.charAt(0).toUpperCase() + token.slice(1);
}

/** "Sole trader" reads as "sole trader" mid-sentence. Scottish keeps its capital. */
function lowerFirst(value: string): string {
  return /^Scottish\b/.test(value) ? value : value.charAt(0).toLowerCase() + value.slice(1);
}

function titleCase(value: string): string {
  return value.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}
