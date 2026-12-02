"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { pathUsingAccessStatus } from "@/lib/auth/access-status";
import { afterRejectedCode, CODE_ALREADY_USED, CODE_BOX_FOOTER, codeStepAfterSend, codeStepMessage, EMAIL_NOT_FOUND, emailCodeError, otpSendFailure, pathAfterEmailCode, RESEND_INVITE_FAILED, resendCooldownSeconds, sendNewCodeLabel, type CodeNote } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/client";
import { BrandLogo } from "@/components/brand-logo";
import { Button, Field, Notice } from "@/components/ui";
import { BRAND_NAME } from "@/lib/brand";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(params.get("error"));
  const [busy, setBusy] = useState(false);
  const [codeSent, setCodeSent] = useState(params.get("step") === "code");
  const [codeNote, setCodeNote] = useState<CodeNote>(params.get("step") === "code" ? "have" : "sent");
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!codeSent || sentAt == null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [codeSent, sentAt]);

  const cooldown = sentAt == null ? 0 : resendCooldownSeconds(sentAt, now);

  function client() {
    const supabase = createClient();
    if (!supabase) {
      setError("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY, then rebuild.");
      return null;
    }
    return supabase;
  }

  async function sendCode() {
    const supabase = client();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    const { error: signInError } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: false },
    });
    if (signInError) {
      const failure = otpSendFailure(signInError);
      if (failure === "invite") {
        const response = await fetch("/api/auth/resend-invite", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: email.trim() }),
        });
        const resent = response.ok;
        const next = codeStepAfterSend({ failure, resendOk: resent });
        setBusy(false);
        if (next === "resent") {
          setCodeNote("resent");
          setCodeSent(true);
          setSentAt(Date.now());
          setError(null);
          return;
        }
        setError(RESEND_INVITE_FAILED);
        return;
      }
      setBusy(false);
      setError(failure === "missing" ? EMAIL_NOT_FOUND : emailCodeError(signInError.message));
      return;
    }
    setBusy(false);
    setCodeNote("sent");
    setCodeSent(true);
    setSentAt(Date.now());
  }

  async function verifyCode(event: React.FormEvent) {
    event.preventDefault();
    const supabase = client();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    const emailAddress = email.trim();
    const token = code.trim();
    const { error: verifyError } = await supabase.auth.verifyOtp({ email: emailAddress, token, type: "email" });
    if (verifyError) {
      const { data } = await supabase.auth.getSession();
      const outcome = afterRejectedCode({ message: verifyError.message, hasSession: Boolean(data.session) });
      if (outcome === "used") {
        setBusy(false);
        setCodeSent(true);
        setError(CODE_ALREADY_USED);
        return;
      }
      if (outcome !== "continue") {
        setBusy(false);
        setError(emailCodeError(verifyError.message));
        return;
      }
    }
    const [{ data: level }, { data: factors }] = await Promise.all([
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      supabase.auth.mfa.listFactors(),
    ]);
    const hasVerifiedFactor = (factors?.totp ?? []).length > 0;
    const fallback = pathAfterEmailCode({ currentLevel: level?.currentLevel, hasVerifiedFactor });
    const next = await pathUsingAccessStatus(supabase, fallback);
    setBusy(false);
    router.replace(next);
    router.refresh();
  }

  return (
    <main className="grid min-h-screen md:grid-cols-2">
      <section className="bg-rail px-8 py-12 text-paper md:px-12">
        <BrandLogo tone="dark" />
        <h1 className="mt-8 font-serif text-5xl leading-tight">{BRAND_NAME}</h1>
        <p className="mt-4 max-w-md text-paper/80">Leads, drafts, and how we find the people you sell to.</p>
      </section>
      <section className="flex items-center px-6 py-12 md:px-12">
        <div className="mx-auto grid w-full max-w-md gap-4">
          <h2 className="font-serif text-3xl">{codeSent ? "Enter your code" : "Sign in"}</h2>
          {error ? <Notice tone="danger">{error}</Notice> : null}
          {codeSent ? (
            <form onSubmit={(event) => void verifyCode(event)} className="grid gap-3">
              <p className="text-sm text-muted">{codeStepMessage(codeNote, email.trim() || "your email")}</p>
              <Field label="Email">
                <input className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required autoComplete="email" />
              </Field>
              <Field label="6-digit code">
                <input
                  className="input tracking-[0.3em]"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  pattern="[0-9]{6}"
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  required
                />
              </Field>
              <p className="text-xs text-muted">{CODE_BOX_FOOTER}</p>
              <Button type="submit" disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Sign in"}</Button>
              <Button type="button" variant="secondary" disabled={busy || cooldown > 0} onClick={() => void sendCode()}>
                {sendNewCodeLabel(cooldown)}
              </Button>
            </form>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void sendCode();
              }}
              className="grid gap-3"
            >
              <Field label="Email">
                <input className="input" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
              </Field>
              <Button type="submit" disabled={busy}>{busy ? "Sending…" : "Send me a code"}</Button>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setCodeNote("have");
                  setCodeSent(true);
                  setError(null);
                }}
              >
                Enter a code I've already received
              </Button>
            </form>
          )}
          <p className="text-sm text-muted">
            New to {BRAND_NAME}?{" "}
            <a className="font-semibold text-copper underline underline-offset-2" href="https://scoutdesk.co.uk/#offer">Get started</a>
          </p>
          <p className="text-xs text-muted">Invited accounts use this same screen.</p>
        </div>
      </section>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<p className="p-8 text-muted">Loading sign in…</p>}>
      <LoginForm />
    </Suspense>
  );
}
