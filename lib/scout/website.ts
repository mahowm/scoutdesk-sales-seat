import { lookup } from "node:dns/promises";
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
