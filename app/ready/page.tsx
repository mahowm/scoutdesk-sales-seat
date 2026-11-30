"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { clearOnboardingSkip, onboardingSkipped, readActAsCookie, writeActAsCookie } from "@/lib/act-as";
import { createSalesClient } from "@/lib/sales/rpc";
import { readMyAccess } from "@/lib/signup/api";
import { afterAuthDestination } from "@/lib/signup/flow";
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
      const { data } = await supabase.auth.getUser();
      if (!cancelled) setEmail(data.user?.email ?? null);
      const access = await readMyAccess(supabase).catch(() => null);
      if (cancelled) return;
      if (access === "approved") {
        try {
          const profile = await createSalesClient(supabase, null).getMyProfile();
          router.replace(
            afterAuthDestination({
              access: "approved",
              profileError: null,
              onboardingRequired: profile.onboarding_required,
              onboardingSkipped: onboardingSkipped(),
              actAsActive: Boolean(readActAsCookie()),
            }),
          );
        } catch {
          router.replace("/today");
        }
        return;
      }
      if (access === "rejected") setRejected(true);
      if (access === "pending") {
        try {
          const profile = await createSalesClient(supabase, null).getMyProfile();
          if (!cancelled && profile.onboarding_required && !onboardingSkipped()) {
            router.replace("/onboarding");
            return;
          }
        } catch {
          // Profile setup already ran, or it is not available yet. Stay on this screen.
        }
      }
      if (!cancelled) setChecked(true);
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
        {rejected ? (
          <p className="mt-4">If that seems wrong, contact the person who invited you.</p>
        ) : (
          <p className="mt-4 text-muted">This usually takes a little while.</p>
        )}
        <Button className="mt-6" variant="secondary" onClick={() => void signOut()}>
          Sign out
        </Button>
      </div>
    </main>
  );
}
