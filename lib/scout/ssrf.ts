export class SsrfError extends Error {
  constructor(message = "That address is not a public website.") {
    super(message);
    this.name = "SsrfError";
  }
}

export type LookupFn = (hostname: string) => Promise<string[]>;

function isIpv4(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

function isIpv6(host: string): boolean {
  return host.includes(":");
}

/** Private, loopback, link-local, and carrier-grade ranges. */
export function isBlockedIp(input: string): boolean {
  let host = input.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (host.startsWith("::ffff:")) host = host.slice(7);
  if (host === "::1" || host === "::" || host === "0.0.0.0") return true;
  if (/^fe[89ab][0-9a-f]:/.test(host)) return true;
  if (/^f[cd][0-9a-f]{2}:/.test(host)) return true;
  if (!isIpv4(host)) return false;
  const parts = host.split(".").map((part) => Number(part));
  if (parts.some((part) => part > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "metadata.google.internal" || host.endsWith(".internal")) return true;
  if (/^\d+$/.test(host)) return true;
  if (isIpv4(host) || isIpv6(host)) return isBlockedIp(host);
  return false;
}

export async function assertPublicUrl(raw: string, lookup: LookupFn): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new SsrfError();
  }
  if (url.username || url.password) throw new SsrfError();
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new SsrfError();
  if (url.port && url.port !== "80" && url.port !== "443") throw new SsrfError();
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isBlockedHost(host)) throw new SsrfError();
  if (isIpv4(host) || isIpv6(host)) return url;
  let addresses: string[] = [];
  try {
    addresses = await lookup(host);
  } catch {
    throw new SsrfError();
  }
  if (addresses.length === 0 || addresses.some((address) => isBlockedIp(address))) throw new SsrfError();
  return url;
}
