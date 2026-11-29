"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { readActAsCookie, skipOnboarding } from "@/lib/act-as";
import { createSalesClient } from "@/lib/sales/rpc";
import { isNotAClientUser } from "@/lib/sales/routing";
import type { MyProfile } from "@/lib/sales/types";
import { createClient } from "@/lib/supabase/client";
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
    void sales
      .getMyProfile()
      .then((next) => {
        if (cancelled) return;
        if (!next.onboarding_required) {
          router.replace("/leads");
          return;
        }
        setProfile(next);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Could not load your profile.";
        if (isNotAClientUser(message)) {
          router.replace("/admin/act-as");
          return;
        }
        setError(message);
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <p className="font-serif text-3xl">ScoutDesk</p>
      <h1 className="mt-3 font-serif text-4xl">Introduce yourself</h1>
      <p className="mt-2 text-muted">
        Name, job title, the area you cover, and your LinkedIn profile are required before drafts can use your details.
        You can skip this and we will ask again the next time you sign in.
      </p>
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
            submitLabel="Save and open leads"
            onSkip={() => {
              skipOnboarding();
              router.replace("/leads");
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
                router.replace("/leads");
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
