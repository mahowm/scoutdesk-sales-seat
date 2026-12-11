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

/** A seq_award_candidates block of no_ch_record:<reason>, or null when it is another block. */
export function plainAwardBlock(value: string): string | null {
  const match = value.trim().match(/^no_ch_record:([a-z0-9_]+)$/i);
  if (!match) return null;
  return `No Companies House record. ${noChReasonLabel(match[1])}.`;
}

/** A mapped staff sentence, or null when the line is not one of these engine strings. */
export function plainStaffReason(value: string): string | null {
  const queue = plainQueueRequest(value);
  if (queue) return queue;
  const award = plainAwardBlock(value);
  if (award) return award;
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

function titleCase(value: string): string {
  return value.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}
