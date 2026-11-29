"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button, Field, Notice } from "@/components/ui";

type EnrollState = {
  factorId: string;
  qr: string;
  secret: string;
};

export default function MfaPage() {
  const router = useRouter();
  const [enroll, setEnroll] = useState<EnrollState | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const supabase = createClient();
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
        router.replace("/leads");
        return;
      }
      const { data: factors, error: factorError } = await supabase.auth.mfa.listFactors();
      if (factorError) {
        if (!cancelled) setError(factorError.message);
        return;
      }
      const verified = factors?.totp?.[0];
      if (verified) {
        if (!cancelled) {
          setFactorId(verified.id);
          setReady(true);
        }
        return;
      }
      for (const factor of factors?.all ?? []) {
        if (factor.status !== "verified" && factor.factor_type === "totp") {
          await supabase.auth.mfa.unenroll({ factorId: factor.id });
        }
      }
      const { data, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "ScoutDesk",
      });
      if (enrollError || !data || data.type !== "totp") {
        if (!cancelled) setError(enrollError?.message ?? "Could not start authenticator setup.");
        return;
      }
      if (!cancelled) {
        setEnroll({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
        setFactorId(data.id);
        setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    const supabase = createClient();
    if (!supabase || !factorId) return;
    setBusy(true);
    setError(null);
    const challenge = await supabase.auth.mfa.challenge({ factorId });
    if (challenge.error || !challenge.data) {
      setBusy(false);
      setError(challenge.error?.message ?? "Could not start the authenticator check.");
      return;
    }
    const verified = await supabase.auth.mfa.verify({
      factorId,
      challengeId: challenge.data.id,
      code: code.trim(),
    });
    setBusy(false);
    if (verified.error) {
      setError(verified.error.message);
      return;
    }
    router.replace("/leads");
    router.refresh();
  }

  return (
    <main className="mx-auto grid min-h-screen max-w-lg place-items-center px-6 py-12">
      <div className="w-full">
        <p className="font-serif text-3xl">ScoutDesk</p>
        <h1 className="mt-3 font-serif text-4xl">{enroll ? "Set up your authenticator" : "Authenticator code"}</h1>
        <p className="mt-2 text-muted">
          {enroll
            ? "Scan the code with an authenticator app, then enter the six-digit code. The sales seat stays closed until this is done."
            : "Enter the six-digit code from your authenticator app."}
        </p>
        {!ready && !error ? <p className="mt-6 text-muted">Checking your sign-in…</p> : null}
        {error ? (
          <div className="mt-4">
            <Notice tone="danger">{error}</Notice>
          </div>
        ) : null}
        {enroll ? (
          <div className="mt-6">
            {/* The QR is a data URL from Supabase Auth, not a remote image. */}
            <img src={enroll.qr} alt="Authenticator QR code" className="h-48 w-48 rounded-xl bg-white p-2" />
            <p className="mt-3 text-xs text-muted">If you cannot scan, enter this secret in the app. Keep it in the authenticator, not in a shared note.</p>
            <code className="mt-1 block break-all rounded-lg bg-white px-3 py-2 text-sm">{enroll.secret}</code>
          </div>
        ) : null}
        {ready ? (
          <form onSubmit={(event) => void verify(event)} className="mt-6 grid gap-3">
            <Field label="Six-digit code">
              <input
                className="input"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                required
              />
            </Field>
            <Button type="submit" disabled={busy}>
              {busy ? "Checking…" : "Continue"}
            </Button>
          </form>
        ) : null}
      </div>
    </main>
  );
}
