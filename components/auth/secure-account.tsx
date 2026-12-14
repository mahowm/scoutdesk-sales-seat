"use client";

import { useEffect, useMemo, useState } from "react";
import { AuthenticatorPanel } from "@/components/auth/authenticator-panel";
import { YourAuthenticators } from "@/components/auth/your-authenticators";
import { createClient } from "@/lib/supabase/client";
import type { AuthenticatorFactor } from "@/lib/auth/authenticators";
import { Button, Notice } from "@/components/ui";

export function SecureAccountCard() {
  const [status, setStatus] = useState<"checking" | "on" | "off">("checking");
  const [setup, setSetup] = useState(false);
  const [verified, setVerified] = useState<AuthenticatorFactor[]>([]);
  const [allFactors, setAllFactors] = useState<AuthenticatorFactor[]>([]);
  const [level, setLevel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const supabase = useMemo(() => createClient(), []);

  useEffect(() => {
    if (!supabase) return;
    let cancelled = false;
    void (async () => {
      const [factors, assurance] = await Promise.all([
        supabase.auth.mfa.listFactors(),
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      ]);
      if (cancelled) return;
      if (factors.error) {
        setError(factors.error.message);
        setStatus((current) => (current === "checking" ? "off" : current));
        return;
      }
      const totp = factors.data?.totp ?? [];
      setVerified(totp);
      setAllFactors(factors.data?.all ?? []);
      setLevel(assurance.data?.currentLevel ?? null);
      setError(null);
      const on = totp.length > 0;
      setStatus(on ? "on" : "off");
      if (on) setSetup(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, reload]);

  return (
    <section className="card grid gap-3 p-4">
      <h2 className="font-serif text-2xl">Secure your account</h2>
      <p className="text-sm text-muted">An authenticator app is optional. The email code is enough to sign in. If you add one, later sign-ins will ask for it.</p>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {status === "checking" ? <p className="text-sm text-muted">Checking…</p> : null}
      {status === "off" && !setup ? <Button type="button" onClick={() => setSetup(true)}>Set up an authenticator app</Button> : null}
      {setup && status !== "on" && supabase ? (
        <AuthenticatorPanel supabase={supabase} mode="enroll" onVerified={() => setReload((value) => value + 1)} />
      ) : null}
      {status === "on" && supabase ? (
        <YourAuthenticators
          supabase={supabase}
          verified={verified}
          allFactors={allFactors}
          currentLevel={level}
          onChanged={() => setReload((value) => value + 1)}
        />
      ) : null}
    </section>
  );
}
