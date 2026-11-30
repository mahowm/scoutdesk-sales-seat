import { type EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { pathUsingAccessStatus } from "@/lib/auth/access-status";
import { pathAfterEmailCode } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type");
  const supabase = await createClient();
  const login = new URL("/login", url.origin);

  if (!supabase) {
    login.searchParams.set("error", "Supabase is not configured.");
    return NextResponse.redirect(login);
  }

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(await signedInPath(supabase), url.origin));
    login.searchParams.set("error", "That sign-in link has expired. Request another one.");
    login.searchParams.set("step", "code");
    return NextResponse.redirect(login);
  }

  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: type as EmailOtpType,
    });
    if (!error) return NextResponse.redirect(new URL(await signedInPath(supabase), url.origin));
    login.searchParams.set("error", "That sign-in link has expired. Request another one.");
    login.searchParams.set("step", "code");
    return NextResponse.redirect(login);
  }

  login.searchParams.set("error", "The sign-in link was incomplete. Request another one.");
  login.searchParams.set("step", "code");
  return NextResponse.redirect(login);
}

async function signedInPath(supabase: NonNullable<Awaited<ReturnType<typeof createClient>>>) {
  const [{ data: level }, { data: factors }] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ]);
  const fallback = pathAfterEmailCode({
    currentLevel: level?.currentLevel,
    hasVerifiedFactor: (factors?.totp ?? []).length > 0,
  });
  return pathUsingAccessStatus(supabase, fallback);
}
