"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { readActAsCookie, skipOnboarding } from "@/lib/act-as";
import { PROFILE_BANNER, clearProfilePrompt, profilePromptHeld } from "@/lib/sales/profile-gate";
import { createSalesClient } from "@/lib/sales/rpc";
import { isNotAClientUser } from "@/lib/sales/routing";
import type { MyProfile } from "@/lib/sales/types";
import { createClient } from "@/lib/supabase/client";
import { BrandLogo } from "@/components/brand-logo";
import { Button } from "@/components/ui";
import { ProfileForm, profileToInput } from "@/components/profile-form";

export default function OnboardingPage() {
  const router = useRouter();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [websiteOn, setWebsiteOn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/profile/website")
      .then((response) => response.json())
      .then((body: { enabled?: boolean }) => {
        if (!cancelled && body?.enabled === true) setWebsiteOn(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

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
        if (!next.onboarding_required && !profilePromptHeld()) {
          router.replace("/today");
          return;
        }
        setProfile(next);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Could not load your profile.";
        if (isNotAClientUser(message)) {
          router.replace(readActAsCookie() ? "/today" : "/admin");
          return;
        }
        setError(message);
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  function skip() {
    skipOnboarding();
    router.replace("/today");
  }

  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <BrandLogo tone="light" />
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-serif text-4xl">Your profile</h1>
        <Button type="button" variant="secondary" onClick={skip}>Skip for now</Button>
      </div>
      <p className="mt-2 text-muted">{PROFILE_BANNER}</p>
      {!profile && error ? <p className="mt-4 text-sm text-danger">{error}</p> : null}
      {!profile && !error ? <p className="mt-6 text-muted">Loading your profile…</p> : null}
      {profile ? (
        <div className="mt-6">
          <ProfileForm
            key={websiteOn ? "web" : "plain"}
            initial={profileToInput(profile.profile)}
            email={profile.email}
            missing={profile.missing_required}
            recommended={profile.missing_recommended}
            busy={busy}
            serverError={error}
            submitLabel="Save and open leads"
            onSkip={skip}
            websites={websiteOn ? (profile.memberships ?? []).filter((item) => item.can_edit_website).map((item) => ({
              clientId: item.client_id,
              clientName: item.client_name,
              website: item.client_website ?? "",
            })) : undefined}
            onSubmit={async (input, companySites) => {
              const supabase = createClient();
              if (!supabase) return;
              setBusy(true);
              setError(null);
              try {
                const sales = createSalesClient(supabase, readActAsCookie());
                const [first, ...rest] = companySites ?? [];
                const result = await sales.upsertMyProfile(input, first ? { enabled: true, value: first.website, clientId: first.clientId } : undefined);
                if (result.applied) {
                  for (const site of rest) {
                    const next = await sales.setClientWebsite(site.clientId, site.website);
                    if (!next.applied) {
                      setError(next.errors?.join(" ") || next.error || "The website was not saved.");
                      return;
                    }
                  }
                }
                if (!result.applied) {
                  setError(result.errors?.join(" ") || result.error || "The profile was not saved.");
                  return;
                }
                clearProfilePrompt();
                router.replace("/today");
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
