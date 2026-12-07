"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AuthenticatorPicker } from "@/components/auth/authenticator-picker";
import { Button, Field, Notice } from "@/components/ui";
import { BRAND_NAME } from "@/lib/brand";
import { challengeSelection, unverifiedTotpIds, type AuthenticatorFactor } from "@/lib/auth/authenticators";

type EnrollState = { factorId: string; qr: string; secret: string };

export function AuthenticatorPanel({
  supabase,
  mode,
  onVerified,
}: {
  supabase: SupabaseClient;
  mode: "challenge" | "enroll";
  onVerified: () => void;
}) {
  const [enroll, setEnroll] = useState<EnrollState | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(mode === "challenge");
  const [choices, setChoices] = useState<AuthenticatorFactor[]>([]);

  useEffect(() => {
    if (mode !== "enroll") return;
    let cancelled = false;
    void (async () => {
      const { data: factors, error: factorError } = await supabase.auth.mfa.listFactors();
      if (factorError) {
        if (!cancelled) setError(factorError.message);
        return;
      }
      for (const staleId of unverifiedTotpIds(factors?.all)) {
        await supabase.auth.mfa.unenroll({ factorId: staleId });
      }
      const { data, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: BRAND_NAME,
      });
      if (cancelled) return;
      if (enrollError || !data || data.type !== "totp") {
        setError(enrollError?.message ?? "Could not start authenticator setup.");
        return;
      }
      setEnroll({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
      setFactorId(data.id);
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, supabase]);

  useEffect(() => {
    if (mode !== "challenge") return;
    let cancelled = false;
    void supabase.auth.mfa.listFactors().then(({ data, error: factorError }) => {
      if (cancelled) return;
      if (factorError) {
        setError(factorError.message);
        return;
      }
      const choice = challengeSelection(data?.totp);
      if (!choice.factor) {
        setError("No authenticator is set up on this account.");
        return;
      }
      setChoices(choice.pick ? data?.totp ?? [] : []);
      setFactorId(choice.factor.id);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [mode, supabase]);

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    if (!factorId) return;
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
    onVerified();
  }

  return (
    <div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {enroll ? (
        <div className="mt-4">
          <img src={enroll.qr} alt="Authenticator QR code" className="h-48 w-48 rounded-xl bg-white p-2" />
          <p className="mt-3 text-xs text-muted">Or enter this setup key in your authenticator app.</p>
          <code className="mt-1 block break-all rounded-lg bg-white px-3 py-2 text-sm">{enroll.secret}</code>
        </div>
      ) : null}
      {ready ? (
        <form onSubmit={(event) => void verify(event)} className="mt-4 grid gap-3">
          <AuthenticatorPicker factors={choices} value={factorId ?? ""} onChange={setFactorId} />
          <Field label="Six-digit code">
            <input
              className="input"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              required
            />
          </Field>
          <Button type="submit" disabled={busy || code.length < 6}>
            {busy ? "Checking…" : mode === "enroll" ? "Turn on authenticator" : "Continue"}
          </Button>
        </form>
      ) : !error ? (
        <p className="mt-4 text-sm text-muted">Checking your authenticator…</p>
      ) : null}
    </div>
  );
}
