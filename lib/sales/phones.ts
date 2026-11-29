/**
 * Phone rows on a lead. A company switchboard is stored on the top-ranked
 * contact and flagged (type/kind/is_switchboard). It is an office number.
 * A number is shown only when it is TPS/CTPS clear and callable. Anything
 * registered, unchecked, expired, or masked stays out of the screen.
 */

export type PhoneContact = {
  phone?: unknown;
  phones?: unknown;
  phone_status?: string | null;
  phone_type?: string | null;
  phone_kind?: string | null;
  is_switchboard?: boolean | null;
  opted_out?: boolean | null;
  locked?: boolean | null;
};

export type PhoneLead = {
  locked?: boolean | null;
  contacts?: PhoneContact[] | null;
  company_card?: unknown;
  pack?: unknown;
};

const SWITCHBOARD = /switchboard/;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function isSwitchboardFlag(value: unknown): boolean {
  if (value === true) return true;
  const label = text(value)?.toLowerCase();
  return Boolean(label && SWITCHBOARD.test(label));
}

function rowIsSwitchboard(row: Record<string, unknown>, inherited = false): boolean {
  if (inherited) return true;
  if (row.is_switchboard === true || row.switchboard === true) return true;
  for (const key of ["type", "kind", "phone_type", "line_type", "role", "verification_status", "claim_type"]) {
    if (isSwitchboardFlag(row[key])) return true;
  }
  return false;
}

/** A real diallable number. Masked and withheld placeholders are refused. */
export function diallableNumber(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  if (/withheld|not_checked|unchecked|masked|\*/i.test(raw)) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7) return null;
  return raw;
}

function markBlocks(value: unknown): boolean {
  const label = text(value)?.toLowerCase();
  if (!label || label === "clear") return false;
  return /listed|not_checked|unchecked|expired|error|withheld|suppressed|opted|tps|ctps|none/.test(label);
}

function markClears(value: unknown): boolean {
  return text(value)?.toLowerCase() === "clear";
}

/**
 * The row itself must say the screen is clear. A contact-level "clear" is not
 * copied onto an object that has no screen of its own. callable:false hides it.
 * When callable is omitted, a clear screen is enough: that is how the sales
 * API marks a number it is willing to show.
 */
function clearedAndCallable(row: Record<string, unknown>): boolean {
  const marks = [row.tps_ctps_status, row.tps_status, row.phone_status, row.screen, row.screening, row.status];
  const callable = row.callable ?? row.is_callable ?? row.phone_callable;
  if (callable === false) return false;
  if (marks.some(markBlocks) && !marks.some(markClears)) return false;
  return marks.some(markClears);
}

type Classified = { number: string; switchboard: boolean };

function classifyRow(row: Record<string, unknown>, inheritedSwitchboard: boolean): Classified | null {
  const number = diallableNumber(row.value ?? row.number ?? row.e164 ?? (typeof row.phone === "string" ? row.phone : null));
  if (!number) return null;
  if (!clearedAndCallable(row)) return null;
  return { number, switchboard: rowIsSwitchboard(row, inheritedSwitchboard) };
}

function rowsFromUnknown(value: unknown, inheritedStatus: string | null, inheritedSwitchboard: boolean): Classified[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => rowsFromUnknown(item, inheritedStatus, inheritedSwitchboard));
  }
  const record = asRecord(value);
  if (record) {
    const nested = record.phones ?? record.phone_rows;
    const own = classifyRow(record, inheritedSwitchboard);
    const children = nested ? rowsFromUnknown(nested, null, inheritedSwitchboard || rowIsSwitchboard(record)) : [];
    return [...(own ? [own] : []), ...children];
  }
  const number = diallableNumber(value);
  if (!number) return [];
  const synthetic: Record<string, unknown> = { value: number, phone_status: inheritedStatus };
  const classified = classifyRow(synthetic, inheritedSwitchboard);
  return classified ? [classified] : [];
}

function contactSwitchboard(contact: PhoneContact): boolean {
  return Boolean(contact.is_switchboard) || isSwitchboardFlag(contact.phone_type) || isSwitchboardFlag(contact.phone_kind);
}

export function classifyContactPhones(contact: PhoneContact): Classified[] {
  if (contact.opted_out || contact.locked) return [];
  const inherited = contact.phone_status ?? null;
  const flagged = contactSwitchboard(contact);
  const fromList = rowsFromUnknown(contact.phones, null, false);
  const fromOne = rowsFromUnknown(contact.phone, inherited, flagged);
  const seen = new Set<string>();
  const out: Classified[] = [];
  for (const row of [...fromList, ...fromOne]) {
    const key = row.number.replace(/\D/g, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

export function directLine(contact: PhoneContact): string | null {
  return classifyContactPhones(contact).find((row) => !row.switchboard)?.number ?? null;
}

export function contactSwitchboards(contact: PhoneContact): string[] {
  return classifyContactPhones(contact).filter((row) => row.switchboard).map((row) => row.number);
}

function extraSwitchboards(value: unknown): string[] {
  const record = asRecord(value);
  if (!record) return [];
  const flagged = [record.company_switchboard, record.switchboard].flatMap((item) => rowsFromUnknown(item, null, true));
  const listed = [record.phones, record.phone].flatMap((item) => rowsFromUnknown(item, null, false));
  return [...flagged, ...listed.filter((row) => row.switchboard)].map((row) => row.number);
}

export function officeSwitchboards(lead: PhoneLead): string[] {
  if (lead.locked) return [];
  const numbers = [
    ...(lead.contacts ?? []).flatMap((contact) => contactSwitchboards(contact)),
    ...extraSwitchboards(lead.company_card),
    ...extraSwitchboards(lead.pack),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const number of numbers) {
    const key = number.replace(/\D/g, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(number);
  }
  return out;
}

export type HandsetLabel = {
  label: "Mobile" | "Office switchboard";
  text: string;
};

function phoneEntries(contact: PhoneContact): { row: Record<string, unknown>; inheritSwitch: boolean }[] {
  const entries: { row: Record<string, unknown>; inheritSwitch: boolean }[] = [];
  const inherited = contactSwitchboard(contact);
  if (Array.isArray(contact.phones)) {
    for (const item of contact.phones) {
      const row = asRecord(item);
      if (row) entries.push({ row, inheritSwitch: false });
      else if (typeof item === "string") entries.push({ row: { value: item }, inheritSwitch: false });
    }
  }
  if (contact.phone && typeof contact.phone === "object") {
    const row = asRecord(contact.phone);
    if (row) entries.push({ row, inheritSwitch: inherited });
  } else if (typeof contact.phone === "string") {
    entries.push({ row: { value: contact.phone, phone_status: contact.phone_status }, inheritSwitch: inherited });
  }
  return entries;
}

function isLandline(row: Record<string, unknown>): boolean {
  const kind = ["kind", "type", "phone_type", "line_type"].map((key) => text(row[key]) ?? "").join(" ").toLowerCase();
  return /landline|fixed/.test(kind) && !/mobile|cell/.test(kind);
}

/** Callable mobiles and office switchboards, with withheld numbers replaced by the word Withheld. */
export function labelledHandsets(contact: PhoneContact): HandsetLabel[] {
  if (contact.locked || contact.opted_out) return [];
  const seen = new Set<string>();
  const out: HandsetLabel[] = [];
  for (const entry of phoneEntries(contact)) {
    const switchboard = rowIsSwitchboard(entry.row, entry.inheritSwitch);
    if (!switchboard && isLandline(entry.row)) continue;
    const withheld = entry.row.value_withheld === true;
    const number = withheld ? null : diallableNumber(entry.row.value ?? entry.row.number ?? entry.row.e164);
    const label: HandsetLabel["label"] = switchboard ? "Office switchboard" : "Mobile";
    let textValue: string | null = null;
    if (withheld) textValue = "Withheld";
    else if (number && clearedAndCallable(entry.row)) textValue = number;
    if (!textValue) continue;
    const key = `${label}|${textValue}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label, text: textValue });
  }
  return out;
}

export function directLineNote(contact: PhoneContact): string | null {
  if (directLine(contact)) return null;
  if (contact.opted_out) return "Opted out. No number is shown.";
  if (contactSwitchboards(contact).length > 0) {
    return "No direct line. The office switchboard is with the company.";
  }
  if (contact.phone_status === "tps_expired") return "The TPS/CTPS screen has expired, so no number is shown.";
  if (contact.phone_status === "tps" || contact.phone_status === "ctps" || contact.phone_status === "listed" || contact.phone_status === "listed_tps" || contact.phone_status === "listed_ctps") {
    return "Registered with TPS/CTPS, so no number is shown.";
  }
  return "No direct line to show.";
}
