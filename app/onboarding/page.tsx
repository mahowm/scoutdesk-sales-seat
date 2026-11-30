"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { onboardingSkipped, readActAsCookie, skipOnboarding } from "@/lib/act-as";
import { PROFILE_BANNER, clearProfilePrompt, profilePromptHeld } from "@/lib/sales/profile-gate";
import { createSalesClient } from "@/lib/sales/rpc";
import { isNotAClientUser } from "@/lib/sales/routing";
import { readMyAccess } from "@/lib/signup/api";
import { afterAuthDestination } from "@/lib/signup/flow";
import type { MyProfile } from "@/lib/sales/types";
import { createClient } from "@/lib/supabase/client";
import { BrandLogo } from "@/components/brand-logo";
import { ProfileForm, profileToInput } from "@/components/profile-form";

export default function OnboardingPage() {
  const router = useRouter();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) {
      setError("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY, then rebuild.");
      return;
    }
    const sales = createSalesClient(supabase, readActAsCookie());
    let cancelled = false;
    void readMyAccess(supabase)
      .catch(() => null)
      .then((access) => sales.getMyProfile().then(
        (next) => {
          if (cancelled) return;
          if (!next.onboarding_required && !profilePromptHeld()) {
            router.replace(
              afterAuthDestination({
                access,
                profileError: null,
                onboardingRequired: false,
                onboardingSkipped: onboardingSkipped(),
                actAsActive: Boolean(readActAsCookie()),
              }),
            );
            return;
          }
          setProfile(next);
        },
        async (err: unknown) => {
          if (cancelled) return;
          const message = err instanceof Error ? err.message : "Could not load your profile.";
          if (isNotAClientUser(message) && (access === "pending" || access === "rejected")) {
            const { data } = await supabase.auth.getUser();
            if (cancelled) return;
            setProfile({
              user_id: data.user?.id ?? "",
              email: data.user?.email ?? null,
              memberships: [],
              profile: null,
              onboarding_required: true,
              missing_required: [],
              missing_recommended: [],
              acting_as: null,
            });
            return;
          }
          if (isNotAClientUser(message)) {
            router.replace(readActAsCookie() ? "/today" : "/admin");
            return;
          }
          setError(message);
        },
      ));
    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <BrandLogo tone="light" />
      <h1 className="mt-3 font-serif text-4xl">Your profile</h1>
      <p className="mt-2 text-muted">{PROFILE_BANNER}</p>
      {!profile && error ? <p className="mt-4 text-sm text-danger">{error}</p> : null}
      {!profile && !error ? <p className="mt-6 text-muted">Loading your profile…</p> : null}
      {profile ? (
        <div className="mt-6">
          <ProfileForm
            initial={profileToInput(profile.profile)}
            email={profile.email}
            missing={profile.missing_required}
            recommended={profile.missing_recommended}
            busy={busy}
            serverError={error}
            submitLabel="Save and continue"
            onSkip={() => {
              skipOnboarding();
              const supabase = createClient();
              if (!supabase) {
                router.replace("/ready");
                return;
              }
              void readMyAccess(supabase)
                .catch(() => null)
                .then((access) => {
                  router.replace(
                    afterAuthDestination({
                      access,
                      profileError: null,
                      onboardingRequired: false,
                      onboardingSkipped: true,
                      actAsActive: Boolean(readActAsCookie()),
                    }),
                  );
                });
            }}
            onSubmit={async (input) => {
              const supabase = createClient();
              if (!supabase) return;
              setBusy(true);
              setError(null);
              try {
                const sales = createSalesClient(supabase, readActAsCookie());
                const result = await sales.upsertMyProfile(input);
                if (!result.applied) {
                  setError(result.errors?.join(" ") || result.error || "The profile was not saved.");
                  return;
                }
                clearProfilePrompt();
                const access = await readMyAccess(supabase).catch(() => null);
                router.replace(
                  afterAuthDestination({
                    access,
                    profileError: null,
                    onboardingRequired: false,
                    onboardingSkipped: onboardingSkipped(),
                    actAsActive: Boolean(readActAsCookie()),
                  }),
                );
              } catch (err) {
                setError(err instanceof Error ? err.message : "The profile was not saved.");
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>
      ) : null}
    </main>
  );
}
