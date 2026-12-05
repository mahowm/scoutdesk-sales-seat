import { lookup } from "node:dns/promises";
import { signalWithTimeout } from "@/lib/scout/abort";
import { assertPublicUrl, type LookupFn } from "@/lib/scout/ssrf";

export const WEBSITE_MAX_BYTES = 2 * 1024 * 1024;
export const WEBSITE_MAX_CHARS = 20_000;
const WEBSITE_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

export function htmlToText(html: string, maxChars = WEBSITE_MAX_CHARS): string {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, maxChars);
}

async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    return text.slice(0, maxBytes);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    const room = maxBytes - total;
    chunks.push(value.byteLength > room ? value.slice(0, room) : value);
    total += Math.min(value.byteLength, room);
    if (value.byteLength > room) {
      await reader.cancel();
      break;
    }
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(joined);
}

export async function publicLookup(hostname: string): Promise<string[]> {
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map((item) => item.address);
}

/** A URL typed in chat, including a bare domain on a short reply. */
export function mentionedWebsite(text: string): string {
  const explicit = text.match(/https?:\/\/[^\s)]+/i);
  if (explicit) return explicit[0].replace(/[.,]$/, "");
  if (text.trim().length > 80) return "";
  const bare = text.match(/\b(?:www\.)?(?:[a-z0-9-]+\.)+[a-z]{2,}\b/i);
  if (!bare) return "";
  return `https://${bare[0]}`;
}

/** Up to two same-site pages that explain the business, taken from the homepage links. */
export function keyPageUrls(html: string, pageUrl: string, limit = 2): string[] {
  let base: URL;
  try {
    base = new URL(pageUrl);
  } catch {
    return [];
  }
  const found: { url: string; score: number }[] = [];
  for (const match of html.matchAll(/href=["']([^"'#]+)["']/gi)) {
    let url: URL;
    try {
      url = new URL(match[1], base);
    } catch {
      continue;
    }
    if (url.host !== base.host || (url.protocol !== "https:" && url.protocol !== "http:")) continue;
    const path = url.pathname.toLowerCase();
    const score = /about/.test(path) ? 3 : /service|what-we-do|solutions/.test(path) ? 2 : /contact/.test(path) ? 1 : 0;
    if (!score || path === "/") continue;
    found.push({ url: `${url.origin}${url.pathname}`, score });
  }
  const seen = new Set<string>();
  return found
    .sort((a, b) => b.score - a.score)
    .filter((item) => (seen.has(item.url) ? false : seen.add(item.url)))
    .slice(0, limit)
    .map((item) => item.url);
}

export function websiteSummary(host: string, pages: { url: string; text: string }[]): string {
  const notes = pages.filter((page) => page.text.trim()).map((page) => {
    let path = "/";
    try {
      path = new URL(page.url).pathname || "/";
    } catch {
      path = "/";
    }
    const sentences = page.text.split(/(?<=[.!?])\s+/).slice(0, 3).join(" ");
    return `${path}: ${sentences.slice(0, 400)}`;
  });
  return [`Website ${host}`, ...notes].join("\n").slice(0, 2500);
}

type PublicPage = { url: string; html: string; text: string };

async function fetchPublicPage(rawUrl: string, lookupFn: LookupFn, signal: AbortSignal): Promise<PublicPage> {
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const checked = await assertPublicUrl(current, lookupFn);
    const url = checked.toString();
    const response = await fetch(url, {
      redirect: "manual",
      signal,
      headers: { "User-Agent": "ScoutDesk/1.0", Accept: "text/html,text/plain;q=0.9,*/*;q=0.1" },
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || hop === MAX_REDIRECTS) return { url, html: "", text: "" };
      current = new URL(location, url).toString();
      continue;
    }
    if (!response.ok) return { url, html: "", text: "" };
    const type = response.headers.get("content-type") || "";
    if (type && !/text\/html|text\/plain|application\/xhtml/i.test(type)) return { url, html: "", text: "" };
    const html = await readCapped(response, WEBSITE_MAX_BYTES);
    return { url, html, text: htmlToText(html) };
  }
  return { url: rawUrl, html: "", text: "" };
}

function withScheme(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/**
 * Scout reads sales.scout_get_context → client.website. The profile form stores
 * the same address on sales.get_my_profile → memberships[].client_website via
 * upsert_my_profile p_website. Use the context value, then the membership.
 */
export function recordedClientWebsite(input: {
  context: unknown;
  memberships?: Array<{ client_id?: string | null; client_website?: string | null }>;
  clientId?: string;
}): string {
  const root = input.context && typeof input.context === "object" ? input.context as { client?: unknown } : null;
  const client = root?.client && typeof root.client === "object" ? root.client as { website?: unknown } : null;
  const fromContext = typeof client?.website === "string" ? client.website.trim() : "";
  const rows = input.memberships ?? [];
  const match = rows.find((item) => input.clientId && item.client_id === input.clientId && item.client_website?.trim())
    || rows.find((item) => item.client_website?.trim());
  return withScheme(fromContext || match?.client_website || "");
}

/** Put a profile website onto the context Scout's prompt already reads. */
export function contextWithWebsite(context: unknown, website: string): unknown {
  if (!website) return context;
  const root = context && typeof context === "object" && !Array.isArray(context) ? { ...(context as Record<string, unknown>) } : {};
  const client = root.client && typeof root.client === "object" && !Array.isArray(root.client)
    ? { ...(root.client as Record<string, unknown>) }
    : {};
  if (typeof client.website === "string" && client.website.trim()) return context ?? root;
  client.website = website;
  root.client = client;
  return root;
}

/** Keep a brief from this session. Never fall back to "no website" once a site is known. */
export function chooseWebsiteBrief(input: {
  stored: { url: string; brief: string } | null;
  site: string;
  given: boolean;
  fetched: string;
}): string {
  const sameStored = Boolean(input.stored && input.site && input.stored.url.replace(/\/$/, "") === input.site.replace(/\/$/, "") && !input.given);
  if (sameStored && input.stored) return input.stored.brief;
  if (input.fetched) return input.fetched;
  if (input.stored?.brief) return input.stored.brief;
  if (input.site || input.stored) {
    return `Website ${input.site || input.stored?.url} is already in this session. Do not ask for it again and do not say you have no notes from it.`;
  }
  return "No website on file. Your first question must ask for their website address, and only that.";
}

/** Homepage plus up to two key pages, as a short brief for Scout. */
export async function readClientWebsite(rawUrl: string, lookupFn: LookupFn = publicLookup, extraPages = 2, parent?: AbortSignal, timeoutMs = 12_000): Promise<string> {
  const signal = signalWithTimeout(parent, timeoutMs);
  const home = await fetchPublicPage(rawUrl, lookupFn, signal);
  if (!home.text) return "";
  const pages = [home];
  for (const extra of keyPageUrls(home.html, home.url, extraPages).slice(0, 29)) {
    try {
      const page = await fetchPublicPage(extra, lookupFn, signal);
      if (page.text) pages.push(page);
    } catch {
      break;
    }
  }
  let host = rawUrl;
  try {
    host = new URL(home.url).host;
  } catch {
    host = rawUrl;
  }
  return websiteSummary(host, pages);
}

/** Fetch a public http(s) page and return plain text, capped at about 20k characters. */
export async function readPublicWebsite(rawUrl: string, lookupFn: LookupFn = publicLookup): Promise<string> {
  const deadline = AbortSignal.timeout(WEBSITE_TIMEOUT_MS);
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const url = await assertPublicUrl(current, lookupFn);
    const response = await fetch(url, {
      redirect: "manual",
      signal: deadline,
      headers: { "User-Agent": "ScoutDesk/1.0", Accept: "text/html,text/plain;q=0.9,*/*;q=0.1" },
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || hop === MAX_REDIRECTS) return "";
      current = new URL(location, url).toString();
      continue;
    }
    if (!response.ok) return "";
    const type = response.headers.get("content-type") || "";
    if (type && !/text\/html|text\/plain|application\/xhtml/i.test(type)) return "";
    const raw = await readCapped(response, WEBSITE_MAX_BYTES);
    return htmlToText(raw);
  }
  return "";
}
