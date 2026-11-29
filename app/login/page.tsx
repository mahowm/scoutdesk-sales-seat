"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/client";
import { siteOrigin } from "@/lib/supabase/env";
import { Button, Field, Notice } from "@/components/ui";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(params.get("error"));
  const [busy, setBusy] = useState(false);
  const [codeSent, setCodeSent] = useState(false);

  function client() {
    const supabase = createClient();
    if (!supabase) {
      setError("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY, then rebuild.");
      return null;
    }
    return supabase;
  }

  async function sendLink(event: React.FormEvent) {
    event.preventDefault();
    const supabase = client();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const origin = siteOrigin();
    const { error: signInError } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        emailRedirectTo: `${origin}/auth/callback`,
        shouldCreateUser: false,
      },
    });
    setBusy(false);
    if (signInError) {
      setError(signInError.message);
      return;
    }
    setCodeSent(true);
    setMessage("If this email is on the seat, a sign-in link and a code are on their way. The link brings you back here for the authenticator step.");
  }

  async function verifyCode(event: React.FormEvent) {
    event.preventDefault();
    const supabase = client();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    const { error: verifyError } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: code.trim(),
      type: "email",
    });
    setBusy(false);
    if (verifyError) {
      setError(verifyError.message);
      return;
    }
    router.replace("/mfa");
    router.refresh();
  }

  return (
    <main className="grid min-h-screen md:grid-cols-2">
      <section className="bg-rail px-8 py-12 text-paper md:px-12">
        <p className="font-serif text-4xl">ScoutDesk</p>
        <h1 className="mt-8 font-serif text-5xl leading-tight">The sales seat.</h1>
        <p className="mt-4 max-w-md text-paper/80">
          Leads, drafts, and outcomes for your allocation. You send every email and LinkedIn note yourself.
          Sign in with the email on your account, then confirm with an authenticator app.
        </p>
      </section>
      <section className="flex items-center px-6 py-12 md:px-12">
        <div className="mx-auto grid w-full max-w-md gap-4">
          <h2 className="font-serif text-3xl">Sign in</h2>
          {error ? <Notice tone="danger">{error}</Notice> : null}
          {message ? <Notice tone="good">{message}</Notice> : null}
          <form onSubmit={(event) => void sendLink(event)} className="grid gap-3">
            <Field label="Email">
              <input
                className="input"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </Field>
            <Button type="submit" disabled={busy}>
              {busy ? "Sending…" : "Email me a link"}
            </Button>
          </form>
          {codeSent ? (
            <form onSubmit={(event) => void verifyCode(event)} className="grid gap-3 border-t border-line pt-4">
              <Field label="Or enter the code from the email">
                <input
                  className="input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  required
                />
              </Field>
              <Button type="submit" variant="secondary" disabled={busy}>
                Continue with code
              </Button>
            </form>
          ) : null}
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
