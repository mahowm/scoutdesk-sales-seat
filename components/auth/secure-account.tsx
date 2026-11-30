"use client";

import { useEffect, useMemo, useState } from "react";
import { AuthenticatorPanel } from "@/components/auth/authenticator-panel";
import { createClient } from "@/lib/supabase/client";
import { Button, Notice } from "@/components/ui";

export function SecureAccountCard() {
  const [state, setState] = useState<"checking" | "on" | "off" | "setup">("checking");
  const [error, setError] = useState<string | null>(null);
  const supabase = useMemo(() => createClient(), []);

  useEffect(() => {
    if (!supabase) return;
    let cancelled = false;
    void supabase.auth.mfa.listFactors().then(({ data, error: factorError }) => {
      if (cancelled) return;
      if (factorError) {
        setError(factorError.message);
        setState("off");
        return;
      }
      setState((data?.totp ?? []).length > 0 ? "on" : "off");
    });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  return (
    <section className="card grid gap-3 p-4">
      <h2 className="font-serif text-2xl">Secure your account</h2>
      <p className="text-sm text-muted">An authenticator app is optional. The email code is enough to sign in. If you add one, later sign-ins will ask for it.</p>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {state === "checking" ? <p className="text-sm text-muted">Checking…</p> : null}
      {state === "on" ? <Notice tone="good">Your authenticator app is on.</Notice> : null}
      {state === "off" ? <Button type="button" onClick={() => setState("setup")}>Set up an authenticator app</Button> : null}
      {state === "setup" && supabase ? (
        <AuthenticatorPanel supabase={supabase} mode="enroll" onVerified={() => setState("on")} />
      ) : null}
    </section>
  );
}
