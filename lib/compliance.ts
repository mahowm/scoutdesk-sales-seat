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

export function linkedInInputIssue(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length < 5) return "Add a LinkedIn profile link, like https://www.linkedin.com/in/your-name";
  if (!/linkedin\.com\/in\/[^/?#\s]+/i.test(trimmed)) {
    return "Use a LinkedIn profile link, like https://www.linkedin.com/in/your-name";
  }
  return null;
}

export function phoneIssue(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\+?[0-9 ()-]{7,20}$/.test(trimmed)) return "Use a phone number: digits, spaces, and + ( ) -.";
  return null;
}
