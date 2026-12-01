/**
 * How an invite or magic-link email lands.
 * Supabase's default ConfirmationURL verifies on their host, then redirects to the Site URL.
 * A custom template can send token_hash to this app. PKCE sends ?code=. Implicit sends #access_token.
 */

export const AUTH_CALLBACK_PATH = "/auth/callback";

/** The redirect Senior Developer should allow, alongside the Site URL. */
export const PRODUCTION_AUTH_CALLBACK = "https://app.scoutdesk.co.uk/auth/callback";

const OTP_TYPES = new Set(["signup", "invite", "magiclink", "recovery", "email_change", "email", "reauthentication"]);

export type EmailLink =
  | { kind: "pkce"; code: string }
  | { kind: "otp"; tokenHash: string; type: string }
  | { kind: "implicit"; accessToken: string; refreshToken: string }
  | { kind: "none" };

export function emailLinkFromUrl(input: { search?: string | null; hash?: string | null }): EmailLink {
  const search = new URLSearchParams(strip(input.search, "?"));
  const hash = new URLSearchParams(strip(input.hash, "#"));
  const code = search.get("code")?.trim() || "";
  if (code) return { kind: "pkce", code };
  const tokenHash = (search.get("token_hash") || hash.get("token_hash") || "").trim();
  const type = (search.get("type") || hash.get("type") || "").trim().toLowerCase();
  if (tokenHash && OTP_TYPES.has(type)) return { kind: "otp", tokenHash, type };
  const accessToken = hash.get("access_token")?.trim() || "";
  const refreshToken = hash.get("refresh_token")?.trim() || "";
  if (accessToken && refreshToken) return { kind: "implicit", accessToken, refreshToken };
  return { kind: "none" };
}

function strip(value: string | null | undefined, mark: string): string {
  const text = value ?? "";
  return text.startsWith(mark) ? text.slice(1) : text;
}

export type EmailLinkClient = {
  exchangeCodeForSession: (code: string) => Promise<{ error: { message: string } | null }>;
  verifyOtp: (args: { token_hash: string; type: string }) => Promise<{ error: { message: string } | null }>;
  setSession: (args: { access_token: string; refresh_token: string }) => Promise<{ error: { message: string } | null }>;
  getSession: () => Promise<{ data: { session: unknown } }>;
};

/** Finish the email link. If the call fails, a session that is already there still counts. */
/** No email-link tokens and no session: send them to login before any seat query. */
export function unsignedHomeGoesToLogin(input: { link: EmailLink; hasSession: boolean }): boolean {
  return input.link.kind === "none" && !input.hasSession;
}

export async function adoptEmailLink(client: EmailLinkClient, link: EmailLink): Promise<boolean> {
  if (link.kind === "pkce") {
    const { error } = await client.exchangeCodeForSession(link.code);
    if (!error) return true;
  } else if (link.kind === "otp") {
    const { error } = await client.verifyOtp({ token_hash: link.tokenHash, type: link.type });
    if (!error) return true;
  } else if (link.kind === "implicit") {
    const { error } = await client.setSession({ access_token: link.accessToken, refresh_token: link.refreshToken });
    if (!error) return true;
  }
  const { data } = await client.getSession();
  return Boolean(data.session);
}
