"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthenticatorPanel } from "@/components/auth/authenticator-panel";
import { mfaMode, safeNextPath } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/client";
import { BrandLogo } from "@/components/brand-logo";
import { Button, Notice } from "@/components/ui";

function MfaScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const nextPath = safeNextPath(params.get("next"));
  const [mode, setMode] = useState<"challenge" | "enroll" | "optional" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const supabase = useMemo(() => createClient(), []);

  useEffect(() => {
    if (!supabase) {
      setError("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY, then rebuild.");
      return;
    }
    let cancelled = false;
    void (async () => {
      const { data: userData } = await supabase.auth.getClaims();
      if (!userData?.claims) {
        router.replace("/login");
        return;
      }
      const { data: level } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (level?.currentLevel === "aal2") {
        router.replace(nextPath ?? "/");
        return;
      }
      const { data: factors, error: factorError } = await supabase.auth.mfa.listFactors();
      if (cancelled) return;
      if (factorError) {
        setError(factorError.message);
        return;
      }
      const hasVerifiedFactor = (factors?.totp ?? []).length > 0;
      setMode(mfaMode({ hasVerifiedFactor, nextPath }));
    })();
    return () => {
      cancelled = true;
    };
  }, [nextPath, router, supabase]);

  return (
    <main className="mx-auto grid min-h-screen max-w-lg place-items-center px-6 py-12">
      <div className="w-full">
        <BrandLogo tone="light" />
        <h1 className="mt-3 font-serif text-4xl">
          {mode === "enroll" ? "Set up your authenticator" : mode === "optional" ? "Authenticator" : "Authenticator code"}
        </h1>
        <p className="mt-2 text-muted">
          {mode === "enroll"
            ? "Staff sign-in needs an authenticator app. Scan the code, then enter the six digits."
            : mode === "optional"
              ? "This account does not need an authenticator to use the seat."
              : "Enter the six-digit code from your authenticator app."}
        </p>
        {error ? <div className="mt-4"><Notice tone="danger">{error}</Notice></div> : null}
        {mode === null && !error ? <p className="mt-6 text-muted">Checking your sign-in…</p> : null}
        {mode === "optional" ? (
          <div className="mt-6">
            <Button type="button" onClick={() => router.replace("/")}>Continue to the seat</Button>
          </div>
        ) : null}
        {mode && mode !== "optional" && supabase ? (
          <AuthenticatorPanel
            supabase={supabase}
            mode={mode}
            onVerified={() => {
              router.replace(nextPath ?? "/");
              router.refresh();
            }}
          />
        ) : null}
        {mode === "enroll" ? (
          <p className="mt-6 text-sm text-muted">
            <button type="button" className="underline" onClick={() => router.replace("/")}>Back to the seat</button>
          </p>
        ) : null}
      </div>
    </main>
  );
}

export default function MfaPage() {
  return (
    <Suspense fallback={<p className="p-8 text-muted">Checking your sign-in…</p>}>
      <MfaScreen />
    </Suspense>
  );
}
