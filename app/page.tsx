"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { onboardingSkipped, readActAsCookie } from "@/lib/act-as";
import { createSalesClient } from "@/lib/sales/rpc";
import { isNotAClientUser } from "@/lib/sales/routing";
import { adminWhoami } from "@/lib/admin/api";
import { readMyAccess } from "@/lib/signup/api";
import { afterAuthDestination } from "@/lib/signup/flow";
import { createClient } from "@/lib/supabase/client";
import { LoadingScreen } from "@/components/ui";

export default function HomePage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) {
      setError("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY, then rebuild.");
      return;
    }
    const actAsActive = Boolean(readActAsCookie());
    // Role is the signed-in user. An act-as cookie must not make staff look like a client.
    const sales = createSalesClient(supabase, null);
    let cancelled = false;
    void readMyAccess(supabase)
      .catch(() => null)
      .then((access) => {
        if (cancelled) return null;
        return sales.getMyProfile().then(
          (profile) => {
            if (cancelled) return;
            router.replace(
              afterAuthDestination({
                access,
                profileError: null,
                onboardingRequired: profile.onboarding_required,
                onboardingSkipped: onboardingSkipped(),
                actAsActive,
              }),
            );
          },
          async (err: unknown) => {
            if (cancelled) return;
            const message = err instanceof Error ? err.message : "Could not open the seat.";
            if (isNotAClientUser(message)) {
              if (access === null && !actAsActive) {
                try {
                  await adminWhoami(supabase);
                } catch {
                  if (!cancelled) router.replace("/ready");
                  return;
                }
              }
              router.replace(
                afterAuthDestination({
                  access,
                  profileError: message,
                  onboardingRequired: access === "pending" || access === "rejected",
                  onboardingSkipped: onboardingSkipped(),
                  actAsActive,
                }),
              );
              return;
            }
            throw err;
          },
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Could not open the seat.";
        if (isNotAClientUser(message)) return;
        if (/aal2|mfa/i.test(message)) {
          router.replace("/mfa");
          return;
        }
        if (/sign-in required/i.test(message)) {
          router.replace("/login");
          return;
        }
        setError(message);
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <main className="mx-auto max-w-lg px-6 py-20">
        <h1 className="font-serif text-3xl">The seat could not open</h1>
        <p className="mt-3 text-muted">{error}</p>
      </main>
    );
  }
  return <LoadingScreen label="Opening the seat…" />;
}
