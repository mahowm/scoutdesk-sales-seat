import { RESEND_INVITE_FAILED } from "@/lib/auth/guard";

export type ResendForward = "ok" | "unset" | "failed";

/** The engine rejects anything larger than this. */
export const RESEND_BODY_MAX_BYTES = 4096;

const HOUR_MS = 60 * 60 * 1000;
const GAP_MS = 60 * 1000;
const EMAILS_PER_HOUR = 3;
const IPS_PER_HOUR = 20;

export type InviteHits = Map<string, number[]>;

/**
 * The public origin the engine will accept.
 * Prefer the configured site URL, then the browser's origin, then the request host.
 */
export function resendInviteOrigin(input: {
  siteUrl?: string | null;
  origin?: string | null;
  forwardedHost?: string | null;
  host?: string | null;
  proto?: string | null;
}): string {
  const configured = httpOrigin(input.siteUrl);
  if (configured && !isLoopback(configured)) return configured;
  const fromBrowser = httpOrigin(input.origin);
  if (fromBrowser) return fromBrowser;
  const host = (input.forwardedHost || input.host || "").split(",")[0].trim();
  if (!host) return configured;
  const proto = (input.proto || "https").split(",")[0].trim() || "https";
  return httpOrigin(`${proto}://${host}`) || configured;
}

function httpOrigin(value: string | null | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) return "";
  try {
    const url = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.origin;
  } catch {
    return "";
  }
}

function isLoopback(origin: string): boolean {
  try {
    const host = new URL(origin).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

/**
 * Forwards {"email"} to the engine. No auth header and no Turnstile.
 * The engine checks Origin, so the call sends the app's public origin.
 */
export async function forwardResendInvite(input: {
  email: string;
  url?: string;
  origin?: string;
  fetchImpl?: typeof fetch;
}): Promise<ResendForward> {
  const url = input.url?.trim();
  if (!url) return "unset";
  const origin = input.origin?.trim();
  if (!origin) return "failed";
  const body = JSON.stringify({ email: input.email });
  if (Buffer.byteLength(body) > RESEND_BODY_MAX_BYTES) return "failed";
  try {
    const response = await (input.fetchImpl ?? fetch)(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return "failed";
    const payload = await response.json() as { ok?: unknown };
    return payload?.ok === true ? "ok" : "failed";
  } catch {
    return "failed";
  }
}

export function resendInviteResponse(input: { limited: boolean; forward: ResendForward }): { status: number; body: { ok?: true; error?: string } } {
  if (input.limited) return { status: 429, body: { error: RESEND_INVITE_FAILED } };
  if (input.forward === "unset" || input.forward === "failed") return { status: 503, body: { error: RESEND_INVITE_FAILED } };
  return { status: 200, body: { ok: true } };
}

/** 3 an hour per email, 1 per 60 seconds, 20 an hour per IP. In-memory, so the engine remains the real cap. */
export function takeInviteResend(input: {
  email: string;
  ip: string;
  now?: number;
  emailHits?: InviteHits;
  ipHits?: InviteHits;
}): boolean {
  const now = input.now ?? Date.now();
  const emailHits = input.emailHits ?? sharedEmailHits;
  const ipHits = input.ipHits ?? sharedIpHits;
  const email = input.email.trim().toLowerCase();
  const ip = input.ip.trim() || "unknown";
  const emails = (emailHits.get(email) ?? []).filter((stamp) => now - stamp < HOUR_MS);
  const ips = (ipHits.get(ip) ?? []).filter((stamp) => now - stamp < HOUR_MS);
  const last = emails[emails.length - 1] ?? 0;
  if (now - last < GAP_MS || emails.length >= EMAILS_PER_HOUR || ips.length >= IPS_PER_HOUR) {
    emailHits.set(email, emails);
    ipHits.set(ip, ips);
    return false;
  }
  emails.push(now);
  ips.push(now);
  emailHits.set(email, emails);
  ipHits.set(ip, ips);
  return true;
}

const sharedEmailHits: InviteHits = new Map();
const sharedIpHits: InviteHits = new Map();

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") || request.headers.get("x-nf-client-connection-ip") || "";
  return forwarded.split(",")[0].trim() || "unknown";
}
