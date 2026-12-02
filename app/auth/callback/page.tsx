"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { EmailOtpType } from "@supabase/supabase-js";
import { pathUsingAccessStatus } from "@/lib/auth/access-status";
import { adoptEmailLink, emailLinkFromUrl } from "@/lib/auth/email-link";
import { CODE_ALREADY_USED, pathAfterEmailCode } from "@/lib/auth/guard";
import { BRAND_NAME } from "@/lib/brand";
import { createClient } from "@/lib/supabase/client";
import { LoadingScreen } from "@/components/ui";

export default function AuthCallbackPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const link = emailLinkFromUrl({ search: window.location.search, hash: window.location.hash });
    const supabase = createClient({ detectSessionInUrl: false });
    if (!supabase) {
      setError("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY, then rebuild.");
      return;
    }
    let cancelled = false;
    void (async () => {
      const ok = await adoptEmailLink({
        exchangeCodeForSession: (code) => supabase.auth.exchangeCodeForSession(code),
        verifyOtp: (args) => supabase.auth.verifyOtp({ token_hash: args.token_hash, type: args.type as EmailOtpType }),
        setSession: (args) => supabase.auth.setSession(args),
        getSession: async () => {
          const { data } = await supabase.auth.getSession();
          return { data: { session: data.session } };
        },
      }, link);
      if (cancelled) return;
      if (link.kind !== "none") window.history.replaceState(null, "", window.location.pathname);
      if (!ok) {
        const message = link.kind === "none"
          ? "The sign-in link was incomplete. Request another one."
          : CODE_ALREADY_USED;
        router.replace(`/login?step=code&error=${encodeURIComponent(message)}`);
        return;
      }
      const [{ data: level }, { data: factors }] = await Promise.all([
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        supabase.auth.mfa.listFactors(),
      ]);
      const fallback = pathAfterEmailCode({
        currentLevel: level?.currentLevel,
        hasVerifiedFactor: (factors?.totp ?? []).length > 0,
      });
      const next = await pathUsingAccessStatus(supabase, fallback);
      if (cancelled) return;
      router.replace(next);
      router.refresh();
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <main className="mx-auto max-w-lg px-6 py-20">
        <h1 className="font-serif text-3xl">{BRAND_NAME} could not open</h1>
        <p className="mt-3 text-muted">{error}</p>
      </main>
    );
  }
  return <LoadingScreen label="Signing you in…" />;
}
