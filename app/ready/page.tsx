"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { clearOnboardingSkip, writeActAsCookie } from "@/lib/act-as";
import { readMyAccess } from "@/lib/signup/api";
import { routeForNextStep } from "@/lib/signup/flow";
import { createClient } from "@/lib/supabase/client";
import { BrandLogo } from "@/components/brand-logo";
import { Button, LoadingScreen } from "@/components/ui";

export default function ReadyPage() {
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [rejected, setRejected] = useState(false);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) return;
    let cancelled = false;

    async function look() {
      if (!supabase) return;
      const status = await readMyAccess(supabase).catch(() => null);
      if (cancelled) return;
      const route = routeForNextStep(status?.next_step);
      if (status?.next_step === "contact_opshand") {
        setEmail(status.email);
        setRejected(true);
        setChecked(true);
        return;
      }
      if (route && route !== "/ready") {
        router.replace(route);
        return;
      }
      if (status?.next_step === "open_desk" || (status && !route && status.next_step !== "wait_for_approval")) {
        router.replace("/");
        return;
      }
      setEmail(status?.email ?? null);
      setRejected(false);
      setChecked(true);
    }

    void look();
    const timer = window.setInterval(() => void look(), 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [router]);

  async function signOut() {
    clearOnboardingSkip();
    writeActAsCookie(null);
    const supabase = createClient();
    if (supabase) await supabase.auth.signOut();
    window.location.href = "/login";
  }

  if (!checked) return <LoadingScreen label="Checking your account…" />;

  return (
    <main className="mx-auto grid min-h-screen max-w-lg place-items-center px-6 py-12">
      <div className="w-full">
        <BrandLogo tone="light" />
        <h1 className="mt-6 font-serif text-4xl">
          {rejected ? "This account wasn't approved" : "We're getting your account ready"}
        </h1>
        {email ? <p className="mt-3 text-muted">{email}</p> : null}
        {rejected ? <p className="mt-4">If that seems wrong, contact the person who invited you.</p> : null}
        <Button className="mt-6" variant="secondary" onClick={() => void signOut()}>
          Sign out
        </Button>
      </div>
    </main>
  );
}
