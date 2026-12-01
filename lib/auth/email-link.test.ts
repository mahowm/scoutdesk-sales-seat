import assert from "node:assert/strict";
import test from "node:test";
import { adoptEmailLink, AUTH_CALLBACK_PATH, emailLinkFromUrl, PRODUCTION_AUTH_CALLBACK, unsignedHomeGoesToLogin } from "./email-link";

test("an email link is a PKCE code, a token hash, or an implicit hash", () => {
  assert.deepEqual(emailLinkFromUrl({ search: "?code=abc", hash: "" }), { kind: "pkce", code: "abc" });
  assert.deepEqual(
    emailLinkFromUrl({ search: "?token_hash=hash&type=invite", hash: "" }),
    { kind: "otp", tokenHash: "hash", type: "invite" },
  );
  assert.deepEqual(
    emailLinkFromUrl({ search: "", hash: "#access_token=at&refresh_token=rt&type=invite" }),
    { kind: "implicit", accessToken: "at", refreshToken: "rt" },
  );
  assert.equal(emailLinkFromUrl({ search: "", hash: "" }).kind, "none");
  assert.equal(emailLinkFromUrl({ search: "?token_hash=hash&type=nope", hash: "" }).kind, "none");
  assert.equal(PRODUCTION_AUTH_CALLBACK, "https://app.scoutdesk.co.uk/auth/callback");
  assert.equal(AUTH_CALLBACK_PATH, "/auth/callback");
});

test("a signed-out home with no email link goes to login before any seat query", () => {
  const none = emailLinkFromUrl({ search: "", hash: "" });
  assert.equal(unsignedHomeGoesToLogin({ link: none, hasSession: false }), true);
  assert.equal(unsignedHomeGoesToLogin({ link: none, hasSession: true }), false);
  const code = emailLinkFromUrl({ search: "?code=abc", hash: "" });
  assert.equal(unsignedHomeGoesToLogin({ link: code, hasSession: false }), false);
});

test("invite and magiclink token hashes are both checked with verifyOtp", async () => {
  for (const type of ["invite", "magiclink", "email"] as const) {
    const link = emailLinkFromUrl({ search: `?token_hash=hash&type=${type}` });
    assert.equal(link.kind, "otp");
    if (link.kind !== "otp") continue;
    const seen: string[] = [];
    const ok = await adoptEmailLink({
      exchangeCodeForSession: async () => ({ error: { message: "no" } }),
      verifyOtp: async (args) => {
        seen.push(`${args.type}:${args.token_hash}`);
        return { error: null };
      },
      setSession: async () => ({ error: { message: "no" } }),
      getSession: async () => ({ data: { session: null } }),
    }, link);
    assert.equal(ok, true);
    assert.deepEqual(seen, [`${type}:hash`]);
  }
});

test("a failed link still counts when a session is already there", async () => {
  const calls: string[] = [];
  const pkce = await adoptEmailLink({
    exchangeCodeForSession: async () => { calls.push("exchange"); return { error: null }; },
    verifyOtp: async () => { calls.push("verify"); return { error: null }; },
    setSession: async () => { calls.push("set"); return { error: null }; },
    getSession: async () => ({ data: { session: null } }),
  }, { kind: "pkce", code: "abc" });
  assert.equal(pkce, true);
  assert.deepEqual(calls, ["exchange"]);

  const otp = await adoptEmailLink({
    exchangeCodeForSession: async () => ({ error: { message: "no" } }),
    verifyOtp: async () => ({ error: null }),
    setSession: async () => ({ error: { message: "no" } }),
    getSession: async () => ({ data: { session: null } }),
  }, { kind: "otp", tokenHash: "hash", type: "invite" });
  assert.equal(otp, true);

  const implicit = await adoptEmailLink({
    exchangeCodeForSession: async () => ({ error: { message: "no" } }),
    verifyOtp: async () => ({ error: { message: "no" } }),
    setSession: async () => ({ error: null }),
    getSession: async () => ({ data: { session: null } }),
  }, { kind: "implicit", accessToken: "at", refreshToken: "rt" });
  assert.equal(implicit, true);

  const already = await adoptEmailLink({
    exchangeCodeForSession: async () => ({ error: { message: "expired" } }),
    verifyOtp: async () => ({ error: { message: "expired" } }),
    setSession: async () => ({ error: { message: "expired" } }),
    getSession: async () => ({ data: { session: { access_token: "kept" } } }),
  }, { kind: "pkce", code: "used" });
  assert.equal(already, true);
});

test("the callback page and the site root both finish the email link", async () => {
  const { readFile } = await import("node:fs/promises");
  const callback = await readFile(new URL("../../app/auth/callback/page.tsx", import.meta.url), "utf8");
  const home = await readFile(new URL("../../app/page.tsx", import.meta.url), "utf8");
  for (const source of [callback, home]) {
    assert.match(source, /exchangeCodeForSession/);
    assert.match(source, /verifyOtp/);
    assert.match(source, /setSession/);
    assert.match(source, /emailLinkFromUrl/);
    assert.equal(source.includes("detectSessionInUrl: false"), true);
  }
  const { access } = await import("node:fs/promises");
  await assert.rejects(() => access(new URL("../../app/auth/callback/route.ts", import.meta.url)));
});
