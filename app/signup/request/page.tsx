"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { readMyAccess, requestAccess } from "@/lib/signup/api";
import { routeForNextStep } from "@/lib/signup/flow";
import { createClient } from "@/lib/supabase/client";
import { BrandLogo } from "@/components/brand-logo";
import { Button, Field, Notice } from "@/components/ui";

export default function SignupRequestPage() {
  const router = useRouter();
  const [company, setCompany] = useState("");
  const [roleNote, setRoleNote] = useState("");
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
        if (status?.next_step && status.next_step !== "request_access" && route) {
          router.replace(route);
          return;
        }
        if (status?.next_step === "open_desk") {
          router.replace("/");
          return;
        }
        setCompany(status?.requested_company ?? "");
        setRoleNote(status?.role_note ?? "");
        setReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not open the request.");
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (company.trim().length < 2 || company.trim().length > 120) {
      setError("Company must be 2 to 120 characters.");
      return;
    }
    const supabase = createClient();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    try {
      const result = await requestAccess(supabase, { company, roleNote });
      if (result.available === false) {
        setError("Access requests are not available yet.");
        return;
      }
      if (result.applied === false) {
        setError(typeof result.error === "string" ? result.error : "The request was not saved.");
        return;
      }
      const status = await readMyAccess(supabase);
      router.replace(routeForNextStep(status?.next_step) ?? "/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The request was not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto grid min-h-screen max-w-lg place-items-center px-6 py-12">
      <div className="w-full">
        <BrandLogo tone="light" />
        <h1 className="mt-6 font-serif text-4xl">Request access</h1>
        <p className="mt-2 text-muted">Tell us the company you work for.</p>
        {error ? <div className="mt-4"><Notice tone="danger">{error}</Notice></div> : null}
        {!ready && !error ? <p className="mt-6 text-muted">Loading…</p> : null}
        {ready ? (
          <form onSubmit={(event) => void submit(event)} className="mt-6 grid gap-4">
            <Field label="Company">
              <input className="input" value={company} onChange={(event) => setCompany(event.target.value)} required />
            </Field>
            <Field label="Your role" hint="Optional.">
              <input className="input" value={roleNote} onChange={(event) => setRoleNote(event.target.value)} />
            </Field>
            <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Continue"}</Button>
          </form>
        ) : null}
      </div>
    </main>
  );
}
