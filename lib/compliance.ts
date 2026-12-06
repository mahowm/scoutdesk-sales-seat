const OPT_OUT =
  /opt[\s-]?out|unsubscribe|do not contact|don't contact|stop emailing|stop writing|rather i didn't/i;

export const TRANSPARENCY_LINE =
  'I am writing because of publicly available information about your business. If you would rather I did not get in touch, reply with "opt out" and I will stop.';

export function ensureFirstMessageCompliance(body: string): { text: string; appended: boolean } {
  const trimmed = body.trim();
  if (!trimmed) return { text: TRANSPARENCY_LINE, appended: true };
  if (OPT_OUT.test(trimmed)) return { text: trimmed, appended: false };
  return { text: `${trimmed}\n\n${TRANSPARENCY_LINE}`, appended: true };
}

export const LINKEDIN_NOTE_LIMIT = 300;

export const NATURAL_OPT_OUT = "If it's not for you, just say and I won't chase.";

const NATURAL_OPT_OUT_RE =
  /opt[\s-]?out|unsubscribe|do not contact|don't contact|stop emailing|stop writing|rather i didn't|not for you|won['’]t chase|no need to reply|feel free to ignore|just say and i won['’]t/i;

/** LinkedIn connection notes only. Email still uses the formal first-message line. */
export function fitLinkedInConnectNote(body: string): string {
  const trimmed = body.trim();
  if (!trimmed) return NATURAL_OPT_OUT;
  if (NATURAL_OPT_OUT_RE.test(trimmed)) return fitExistingOptOut(trimmed, LINKEDIN_NOTE_LIMIT);
  return appendAndFit(trimmed, NATURAL_OPT_OUT, LINKEDIN_NOTE_LIMIT);
}

function appendAndFit(body: string, ending: string, limit: number): string {
  const budget = limit - ending.length - 2;
  const fitted = trimBodyToBudget(body, budget);
  if (!fitted) return ending.length <= limit ? ending : trimAtWord(ending, limit);
  const note = `${fitted}\n\n${ending}`;
  return note.length <= limit ? note : trimAtWord(note, limit);
}

function fitExistingOptOut(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const ranges = sentenceRanges(text);
  let optIndex = -1;
  for (let i = ranges.length - 1; i >= 0; i -= 1) {
    if (NATURAL_OPT_OUT_RE.test(ranges[i].text)) {
      optIndex = i;
      break;
    }
  }
  if (optIndex < 0) return trimBodyToBudget(text, limit);
  const ending = ranges[optIndex].text.trim();
  const before = text.slice(0, ranges[optIndex].start).trim();
  const budget = limit - ending.length - (before ? 2 : 0);
  const body = budget > 0 ? trimBodyToBudget(before, budget) : "";
  if (!body) return ending.length <= limit ? ending : trimAtWord(ending, limit);
  const combined = `${body}\n\n${ending}`;
  return combined.length <= limit ? combined : trimAtWord(combined, limit);
}

function sentenceRanges(text: string): { start: number; text: string }[] {
  const ranges: { start: number; text: string }[] = [];
  const re = /[^.!?]*[.!?]+(?:\s|$)|[^.!?]+$/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const raw = match[0];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const offset = raw.indexOf(trimmed);
    ranges.push({ start: match.index + offset, text: trimmed });
  }
  return ranges;
}

function trimBodyToBudget(body: string, budget: number): string {
  const clean = body.trim();
  if (budget <= 0) return "";
  if (clean.length <= budget) return clean;
  const ends = [...clean.matchAll(/[.!?](?=\s|$)/g)];
  let best = "";
  for (const match of ends) {
    const slice = clean.slice(0, (match.index ?? 0) + 1).trim();
    if (slice.length <= budget) best = slice;
    else break;
  }
  if (best) return best;
  return trimAtWord(clean, budget);
}

function trimAtWord(text: string, max: number): string {
  const clean = text.trim();
  if (max <= 0) return "";
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max + 1);
  const lastSpace = Math.max(slice.lastIndexOf(" "), slice.lastIndexOf("\n"));
  if (lastSpace <= 0) return "";
  return slice.slice(0, lastSpace).replace(/[\s,;:–—-]+$/u, "").trim();
}

const PLACEHOLDER = /\[[^\]]*(?:BDM|sender)[^\]]*\]/gi;

export function findPlaceholders(text: string): string[] {
  const found = text.match(PLACEHOLDER) ?? [];
  return [...new Set(found.map((item) => item.trim()))];
}

export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function safeLinkedInProfileUrl(value: string | null | undefined): string | null {
  const url = safeHttpUrl(value);
  if (!url) return null;
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") return null;
  const host = parsed.hostname.replace(/^www\./, "");
  if (host !== "linkedin.com" && !host.endsWith(".linkedin.com")) return null;
  if (!parsed.pathname.toLowerCase().includes("/in/")) return null;
  return parsed.toString();
}

export function companiesHouseUrl(number: string | null | undefined): string | null {
  if (!number) return null;
  const trimmed = number.trim().toUpperCase();
  if (!/^(?:\d{8}|[A-Z]{2}\d{6})$/.test(trimmed)) return null;
  return `https://find-and-update.company-information.service.gov.uk/company/${trimmed}`;
}

/** A LinkedIn page address: https://www.linkedin.com/in/… or /company/…. Tracking query is removed. */
export function normaliseLinkedInPage(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed.replace(/^\/\//, "")}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.replace(/^www\./i, "").toLowerCase();
  if (host !== "linkedin.com") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const kind = parts[0].toLowerCase();
  if (kind !== "in" && kind !== "company") return null;
  const slug = decodeURIComponent(parts[1]);
  if (!slug || !/^[\w%-]+$/u.test(slug)) return null;
  return `https://www.linkedin.com/${kind}/${slug}`;
}

export function linkedInInputIssue(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (normaliseLinkedInPage(trimmed) == null) {
    return "Use a LinkedIn profile link, like https://www.linkedin.com/in/your-name or https://www.linkedin.com/company/your-company";
  }
  return null;
}

export function profileRequiredIssues(input: { display_name: string; job_title: string; area_covered: string }): Record<string, string> {
  const issues: Record<string, string> = {};
  if (input.display_name.trim().length < 2) issues.display_name = "Add your name.";
  if (input.job_title.trim().length < 2) issues.job_title = "Add your job title.";
  return issues;
}

export function phoneIssue(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\+?[0-9 ()-]{7,20}$/.test(trimmed)) return "Use a phone number: digits, spaces, and + ( ) -.";
  return null;
}
