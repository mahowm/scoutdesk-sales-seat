"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { phoneIssue } from "@/lib/compliance";
import { readMyAccess, setSignupProfile } from "@/lib/signup/api";
import { routeForNextStep } from "@/lib/signup/flow";
import { createClient } from "@/lib/supabase/client";
import { BrandLogo } from "@/components/brand-logo";
import { Button, Field, Notice } from "@/components/ui";

export default function SignupProfilePage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [jobTitle, setJobTitle] = useState("");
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
    void readMyAccess(supabase)
      .then((status) => {
        if (cancelled) return;
        const route = routeForNextStep(status?.next_step);
        if (status?.next_step && status.next_step !== "set_up_profile" && route) {
          router.replace(route);
          return;
        }
        if (status?.next_step === "open_desk" || !status?.next_step) {
          if (status?.next_step === "open_desk") router.replace("/");
        }
        setName(status?.profile.display_name ?? "");
        setPhone(status?.profile.phone ?? "");
        setJobTitle(status?.profile.job_title ?? "");
        setReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not open profile setup.");
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2) {
      setError("Name must be 2 to 80 characters.");
      return;
    }
    const phoneProblem = phoneIssue(phone);
    if (phoneProblem) {
      setError(phoneProblem);
      return;
    }
    if (jobTitle.trim() && (jobTitle.trim().length < 2 || jobTitle.trim().length > 80)) {
      setError("Job title must be 2 to 80 characters.");
      return;
    }
    const supabase = createClient();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    try {
      const result = await setSignupProfile(supabase, { displayName: name, phone, jobTitle });
      if (result.available === false) {
        setError("Profile setup is not available yet.");
        return;
      }
      if (result.applied === false) {
        setError(typeof result.error === "string" ? result.error : "The profile was not saved.");
        return;
      }
      const status = await readMyAccess(supabase);
      router.replace(routeForNextStep(status?.next_step) ?? "/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The profile was not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto grid min-h-screen max-w-lg place-items-center px-6 py-12">
      <div className="w-full">
        <BrandLogo tone="light" />
        <h1 className="mt-6 font-serif text-4xl">Your profile</h1>
        <p className="mt-2 text-muted">Name, phone and job title. You can add the rest later.</p>
        {error ? <div className="mt-4"><Notice tone="danger">{error}</Notice></div> : null}
        {!ready && !error ? <p className="mt-6 text-muted">Loading…</p> : null}
        {ready ? (
          <form onSubmit={(event) => void submit(event)} className="mt-6 grid gap-4">
            <Field label="Name">
              <input className="input" value={name} onChange={(event) => setName(event.target.value)} required autoComplete="name" />
            </Field>
            <Field label="Phone">
              <input className="input" value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" />
            </Field>
            <Field label="Job title">
              <input className="input" value={jobTitle} onChange={(event) => setJobTitle(event.target.value)} autoComplete="organization-title" />
            </Field>
            <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Continue"}</Button>
          </form>
        ) : null}
      </div>
    </main>
  );
}
